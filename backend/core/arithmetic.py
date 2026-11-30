"""
core/arithmetic.py
Bab 2: Arithmetic / logical image operations (numpy + Pillow only).
"""
import io
import numpy as np
from PIL import Image, ImageFilter


# ---------------------------------------------------------------------------
# 15. Vignette
# ---------------------------------------------------------------------------
def vignette(img: np.ndarray, params: dict) -> np.ndarray:
    """
    M = exp(-r_norm^2 / (2*sigma^2)) where r_norm is distance normalised to [0,1] at corners.
    Keeps center subject well-lit while smoothly darkening outer corners.
    """
    sigma = max(0.05, float(params.get("sigma", 0.5)))
    H, W = img.shape[:2]

    xs = np.linspace(-1, 1, H)
    ys = np.linspace(-1, 1, W)
    dx, dy = np.meshgrid(xs, ys, indexing="ij")
    r2 = (dx ** 2 + dy ** 2) / 2.0  # 0 at center, 1.0 at corners

    sigma_eff = sigma * 1.25
    M = np.exp(-r2 / (2.0 * sigma_eff ** 2))
    M = M / M.max()

    result = img.astype(np.float64) * M[..., np.newaxis]
    return np.clip(result, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 16. Double exposure
# ---------------------------------------------------------------------------
def double_exposure(img: np.ndarray, params: dict) -> np.ndarray:
    """
    texture = synthetic gradient or noise.
    g = alpha * img + (1 - alpha) * texture
    """
    alpha = float(params.get("alpha", 0.5))
    texture_type = str(params.get("texture_type", "gradient"))

    H, W = img.shape[:2]

    if texture_type == "noise":
        rng = np.random.default_rng(seed=42)
        texture = rng.integers(0, 256, size=(H, W, 3), dtype=np.uint8).astype(np.float64)
    else:  # gradient
        xs = np.linspace(0, 255, W)
        ys = np.linspace(0, 255, H)
        gx, gy = np.meshgrid(xs, ys)  # H×W
        # Three-channel gradient: R=gx, G=gy, B=128
        texture = np.stack([gx, gy, np.full((H, W), 128.0)], axis=-1)

    result = alpha * img.astype(np.float64) + (1.0 - alpha) * texture
    return np.clip(result, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 17. Low-light denoise (edge-preserving spatial averaging)
# ---------------------------------------------------------------------------
def low_light_denoise(img: np.ndarray, params: dict) -> np.ndarray:
    """
    Edge-preserving spatial denoising scaled by n_frames and noise_std threshold,
    smoothing low-light grain while keeping subject edges sharp.
    """
    n_frames = max(1, int(params.get("n_frames", 4)))
    noise_std = max(1.0, float(params.get("noise_std", 20)))

    img_f = img.astype(np.float64)
    H, W, _ = img_f.shape
    padded = np.pad(img_f, ((1, 1), (1, 1), (0, 0)), mode="reflect")

    # Vectorized 3x3 range-weighted (bilateral) kernel so edges stay crisp while flat noise smooths
    sigma_r2 = 2.0 * (noise_std * 1.5) ** 2
    blend = min(1.0, 0.35 + (n_frames / 10.0) * 0.65)

    acc = np.zeros_like(img_f)
    w_sum = np.zeros((H, W, 1), dtype=np.float64)
    for dy in range(3):
        for dx in range(3):
            neighbor = padded[dy:dy + H, dx:dx + W]
            diff2 = np.sum((neighbor - img_f) ** 2, axis=-1, keepdims=True) / 3.0
            weight = np.exp(-diff2 / max(1.0, sigma_r2))
            acc += neighbor * weight
            w_sum += weight

    denoised = acc / np.maximum(w_sum, 1e-6)
    out = blend * denoised + (1.0 - blend) * img_f
    return np.clip(np.round(out), 0, 255).astype(np.uint8)


# ---------------------------------------------------------------------------
# 18. Masking stencil
# ---------------------------------------------------------------------------
def _gaussian_blur_1d(arr: np.ndarray, sigma: float) -> np.ndarray:
    """Simple 1D Gaussian blur via repeated box-filter passes (numpy only)."""
    if sigma <= 0:
        return arr
    radius = int(round(3 * sigma))
    if radius == 0:
        return arr
    kernel_size = 2 * radius + 1
    kernel = np.exp(-0.5 * ((np.arange(kernel_size) - radius) / sigma) ** 2)
    kernel /= kernel.sum()
    return np.convolve(arr, kernel, mode="same")


def _make_mask(shape_name: str, H: int, W: int) -> np.ndarray:
    """Return a float [0,1] mask of given shape."""
    xs = np.linspace(-1, 1, H)
    ys = np.linspace(-1, 1, W)
    dx, dy = np.meshgrid(xs, ys, indexing="ij")

    if shape_name == "circle":
        mask = (dx ** 2 + dy ** 2 <= 1.0).astype(np.float64)
    elif shape_name in ("square", "rect"):
        mask = ((np.abs(dx) <= 0.85) & (np.abs(dy) <= 0.85)).astype(np.float64)
    elif shape_name == "heart":
        # Heart curve approximation
        x = dx * 1.2
        y = dy * -1.2
        mask = ((x ** 2 + (y - np.sqrt(np.abs(x))) ** 2) <= 1.0).astype(np.float64)
    else:
        mask = np.ones((H, W), dtype=np.float64)

    return mask


def _feather_mask(mask: np.ndarray, feather: int) -> np.ndarray:
    """Apply Gaussian feathering to mask edges (row-wise then col-wise)."""
    if feather <= 0:
        return mask
    sigma = feather / 3.0
    # Row-wise
    out = np.apply_along_axis(_gaussian_blur_1d, 1, mask.astype(np.float64), sigma)
    # Col-wise
    out = np.apply_along_axis(_gaussian_blur_1d, 0, out, sigma)
    return np.clip(out, 0.0, 1.0)


def masking_stencil(img: np.ndarray, params: dict) -> np.ndarray:
    """
    Create binary mask of given shape, feather it, then AND with image
    (blacken area outside mask).
    """
    shape = str(params.get("shape", "circle"))
    feather = int(params.get("feather", 5))

    H, W = img.shape[:2]
    mask = _make_mask(shape, H, W)
    mask = _feather_mask(mask, feather)

    result = img.astype(np.float64) * mask[..., np.newaxis]
    return np.clip(result, 0, 255).astype(np.uint8)
