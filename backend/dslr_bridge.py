#!/usr/bin/env python3
"""
dslr_bridge.py — Standalone lightweight DSLR Bridge for Photobooth PCKV (Windows 11).

Designed to be compiled into a single portable .exe via PyInstaller
(no FastAPI/uvicorn/numpy required — only stdlib + Pillow).

Provides:
  - GET  /health
  - GET  /api/dslr/status   (detects Canon/Sony/Nikon via digiCamControl HTTP API)
  - GET  /api/dslr/preview  (MJPEG live view stream over single USB cable)
  - POST /api/dslr/capture  (pauses live view -> triggers hardware shutter -> returns full-res base64 JPEG)
"""
import argparse
import base64
import io
import json
import os
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Optional

try:
    from PIL import Image
except ImportError:
    Image = None  # type: ignore

PUBLIC_WEB_URL = "https://zhafr01.github.io/Photobooth-PCKV/#/camera"
DIGICAM_URL = os.environ.get("DIGICAM_URL", "http://127.0.0.1:5513").rstrip("/")

_capture_lock = threading.Lock()
_capture_event = threading.Event()


def _digicam_get(params: str = "", path: str = "/", timeout: float = 3.0) -> bytes:
    url = f"{DIGICAM_URL}{path}"
    if params:
        url = f"{url}?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": "PhotoboothPCKV-Bridge/1.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _encode_dslr_jpeg(raw_bytes: bytes, max_dim: int = 2048) -> str:
    if Image is None:
        return base64.b64encode(raw_bytes).decode("ascii")
    with Image.open(io.BytesIO(raw_bytes)) as img:
        # draft() lets libjpeg decode directly at 1/2, 1/4 scale -> much faster for 18-24MP files
        try:
            img.draft("RGB", (max_dim, max_dim))
        except Exception:
            pass
        rgb_img = img.convert("RGB")
        if max(rgb_img.size) > max_dim:
            scale = max_dim / max(rgb_img.size)
            new_size = (int(rgb_img.width * scale), int(rgb_img.height * scale))
            rgb_img = rgb_img.resize(new_size, Image.Resampling.BILINEAR)
        buf = io.BytesIO()
        rgb_img.save(buf, format="JPEG", quality=90)
        return base64.b64encode(buf.getvalue()).decode("ascii")


def detect_camera() -> Dict[str, Any]:
    try:
        raw = _digicam_get("slc=list&param1=cameras", timeout=2.0).decode("utf-8", errors="ignore").strip()
        lines = [ln.strip() for ln in raw.splitlines() if ln.strip() and "error" not in ln.lower()]
        if not lines:
            return {
                "connected": False,
                "model": None,
                "brand": None,
                "backend": "digicamcontrol",
                "preview_supported": True,
            }
        model = lines[0]
        lower = model.lower()
        brand = (
            "canon"
            if any(k in lower for k in ("canon", "eos", "rebel"))
            else ("sony" if any(k in lower for k in ("sony", "ilce")) else ("nikon" if "nikon" in lower else "dslr"))
        )
        # digiCamControl sometimes lists cameras by serial number only (e.g. "172073073105")
        if model.replace(" ", "").isdigit():
            model = "Canon DSLR"
            brand = "canon"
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


def _get_last_captured() -> str:
    """Return digiCamControl's last captured filename/path ('' if none, '-' while capturing)."""
    try:
        raw = _digicam_get("slc=get&param1=lastcaptured&param2=", timeout=2.0)
        val = raw.decode("utf-8", errors="ignore").strip().strip('"')
        # Some versions wrap response as JSON {"response": "..."}
        if val.startswith("{"):
            try:
                obj = json.loads(val)
                val = str(obj.get("response") or obj.get("value") or "").strip()
            except Exception:
                pass
        return val
    except Exception:
        return ""


def _is_valid_capture_name(name: str) -> bool:
    if not name or name == "-":
        return False
    low = name.lower()
    if "error" in low or "unknown" in low:
        return False
    return low.endswith((".jpg", ".jpeg", ".png", ".cr2", ".cr3", ".nef", ".arw")) or "\\" in name or "/" in name


