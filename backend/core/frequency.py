"""
core/frequency.py
Bab 4: FFT-based frequency domain filters (numpy + Pillow only).
"""
import io
import base64
import numpy as np
from PIL import Image
from core.color import rgb_to_ycbcr, ycbcr_to_rgb


# ---------------------------------------------------------------------------
# Utility: next power of 2 & centered frequency distance grid
# ---------------------------------------------------------------------------
def _next_pow2(n: int) -> int:
    p = 1
    while p < n:
        p <<= 1
    return p


def _centered_distance_grid(P: int, Q: int) -> np.ndarray:
    """Normalized Euclidean distance D in [0, 1] centered at (P/2, Q/2)."""
    u = (np.arange(P, dtype=np.float64) - P / 2.0) / P
    v = (np.arange(Q, dtype=np.float64) - Q / 2.0) / Q
    U, V = np.meshgrid(u, v, indexing="ij")
    D = np.sqrt(U ** 2 + V ** 2) / np.sqrt(0.5 ** 2 + 0.5 ** 2)
    return np.clip(D, 0.0, 1.0)


def _fft_filter_channel(channel: np.ndarray, make_H, params: dict) -> np.ndarray:
    """
    Shared 2D FFT pipeline on a single float64 channel (M×N):
    1. Reflect-pad to next power-of-2 >= 2M-1 and 2N-1 (prevents boundary darkening & wraparound)
    2. FFT2 + fftshift so DC sits at (P/2, Q/2)
    3. Build centered normalized distance grid D (0–1)
    4. Multiply F * H(D, params)
    5. ifftshift + IFFT2 -> real part cropped back to M×N
    """
    M, N = channel.shape[:2]
    P = _next_pow2(max(2 * M - 1, M + 1))
    Q = _next_pow2(max(2 * N - 1, N + 1))

    ch_pad = np.pad(channel.astype(np.float64), ((0, P - M), (0, Q - N)), mode="reflect")
    F = np.fft.fftshift(np.fft.fft2(ch_pad))
    D = _centered_distance_grid(P, Q)
    H = make_H(D, params)

    G = F * H
    g_pad = np.fft.ifft2(np.fft.ifftshift(G)).real
    return g_pad[:M, :N]


# ---------------------------------------------------------------------------
# Core frequency-domain engine
# ---------------------------------------------------------------------------
def apply_frequency_filter(img_rgb: np.ndarray, make_H, params: dict) -> np.ndarray:
    """Apply frequency transfer function H on Y channel and reconstruct RGB."""
    Y, Cb, Cr = rgb_to_ycbcr(img_rgb)
    g_crop = _fft_filter_channel(Y, make_H, params)
    Y_new = np.clip(g_crop, 16.0, 235.0)
    return ycbcr_to_rgb(Y_new, Cb, Cr)


# ---------------------------------------------------------------------------
# Spectrum computation
# ---------------------------------------------------------------------------
def compute_spectrum(img_rgb: np.ndarray) -> str:
    """
    Compute centered log-magnitude spectrum of Y channel.
    Returns base64-encoded PNG string.
    """
    Y, _, _ = rgb_to_ycbcr(img_rgb)
    F = np.fft.fftshift(np.fft.fft2(Y.astype(np.float64)))
    mag = np.abs(F)

    max_mag = float(mag.max())
    c = 255.0 / np.log1p(max_mag) if max_mag > 0 else 1.0
    S = np.clip(c * np.log1p(mag), 0, 255).astype(np.uint8)

    pil_img = Image.fromarray(S, mode="L")
    buf = io.BytesIO()
    pil_img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("utf-8")


# ---------------------------------------------------------------------------
# Individual filter functions
# ---------------------------------------------------------------------------

def dreamy_soft(img: np.ndarray, params: dict) -> np.ndarray:
    """GLPF: H = exp(-D^2 / (2 * d0^2))"""
    d0 = max(0.005, float(params.get("d0", 0.1)))

    def make_H(D, p):
        return np.exp(-(D ** 2) / (2.0 * d0 ** 2))

    return apply_frequency_filter(img, make_H, params)


def ghost_glitch(img: np.ndarray, params: dict) -> np.ndarray:
    """ILPF: H = 1 if D <= d0 else 0"""
    d0 = max(0.005, float(params.get("d0", 0.1)))

    def make_H(D, p):
        return (D <= d0).astype(np.float64)

    return apply_frequency_filter(img, make_H, params)


