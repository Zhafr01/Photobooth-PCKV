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


def _encode_dslr_jpeg(raw_bytes: bytes, max_dim: int = 2560) -> str:
    if Image is None:
        return base64.b64encode(raw_bytes).decode("ascii")
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb_img = img.convert("RGB")
        if max(rgb_img.size) > max_dim:
            scale = max_dim / max(rgb_img.size)
            new_size = (int(rgb_img.width * scale), int(rgb_img.height * scale))
            rgb_img = rgb_img.resize(new_size, Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb_img.save(buf, format="JPEG", quality=95)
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


def capture_photo() -> Dict[str, Any]:
    if not _capture_lock.acquire(blocking=False):
        return {"success": False, "error": "DSLR sedang sibuk menjepret foto"}

    _capture_event.set()
    try:
        prev_file = ""
        try:
            prev_file = _digicam_get("slc=get&param1=lastcaptured", timeout=2.0).decode("utf-8", errors="ignore").strip()
        except Exception:
            pass

        # Pause live view briefly for reliable Canon mirror slap & shutter
        try:
            _digicam_get("CMD=LiveViewWnd_Hide", timeout=2.0)
            time.sleep(0.15)
        except Exception:
            pass

        # Trigger hardware shutter
        _digicam_get("CMD=Capture", timeout=15.0)

        # Wait for the new photo filename to register (up to 12s)
        new_file = ""
        deadline = time.time() + 12.0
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
            return {
                "success": False,
                "error": "Kamera tidak mengembalikan file foto baru. Pastikan SD card terpasang & lensa mode MF.",
            }

        safe_name = urllib.parse.quote(new_file)
        img_bytes = _digicam_get(path=f"/image/{safe_name}", timeout=15.0)
        b64_str = _encode_dslr_jpeg(img_bytes)
        return {"success": True, "image": b64_str}
    except Exception as e:
        return {"success": False, "error": f"digiCamControl capture gagal: {e}"}
    finally:
        # Resume live view automatically
        try:
            _digicam_get("CMD=LiveViewWnd_Show", timeout=3.0)
        except Exception:
            pass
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