def _load_captured_image(name: str) -> bytes:
    """Load captured photo bytes. Tries local disk (bridge runs on same PC), then digiCamControl HTTP."""
    errors = []
    base_name = name.replace("\\", "/").split("/")[-1]

    # 1. Absolute path on this machine (fastest & most reliable)
    if os.path.isabs(name) or (len(name) > 2 and name[1] == ":"):
        for _ in range(20):  # wait up to ~4s for the file transfer to finish
            try:
                if os.path.exists(name) and os.path.getsize(name) > 0:
                    with open(name, "rb") as f:
                        data = f.read()
                    if data.startswith(b"\xff\xd8") and data.rstrip(b"\x00").endswith(b"\xff\xd9"):
                        return data
            except Exception as e:
                errors.append(f"disk: {e}")
            time.sleep(0.2)

    # 2. digiCamControl webserver /image/<name>
    for _ in range(10):
        try:
            data = _digicam_get(path=f"/image/{urllib.parse.quote(base_name)}", timeout=15.0)
            if data.startswith(b"\xff\xd8"):
                return data
            errors.append(f"/image/ returned non-JPEG ({len(data)} bytes)")
        except Exception as e:
            errors.append(f"/image/: {e}")
        time.sleep(0.3)

    # 3. Last resort: preview of the last captured photo (still from the DSLR)
    try:
        data = _digicam_get(path="/preview.jpg", timeout=10.0)
        if data.startswith(b"\xff\xd8"):
            return data
    except Exception as e:
        errors.append(f"/preview.jpg: {e}")

    raise RuntimeError("; ".join(errors[-3:]) or "file tidak bisa dibaca")


_IMG_EXTS = (".jpg", ".jpeg")


def _get_session_folders() -> list:
    """Folders where digiCamControl stores captured photos on this PC."""
    folders = []
    try:
        raw = _digicam_get(path="/session.json", timeout=2.0).decode("utf-8", errors="ignore")
        obj = json.loads(raw)
        for key in ("Folder", "folder", "SessionFolder"):
            val = obj.get(key) if isinstance(obj, dict) else None
            if val and isinstance(val, str):
                folders.append(val)
    except Exception:
        pass
    home = os.path.expanduser("~")
    for cand in (
        os.path.join(home, "Pictures", "digiCamControl"),
        os.path.join(home, "OneDrive", "Pictures", "digiCamControl"),
        os.path.join(home, "Pictures"),
    ):
        if cand not in folders:
            folders.append(cand)
    return [f for f in folders if os.path.isdir(f)]


def _snapshot_images(folders: list, max_depth: int = 3) -> Dict[str, float]:
    """Return {path: mtime} for every JPEG in the given folders (limited recursion)."""
    snap: Dict[str, float] = {}
    for root_folder in folders:
        base_depth = root_folder.rstrip("\\/").count(os.sep)
        for root, dirs, files in os.walk(root_folder):
            if root.count(os.sep) - base_depth >= max_depth:
                dirs[:] = []
            for fn in files:
                if fn.lower().endswith(_IMG_EXTS):
                    p = os.path.join(root, fn)
                    try:
                        snap[p] = os.path.getmtime(p)
                    except OSError:
                        pass
    return snap


def _read_complete_jpeg(path: str) -> Optional[bytes]:
    try:
        with open(path, "rb") as f:
            data = f.read()
        if data.startswith(b"\xff\xd8") and data.rstrip(b"\x00").endswith(b"\xff\xd9"):
            return data
    except OSError:
        pass
    return None


def _find_remote_cmd_exe() -> Optional[str]:
    """Find digiCamControl's CameraControlRemoteCmd.exe on Windows."""
    if sys.platform != "win32":
        return None
    for cand in (
        r"C:\Program Files (x86)\digiCamControl\CameraControlRemoteCmd.exe",
        r"C:\Program Files\digiCamControl\CameraControlRemoteCmd.exe",
    ):
        if os.path.exists(cand):
            return cand
    return None