def butterworth_soft(img: np.ndarray, params: dict) -> np.ndarray:
    """BLPF: H = 1 / (1 + (D/d0)^(2n))"""
    d0 = max(0.005, float(params.get("d0", 0.1)))
    n = max(1.0, float(params.get("n", 2)))

    def make_H(D, p):
        with np.errstate(divide="ignore", invalid="ignore", over="ignore"):
            H = 1.0 / (1.0 + (D / d0) ** (2.0 * n))
        H[D == 0] = 1.0
        return H

    return apply_frequency_filter(img, make_H, params)


def detail_pop(img: np.ndarray, params: dict) -> np.ndarray:
    """High-boost: H = k1 + k2 * (1 - GLPF(d0))"""
    d0 = max(0.005, float(params.get("d0", 0.1)))
    k1 = float(params.get("k1", 1.0))
    k2 = float(params.get("k2", 1.5))

    def make_H(D, p):
        glpf = np.exp(-(D ** 2) / (2.0 * d0 ** 2))
        return k1 + k2 * (1.0 - glpf)

    return apply_frequency_filter(img, make_H, params)


def sketch_edge(img: np.ndarray, params: dict) -> np.ndarray:
    """GHPF: H = 1 - exp(-D^2 / (2*d0^2)), rendered as dark pencil strokes on light paper."""
    d0 = max(0.005, float(params.get("d0", 0.1)))
    Y, Cb, Cr = rgb_to_ycbcr(img)

    def make_H(D, p):
        return 1.0 - np.exp(-(D ** 2) / (2.0 * d0 ** 2))

    g_hp = _fft_filter_channel(Y, make_H, params)
    # GHPF output has mean ~0; amplify edge magnitude and invert to charcoal sketch on light paper
    Y_sketch = np.clip(235.0 - np.abs(g_hp) * 4.5, 16.0, 235.0)
    neutral = np.full_like(Cb, 128.0)
    return ycbcr_to_rgb(Y_sketch, neutral, neutral)


def fix_backlight(img: np.ndarray, params: dict) -> np.ndarray:
    """
    Homomorphic filter on normalized Y in (0, 1]:
    ln(Y_norm) -> FFT -> H=(gh-gl)*(1-GLPF)+gl -> IFFT -> exp -> Y range [16, 235]
    Normalized [1/255, 1.0] ensures log(Y_norm) <= 0 so gl < 1 lifts shadows instead of darkening.
    """
    d0 = max(0.005, float(params.get("d0", 0.1)))
    gl = float(params.get("gl", 0.5))
    gh = float(params.get("gh", 2.0))

    Y, Cb, Cr = rgb_to_ycbcr(img)
    Y_norm = np.clip((Y.astype(np.float64) - 16.0) / 219.0, 1.0 / 255.0, 1.0)
    Y_log = np.log(Y_norm)

    def make_H(D, p):
        glpf = np.exp(-(D ** 2) / (2.0 * d0 ** 2))
        return (gh - gl) * (1.0 - glpf) + gl

    g_crop = _fft_filter_channel(Y_log, make_H, params)
    Y_out_norm = np.clip(np.exp(g_crop), 0.0, 1.0)
    Y_new = np.clip(Y_out_norm * 219.0 + 16.0, 16.0, 235.0)
    return ycbcr_to_rgb(Y_new, Cb, Cr)


def anti_moire(img: np.ndarray, params: dict) -> np.ndarray:
    """
    Notch reject filter centered around DC (P/2, Q/2):
    H=1 everywhere except conjugate-symmetric circles at (cy+du, cx+dv) and (cy-du, cx-dv).
    """
    u0_norm = float(params.get("u0_norm", 0.3))
    v0_norm = float(params.get("v0_norm", 0.0))
    r_norm = float(params.get("r_norm", 0.05))

    M, N = img.shape[:2]
    P = _next_pow2(max(2 * M - 1, M + 1))
    Q = _next_pow2(max(2 * N - 1, N + 1))

    du = int(round(u0_norm * P))
    dv = int(round(v0_norm * Q))
    if du == 0 and dv == 0:
        return img.copy()

    r_px = max(int(round(r_norm * P)), int(round(r_norm * Q)), 1)
    cy, cx = P // 2, Q // 2

    def make_H(_D, _p):
        uu = np.arange(P)
        vv = np.arange(Q)
        UU, VV = np.meshgrid(uu, vv, indexing="ij")
        H = np.ones((P, Q), dtype=np.float64)

        for ny, nx in ((cy + du, cx + dv), (cy - du, cx - dv)):
            dist2 = (UU - ny) ** 2 + (VV - nx) ** 2
            H[dist2 <= r_px ** 2] = 0.0

        # Protect DC component so average image brightness is never wiped out
        dc_dist2 = (UU - cy) ** 2 + (VV - cx) ** 2
        H[dc_dist2 <= 2] = 1.0
        return H

    return apply_frequency_filter(img, make_H, params)
