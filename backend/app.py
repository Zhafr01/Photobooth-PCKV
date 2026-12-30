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


@app.middleware("http")
async def add_private_network_cors_header(request, call_next):
    """Allow public HTTPS pages (e.g. GitHub Pages) to access localhost DSLR bridge in Chrome/Edge."""
    response = await call_next(request)
    response.headers["Access-Control-Allow-Private-Network"] = "true"
    return response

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
# Hybrid DSLR Integration (Cross-platform: Linux gphoto2 | Windows digiCamControl)
# Single-USB architecture: live preview & full-res shutter share one session safely.
# ---------------------------------------------------------------------------
import sys
import urllib.request
import urllib.parse
from fastapi.responses import StreamingResponse

DIGICAM_URL = os.environ.get("DIGICAM_URL", "http://127.0.0.1:5513").rstrip("/")
_IS_WINDOWS = sys.platform == "win32" or os.environ.get("DSLR_BACKEND", "").lower() == "digicamcontrol"

_dslr_lock = threading.Lock()
_dslr_capture_event = threading.Event()  # set while shutter capture is running
_dslr_preview_proc_lock = threading.Lock()
_dslr_preview_proc: Optional[subprocess.Popen] = None


def _digicam_get(params: str = "", path: str = "/", timeout: float = 3.0) -> bytes:
    """Perform a GET request against digiCamControl's built-in local HTTP server."""
    url = f"{DIGICAM_URL}{path}"
    if params:
        url = f"{url}?{params}"
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return resp.read()


def _detect_digicam_camera() -> Dict[str, Any]:
    """Check if digiCamControl is running and has a DSLR connected on Windows."""
    try:
        raw = _digicam_get("slc=list&param1=cameras", timeout=2.0).decode("utf-8", errors="ignore").strip()
        lines = [ln.strip() for ln in raw.splitlines() if ln.strip() and "error" not in ln.lower()]
        if not lines:
            return {"connected": False, "model": None, "brand": None, "backend": "digicamcontrol", "preview_supported": True}
        model = lines[0]
        lower = model.lower()
        brand = "canon" if "canon" in lower or "eos" in lower or "rebel" in lower else (
            "sony" if "sony" in lower or "ilce" in lower else (
                "nikon" if "nikon" in lower else "dslr"
            )
        )
        return {
            "connected": True,
            "model": model,
            "brand": brand,
            "backend": "digicamcontrol",
            "preview_supported": True,
        }
    except Exception as e:
        return {
            "connected": False,
            "model": None,
            "brand": None,
            "backend": "digicamcontrol",
            "preview_supported": True,
            "error": str(e),
        }


def _stop_linux_preview_proc():
    """Stop any active gphoto2 --capture-movie preview subprocess so USB is released."""
    global _dslr_preview_proc
    with _dslr_preview_proc_lock:
        if _dslr_preview_proc is not None and _dslr_preview_proc.poll() is None:
            try:
                _dslr_preview_proc.terminate()
                _dslr_preview_proc.wait(timeout=2.0)
            except Exception:
                try:
                    _dslr_preview_proc.kill()
                except Exception:
                    pass
        _dslr_preview_proc = None