def _run_remote_cmd(*cmd_args: str, timeout: float = 15.0) -> Optional[str]:
    """Run CameraControlRemoteCmd.exe /c <args...> directly against the running digiCamControl."""
    exe = _find_remote_cmd_exe()
    if not exe:
        return None
    try:
        res = subprocess.run(
            [exe, "/c", *cmd_args],
            capture_output=True,
            text=True,
            timeout=timeout,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        out = ((res.stdout or "") + " " + (res.stderr or "")).strip()
        print(f"  [REMOTE] {' '.join(cmd_args)} -> rc={res.returncode} out={out[:160]!r}")
        return out
    except Exception as e:
        print(f"  [REMOTE] {' '.join(cmd_args)} ERROR: {e}")
        return f"error: {e}"


def _try_set_transfer_to_pc() -> None:
    """Best-effort: ask digiCamControl to transfer captures to the PC."""
    if _find_remote_cmd_exe():
        _run_remote_cmd("set", "transfer", "Save to PC only", timeout=5.0)
        return
    for val in ("Save to PC only", "Save_to_PC_only"):
        try:
            _digicam_get(f"slc=set&param1=transfer&param2={urllib.parse.quote(val)}", timeout=2.0)
        except Exception:
            pass


def _wait_for_new_photo(
    folders: list,
    before: Dict[str, float],
    prev_file: str,
    max_wait: float,
) -> tuple:
    """Poll session folders + lastcaptured for up to max_wait seconds. Returns (img_bytes, found_path)."""
    deadline = time.time() + max_wait
    last_lc_check = 0.0
    while time.time() < deadline:
        time.sleep(0.1)

        if folders:
            now_snap = _snapshot_images(folders)
            new_paths = [p for p, m in now_snap.items() if p not in before or m > before[p] + 0.01]
            for p in sorted(new_paths, key=lambda x: now_snap[x], reverse=True):
                data = _read_complete_jpeg(p)
                if data:
                    return data, p

        if time.time() - last_lc_check > 0.5:
            last_lc_check = time.time()
            cur = _get_last_captured()
            if _is_valid_capture_name(cur) and cur != prev_file:
                try:
                    return _load_captured_image(cur), cur
                except Exception as e:
                    print(f"  [CAPTURE] gagal baca {cur!r}: {e}")
    return None, ""


def capture_photo() -> Dict[str, Any]:
    if not _capture_lock.acquire(blocking=False):
        return {"success": False, "error": "DSLR sedang sibuk menjepret foto"}

    _capture_event.set()
    t0 = time.time()
    remote_out = ""
    used_liveview_capture = False
    try:
        prev_file = _get_last_captured()
        folders = _get_session_folders()
        before = _snapshot_images(folders)
        remote_exe = _find_remote_cmd_exe()
        print(f"  [CAPTURE] folder: {folders} | lastcaptured: {prev_file!r} | remote_exe: {bool(remote_exe)}")

        img_bytes: Optional[bytes] = None
        found = ""

        # Strategy 1 (fastest on Windows): trigger LiveView_Capture directly via CameraControlRemoteCmd.exe
        # Works while Live View stays open AND does not depend on "Allow interaction via web server".
        if remote_exe:
            used_liveview_capture = True
            def _fire_lv():
                nonlocal remote_out
                remote_out = _run_remote_cmd("do", "LiveView_Capture", timeout=15.0) or ""

            threading.Thread(target=_fire_lv, daemon=True).start()
            img_bytes, found = _wait_for_new_photo(folders, before, prev_file, max_wait=5.0)

        # Strategy 2 (fallback): close Live View cleanly, wait 0.8s for Canon mirror, then capturenoaf / CMD=Capture
        if not img_bytes:
            used_liveview_capture = False
            if remote_exe:
                _run_remote_cmd("do", "LiveViewWnd_Hide", timeout=4.0)
                time.sleep(0.8)
                def _fire_noaf():
                    nonlocal remote_out
                    remote_out = _run_remote_cmd("capturenoaf", timeout=15.0) or ""
                threading.Thread(target=_fire_noaf, daemon=True).start()
            else:
                try:
                    _digicam_get("CMD=LiveViewWnd_Hide", timeout=3.0)
                    time.sleep(0.8)
                except Exception:
                    pass
                def _fire_http():
                    try:
                        resp = _digicam_get("CMD=Capture", timeout=20.0)
                        print(f"  [CAPTURE] CMD=Capture response: {resp[:80]!r}")
                    except Exception as e:
                        print(f"  [CAPTURE] CMD=Capture error: {e}")
                threading.Thread(target=_fire_http, daemon=True).start()

            img_bytes, found = _wait_for_new_photo(folders, before, prev_file, max_wait=10.0)

        print(f"  [CAPTURE] file baru: {found!r} ({time.time() - t0:.1f}s)")
        if not img_bytes:
            detail = f" ({remote_out[:100]})" if remote_out else ""
            return {
                "success": False,
                "error": (
                    f"Foto tidak masuk ke PC{detail}. Pastikan di digiCamControl 'Transfer' = 'Save to PC only', "
                    "mode kamera bukan Bulb, dan format gambar JPEG (bukan RAW)."
                ),
            }

        b64_str = _encode_dslr_jpeg(img_bytes)
        print(f"  [CAPTURE] sukses ({len(img_bytes) // 1024} KB, total {time.time() - t0:.1f}s)")
        return {"success": True, "image": b64_str}
    except Exception as e:
        print(f"  [CAPTURE] ERROR: {e}")
        return {"success": False, "error": f"digiCamControl capture gagal: {e}"}
    finally:
        # Resume live view in background if we hid it during fallback capture
        if not used_liveview_capture:
            def _resume_lv():
                if _find_remote_cmd_exe():
                    _run_remote_cmd("do", "LiveViewWnd_Show", timeout=4.0)
                else:
                    try:
                        _digicam_get("CMD=LiveViewWnd_Show", timeout=3.0)
                    except Exception:
                        pass
            threading.Thread(target=_resume_lv, daemon=True).start()
        _capture_event.clear()
        _capture_lock.release()


def _ensure_digicam_running() -> None:
    """On Windows, auto-launch digiCamControl if installed and not yet running."""
    if sys.platform != "win32":
        return

    try:
        out = subprocess.check_output(
            ["tasklist", "/FI", "IMAGENAME eq CameraControl.exe"],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        if "CameraControl.exe" in out:
            print("  [OK] digiCamControl sudah berjalan.")
            return
    except Exception:
        pass

    candidates = [
        r"C:\Program Files (x86)\digiCamControl\CameraControl.exe",
        r"C:\Program Files\digiCamControl\CameraControl.exe",
    ]
    for exe in candidates:
        if os.path.exists(exe):
            print(f"  [..] Menjalankan digiCamControl: {exe}")
            try:
                subprocess.Popen([exe], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                time.sleep(3.5)
                print("  [OK] digiCamControl dijalankan.")
                return
            except Exception as e:
                print(f"  [!] Gagal menjalankan digiCamControl: {e}")
                return

    print("  [!] digiCamControl belum ditemukan di folder standar.")
    print("      Install gratis dari: https://digicamcontrol.com/")
    print("      Lalu aktifkan: File > Settings > Webserver > Enable Webserver (port 5513)")


class DSLRBridgeHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep console output clean; ignore noisy polling logs
        path = getattr(self, "path", "")
        if "/api/dslr/status" in path or "/health" in path:
            return
        sys.stdout.write(f"  [HTTP] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()

    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _send_json(self, payload: Dict[str, Any], status: int = 200) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        route = parsed.path.rstrip("/") or "/"

        if route == "/health" or route == "/":
            self._send_json({"status": "ok", "service": "photobooth-dslr-bridge", "digicam_url": DIGICAM_URL})
            return

        if route == "/api/dslr/status":
            self._send_json(detect_camera())
            return

        if route == "/api/dslr/debug":
            self._send_json({
                "digicam_url": DIGICAM_URL,
                "camera": detect_camera(),
                "lastcaptured": _get_last_captured(),
                "session_folders": _get_session_folders(),
            })
            return

        if route == "/api/dslr/preview":
            self._handle_mjpeg_preview()
            return

        self._send_json({"detail": "Not found"}, status=404)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        route = parsed.path.rstrip("/")

        # Drain request body if present
        content_len = int(self.headers.get("Content-Length", "0") or "0")
        if content_len > 0:
            try:
                self.rfile.read(content_len)
            except Exception:
                pass

        if route == "/api/dslr/capture":
            result = capture_photo()
            self._send_json(result, status=200)
            return

        self._send_json({"detail": "Not found"}, status=404)

    def _handle_mjpeg_preview(self) -> None:
        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()

        try:
            _digicam_get("CMD=LiveViewWnd_Show", timeout=3.0)
        except Exception:
            pass
        time.sleep(0.15)

        while True:
            if _capture_event.is_set():
                time.sleep(0.15)
                continue
            try:
                frame = _digicam_get(path="/liveview.jpg", timeout=2.0)
                if frame and frame.startswith(b"\xff\xd8"):
                    header = (
                        b"--frame\r\n"
                        b"Content-Type: image/jpeg\r\n"
                        + f"Content-Length: {len(frame)}\r\n\r\n".encode("ascii")
                    )
                    self.wfile.write(header)
                    self.wfile.write(frame)
                    self.wfile.write(b"\r\n")
                    self.wfile.flush()
                time.sleep(0.06)  # ~15 fps
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
                break
            except Exception:
                time.sleep(0.25)


def main() -> None:
    global DIGICAM_URL
    parser = argparse.ArgumentParser(description="Photobooth PCKV - Local DSLR Bridge")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Bind port (default: 8000)")
    parser.add_argument("--digicam-url", default=DIGICAM_URL, help="digiCamControl webserver URL")
    parser.add_argument("--no-browser", action="store_true", help="Do not auto-open Photobooth website")
    args = parser.parse_args()

    DIGICAM_URL = args.digicam_url.rstrip("/")
    is_frozen = getattr(sys, "frozen", False)

    print("")
    print("========================================================")
    print("   Photobooth PCKV - DSLR Bridge (Canon / Sony / Nikon)")
    print("   Live Preview + Shutter Full-Res via 1 Kabel USB")
    print("========================================================")
    print("")
    _ensure_digicam_running()
    _try_set_transfer_to_pc()
    print("")
    print("  Checklist Kamera Canon:")
    print("   * Kabel USB Type-B tersambung ke laptop")
    print("   * Lensa mode MF (Manual Focus) & mode Shooting")
    print("   * SD card terpasang di kamera")
    print("   * Tutup Canon EOS Utility jika sedang terbuka")
    print(f"   * digiCamControl Webserver aktif di {DIGICAM_URL}")
    print("")

    try:
        server = ThreadingHTTPServer((args.host, args.port), DSLRBridgeHandler)
        server.daemon_threads = True
    except OSError as e:
        print(f"  [ERROR] Port {args.port} sudah dipakai aplikasi lain: {e}")
        print("  Tutup instance DSLR Bridge / backend lama lalu coba lagi.")
        if is_frozen:
            input("\n  Tekan Enter untuk keluar...")
        sys.exit(1)

    print(f"  [OK] Bridge aktif di  : http://{args.host}:{args.port}")
    print(f"  [OK] Website Photobooth: {PUBLIC_WEB_URL}")
    print("")
    print("  Biarkan jendela ini tetap terbuka selama sesi photobooth.")
    print("  Tekan Ctrl+C atau tutup jendela ini untuk berhenti.")
    print("========================================================")
    print("")

    # Auto-open deployed website when double-clicked as .exe
    if is_frozen and not args.no_browser:
        threading.Timer(1.2, lambda: webbrowser.open(PUBLIC_WEB_URL)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Menghentikan Photobooth DSLR Bridge...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
