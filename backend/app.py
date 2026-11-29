"""
app.py
FastAPI entry point for Photobooth Digital PCKV backend.
"""
import io
import base64
import time
import uuid
import threading
import subprocess
import os
from typing import Any, Dict, List, Optional

import numpy as np
from PIL import Image
from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from core import intensity, frequency, arithmetic, morphology

# ---------------------------------------------------------------------------
# App setup
# ---------------------------------------------------------------------------
app = FastAPI(title="InstaPhoto API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# In-memory upload store (key → PNG bytes) — survives until server restart
# Render free tier restarts occasionally, so this is intentionally ephemeral.
# Max ~50 entries to avoid OOM (each photostrip ~500KB–2MB)
# ---------------------------------------------------------------------------
_UPLOAD_STORE: Dict[str, Dict[str, Optional[bytes]]] = {}
_UPLOAD_MAX = 50

# ---------------------------------------------------------------------------
# Filter registry
# ---------------------------------------------------------------------------
FILTER_MAP = {
    "film_negative":          intensity.film_negative,
    "shadow_lift":            intensity.shadow_lift,
    "gamma_transform":        intensity.gamma_transform,
    "contrast_stretch":       intensity.contrast_stretch,
    "histogram_equalization": intensity.histogram_equalization,
    "retro_8bit":             intensity.retro_8bit,
    "spotlight":              intensity.spotlight,
    "dreamy_soft":            frequency.dreamy_soft,
    "ghost_glitch":           frequency.ghost_glitch,
    "butterworth_soft":       frequency.butterworth_soft,
    "detail_pop":             frequency.detail_pop,
    "sketch_edge":            frequency.sketch_edge,
    "fix_backlight":          frequency.fix_backlight,
    "anti_moire":             frequency.anti_moire,
    "vignette":               arithmetic.vignette,
    "double_exposure":        arithmetic.double_exposure,
    "low_light_denoise":      arithmetic.low_light_denoise,
    "masking_stencil":        arithmetic.masking_stencil,
    "spatial_median":         intensity.spatial_median,   # bonus
    "segment_background":     morphology.segment_background,
}

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _decode_image(b64_str: str) -> np.ndarray:
    """Decode a base64 PNG/JPG string to H×W×3 uint8 numpy array."""
    # Strip optional data-URI prefix
    if "," in b64_str:
        b64_str = b64_str.split(",", 1)[1]
    raw = base64.b64decode(b64_str)
    pil_img = Image.open(io.BytesIO(raw)).convert("RGB")
    return np.array(pil_img, dtype=np.uint8)


def _encode_image(arr: np.ndarray) -> str:
    """Encode H×W×3 uint8 numpy array to base64 PNG string."""
    pil_img = Image.fromarray(arr.astype(np.uint8), mode="RGB")
    buf = io.BytesIO()
    pil_img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("utf-8")


def _compute_histogram(arr: np.ndarray) -> List[int]:
    """Return 256-bin luminance histogram of an H×W×3 image."""
    gray = (0.299 * arr[..., 0] + 0.587 * arr[..., 1] + 0.114 * arr[..., 2]).astype(np.uint8)
    hist, _ = np.histogram(gray.ravel(), bins=256, range=(0, 255))
    return hist.tolist()


def _apply_filter(img: np.ndarray, filter_type: str, params: dict) -> np.ndarray:
    fn = FILTER_MAP.get(filter_type)
    if fn is None:
        raise HTTPException(status_code=400, detail=f"Unknown filter: {filter_type}")
    return fn(img, params)


def _build_analysis_response(original: np.ndarray, result: np.ndarray, return_analysis: bool):
    spectrum_b64 = None
    hist_original = None
    hist_filtered = None
    if return_analysis:
        spectrum_b64 = frequency.compute_spectrum(result)
        hist_original = _compute_histogram(original)
        hist_filtered = _compute_histogram(result)
    return spectrum_b64, hist_original, hist_filtered


# ---------------------------------------------------------------------------
# Request / Response models
# ---------------------------------------------------------------------------
class FilterApplyRequest(BaseModel):
    image: str
    filter_type: str
    params: Dict[str, Any] = {}
    return_analysis: bool = False


class FilterChainRequest(BaseModel):
    image: str
    filters: List[Dict[str, Any]]
    return_analysis: bool = False


class AnalysisRequest(BaseModel):
    image: str


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------
@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/api/filter/apply")
def filter_apply(req: FilterApplyRequest):
    t0 = time.perf_counter()
    try:
        original = _decode_image(req.image)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid image: {e}")

    result = _apply_filter(original, req.filter_type, req.params)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    spectrum_b64, hist_orig, hist_filt = _build_analysis_response(
        original, result, req.return_analysis
    )

    return {
        "status": "success",
        "result_image": _encode_image(result),
        "spectrum_image": spectrum_b64,
        "histogram_data": {
            "original": hist_orig,
            "filtered": hist_filt,
        },
        "execution_time_ms": round(elapsed_ms, 3),
    }


@app.post("/api/filter/chain")
def filter_chain(req: FilterChainRequest):
    t0 = time.perf_counter()
    try:
        original = _decode_image(req.image)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid image: {e}")

    result = original.copy()
    for step in req.filters:
        ftype = step.get("type", "")
        fparams = step.get("params", {})
        result = _apply_filter(result, ftype, fparams)

    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    spectrum_b64, hist_orig, hist_filt = _build_analysis_response(
        original, result, req.return_analysis
    )

    return {
        "status": "success",
        "result_image": _encode_image(result),
        "spectrum_image": spectrum_b64,
        "histogram_data": {
            "original": hist_orig,
            "filtered": hist_filt,
        },
        "execution_time_ms": round(elapsed_ms, 3),
    }


@app.post("/api/analysis")
def analysis(req: AnalysisRequest):
    try:
        img = _decode_image(req.image)
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid image: {e}")

    hist = _compute_histogram(img)
    spectrum_b64 = frequency.compute_spectrum(img)

    return {
        "histogram": hist,
        "spectrum_image": spectrum_b64,
    }


# ---------------------------------------------------------------------------
# Upload / Download endpoints — for QR code phone download feature
# ---------------------------------------------------------------------------
class UploadRequest(BaseModel):
    image: str                   # base64 PNG (photostrip)
    gif: Optional[str] = None   # base64 GIF boomerang (optional)


@app.post("/api/upload")
def upload_photo(req: UploadRequest):
    """Store a photostrip (and optional GIF) temporarily, return a download key."""
    global _UPLOAD_STORE
    # Evict oldest entry if store is full
    if len(_UPLOAD_STORE) >= _UPLOAD_MAX:
        oldest_key = next(iter(_UPLOAD_STORE))
        del _UPLOAD_STORE[oldest_key]

    key = uuid.uuid4().hex[:12]
    try:
        png_bytes = base64.b64decode(req.image.split(",")[-1])
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Invalid image: {e}")

    gif_bytes: Optional[bytes] = None
    if req.gif:
        try:
            gif_b64 = req.gif.split(",")[-1] if "," in req.gif else req.gif
            gif_bytes = base64.b64decode(gif_b64)
        except Exception:
            gif_bytes = None

    _UPLOAD_STORE[key] = {"png": png_bytes, "gif": gif_bytes}
    return {"key": key}


@app.get("/api/download/{key}")
def download_photo(key: str, fmt: str = "png"):
    """Serve stored photostrip or GIF by key."""
    from fastapi.responses import Response
    entry = _UPLOAD_STORE.get(key)
    if not entry:
        raise HTTPException(status_code=404, detail="File tidak ditemukan atau sudah kedaluwarsa")

    if fmt == "gif" and entry.get("gif"):
        return Response(
            content=entry["gif"],
            media_type="image/gif",
            headers={"Content-Disposition": f'attachment; filename="instaphoto-boomerang-{key}.gif"'},
        )
    img_bytes = entry["png"] or b""
    is_jpeg = img_bytes.startswith(b"\xff\xd8\xff")
    media_type = "image/jpeg" if is_jpeg else "image/png"
    ext = "jpg" if is_jpeg else "png"
    return Response(
        content=img_bytes,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="instaphoto-{key}.{ext}"'},
    )


@app.get("/api/download/{key}/info")
def download_info(key: str):
    """Check if a key exists and what files are available."""
    entry = _UPLOAD_STORE.get(key)
    if not entry:
        raise HTTPException(status_code=404, detail="Not found")
    return {"has_png": bool(entry.get("png")), "has_gif": bool(entry.get("gif"))}


# ---------------------------------------------------------------------------
# Hybrid DSLR / Sony A6000 Shutter Integration
# ---------------------------------------------------------------------------
import subprocess
import os

@app.get("/api/dslr/status")
def dslr_status():
    """Check if a supported DSLR is connected via USB (Sony A6000 or Canon EOS Rebel T5).
    Uses lsusb ONLY to avoid locking the camera PTP session."""
    try:
        ls_res = subprocess.run(["lsusb"], capture_output=True, text=True, timeout=2)
        stdout = ls_res.stdout

        # Sony A6000 — idVendor:idProduct 054c:094e
        if "054c:094e" in stdout or "ILCE-6000" in stdout:
            return {"connected": True, "model": "Sony Alpha-A6000", "brand": "sony"}

        # Canon EOS Rebel T5 / 1200D — idVendor 04a9 (Canon Inc.)
        # lsusb shows "Canon, Inc." or "Canon" in the description line that also has 04a9
        if "04a9" in stdout and any(k in stdout for k in ("Canon", "EOS", "1200D", "Rebel")):
            return {"connected": True, "model": "Canon EOS Rebel T5", "brand": "canon"}

        return {"connected": False, "model": None, "brand": None}
    except Exception as e:
        return {"connected": False, "error": str(e)}


_dslr_lock = threading.Lock()

@app.post("/api/dslr/capture")
def dslr_capture():
    """Trigger DSLR hardware shutter via USB and return the captured photo as base64."""
    if not _dslr_lock.acquire(blocking=False):
        return {"success": False, "error": "DSLR sedang sibuk menjepret foto"}

    out_file = f"/tmp/dslr_capture_{int(time.time() * 1000)}.jpg"
    try:
        subprocess.run(["killall", "-9", "gvfs-gphoto2-volume-monitor", "gvfsd-gphoto2"], stderr=subprocess.DEVNULL)
        # Use --wait-event=3s for stability with Canon (mirror slap + AF settle time)
        cmd = ["gphoto2", "--wait-event=3s", "--capture-image-and-download", "--filename", out_file, "--force-overwrite"]
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
        
        if res.returncode != 0 or not os.path.exists(out_file):
            print("DSLR capture failed stderr:", res.stderr)
            return {
                "success": False,
                "error": res.stderr or "Capture failed",
            }
        
        # Read the captured JPEG
        with Image.open(out_file) as img:
            # Convert to RGB (in case of RGBA/etc.)
            rgb_img = img.convert("RGB")
            
            # Optional: resize if larger than 2560px on longest side to keep photostrip editor fast & light
            max_dim = 2560
            if max(rgb_img.size) > max_dim:
                scale = max_dim / max(rgb_img.size)
                new_size = (int(rgb_img.width * scale), int(rgb_img.height * scale))
                rgb_img = rgb_img.resize(new_size, Image.Resampling.LANCZOS)
            
            buf = io.BytesIO()
            rgb_img.save(buf, format="JPEG", quality=95)
            b64_str = base64.b64encode(buf.getvalue()).decode("utf-8")
        
        # Clean up temporary file
        try:
            os.remove(out_file)
        except OSError:
            pass
            
        return {"success": True, "image": b64_str}
    except Exception as e:
        if os.path.exists(out_file):
            try:
                os.remove(out_file)
            except OSError:
                pass
        return {"success": False, "error": str(e)}
    finally:
        _dslr_lock.release()