def _encode_dslr_jpeg(raw_bytes: bytes, max_dim: int = 2560) -> str:
    """Decode captured DSLR image bytes, optionally cap longest side, return base64 JPEG."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb_img = img.convert("RGB")
        if max(rgb_img.size) > max_dim:
            scale = max_dim / max(rgb_img.size)
            new_size = (int(rgb_img.width * scale), int(rgb_img.height * scale))
            rgb_img = rgb_img.resize(new_size, Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb_img.save(buf, format="JPEG", quality=95)
        return base64.b64encode(buf.getvalue()).decode("utf-8")


@app.get("/api/dslr/status")
def dslr_status():
    """Check if a supported DSLR is connected via USB.
    - Windows: queries digiCamControl HTTP server (port 5513).
    - Linux: uses lsusb ONLY to avoid locking the camera PTP session.
    """
    if _IS_WINDOWS:
        return _detect_digicam_camera()

    try:
        ls_res = subprocess.run(["lsusb"], capture_output=True, text=True, timeout=2)
        stdout = ls_res.stdout

        # Sony A6000 — idVendor:idProduct 054c:094e
        if "054c:094e" in stdout or "ILCE-6000" in stdout:
            return {"connected": True, "model": "Sony Alpha-A6000", "brand": "sony", "backend": "gphoto2", "preview_supported": True}

        # Canon EOS Rebel T5 / 1200D — idVendor 04a9 (Canon Inc.)
        if "04a9" in stdout and any(k in stdout for k in ("Canon", "EOS", "1200D", "Rebel")):
            return {"connected": True, "model": "Canon EOS Rebel T5", "brand": "canon", "backend": "gphoto2", "preview_supported": True}

        return {"connected": False, "model": None, "brand": None, "backend": "gphoto2", "preview_supported": True}
    except Exception as e:
        return {"connected": False, "error": str(e)}


def _mjpeg_frame(jpeg_bytes: bytes) -> bytes:
    return (
        b"--frame\r\n"
        b"Content-Type: image/jpeg\r\n"
        + f"Content-Length: {len(jpeg_bytes)}\r\n\r\n".encode("ascii")
        + jpeg_bytes
        + b"\r\n"
    )


def _stream_digicam_preview():
    """Stream MJPEG live view frames from digiCamControl HTTP server (Windows)."""
    try:
        _digicam_get("CMD=LiveViewWnd_Show", timeout=3.0)
    except Exception:
        pass

    time.sleep(0.2)
    while True:
        # Pause polling while shutter capture owns the camera
        if _dslr_capture_event.is_set():
            time.sleep(0.15)
            continue
        try:
            frame = _digicam_get(path="/liveview.jpg", timeout=2.0)
            if frame and frame.startswith(b"\xff\xd8"):
                yield _mjpeg_frame(frame)
            time.sleep(0.06)  # ~15 fps target, light on USB & CPU
        except GeneratorExit:
            break
        except Exception:
            time.sleep(0.25)


def _stream_gphoto2_preview():
    """Stream MJPEG live view frames from gphoto2 --capture-movie --stdout (Linux)."""
    global _dslr_preview_proc
    buf = bytearray()

    try:
        while True:
            if _dslr_capture_event.is_set():
                _stop_linux_preview_proc()
                time.sleep(0.2)
                continue

            with _dslr_preview_proc_lock:
                if _dslr_preview_proc is None or _dslr_preview_proc.poll() is not None:
                    subprocess.run(
                        ["killall", "-9", "gvfs-gphoto2-volume-monitor", "gvfsd-gphoto2"],
                        stderr=subprocess.DEVNULL,
                    )
                    _dslr_preview_proc = subprocess.Popen(
                        ["gphoto2", "--capture-movie", "--stdout"],
                        stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL,
                        bufsize=0,
                    )
                proc = _dslr_preview_proc

            if proc.stdout is None:
                time.sleep(0.3)
                continue

            chunk = proc.stdout.read(16384)
            if not chunk:
                _stop_linux_preview_proc()
                time.sleep(0.3)
                continue

            buf.extend(chunk)
            # Extract complete JPEG frames bounded by SOI (FFD8) and EOI (FFD9)
            while True:
                start = buf.find(b"\xff\xd8")
                if start == -1:
                    buf.clear()
                    break
                end = buf.find(b"\xff\xd9", start + 2)
                if end == -1:
                    if start > 0:
                        del buf[:start]
                    break
                frame = bytes(buf[start : end + 2])
                del buf[: end + 2]
                yield _mjpeg_frame(frame)
    except GeneratorExit:
        pass
    finally:
        _stop_linux_preview_proc()


@app.get("/api/dslr/preview")
def dslr_preview():
    """Stream live MJPEG preview directly from the connected DSLR over USB."""
    gen = _stream_digicam_preview() if _IS_WINDOWS else _stream_gphoto2_preview()
    return StreamingResponse(
        gen,
        media_type="multipart/x-mixed-replace; boundary=frame",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
            "Access-Control-Allow-Origin": "*",
        },
    )


def _capture_via_digicam() -> Dict[str, Any]:
    """Trigger full-res shutter capture via digiCamControl (shared logic with dslr_bridge.py)."""
    import dslr_bridge
    dslr_bridge.DIGICAM_URL = DIGICAM_URL
    return dslr_bridge.capture_photo()


def _capture_via_digicam_legacy() -> Dict[str, Any]:
    """Old implementation (kept for reference, unused)."""
    try:
        prev_file = ""
        try:
            prev_file = _digicam_get("slc=get&param1=lastcaptured", timeout=2.0).decode("utf-8", errors="ignore").strip()
        except Exception:
            pass

        # Hide/pause live view briefly for reliable Canon mirror slap & shutter
        try:
            _digicam_get("CMD=LiveViewWnd_Hide", timeout=2.0)
            time.sleep(0.15)
        except Exception:
            pass

        # Trigger hardware shutter
        _digicam_get("CMD=Capture", timeout=15.0)

        # Wait for new captured filename to appear (up to 10s)
        new_file = ""
        deadline = time.time() + 10.0
        while time.time() < deadline:
            time.sleep(0.25)
            try:
                cur = _digicam_get("slc=get&param1=lastcaptured", timeout=2.0).decode("utf-8", errors="ignore").strip()
                if cur and cur != prev_file and "error" not in cur.lower():
                    new_file = cur
                    break
            except Exception:
                continue

        if not new_file:
            return {"success": False, "error": "Kamera tidak mengembalikan file foto baru. Pastikan SD card terpasang & mode MF."}

        # Download JPEG from digiCamControl HTTP server
        safe_name = urllib.parse.quote(new_file)
        img_bytes = _digicam_get(path=f"/image/{safe_name}", timeout=15.0)
        b64_str = _encode_dslr_jpeg(img_bytes)

        return {"success": True, "image": b64_str}
    except Exception as e:
        return {"success": False, "error": f"digiCamControl capture gagal: {e}"}
    finally:
        # Re-open live view so preview resumes immediately
        try:
            _digicam_get("CMD=LiveViewWnd_Show", timeout=3.0)
        except Exception:
            pass


@app.post("/api/dslr/capture")
def dslr_capture():
    """Trigger DSLR hardware shutter via USB and return the captured photo as base64."""
    if not _dslr_lock.acquire(blocking=False):
        return {"success": False, "error": "DSLR sedang sibuk menjepret foto"}

    _dslr_capture_event.set()
    try:
        if _IS_WINDOWS:
            return _capture_via_digicam()

        # Release live preview subprocess before invoking gphoto2 capture
        _stop_linux_preview_proc()
        time.sleep(0.25)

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

            with open(out_file, "rb") as f:
                raw_bytes = f.read()
            b64_str = _encode_dslr_jpeg(raw_bytes)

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
        _dslr_capture_event.clear()
        _dslr_lock.release()
