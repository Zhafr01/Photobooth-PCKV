#!/usr/bin/env bash
# ============================================================
# start-dslr.sh — Universal DSLR launcher for Photobooth PCKV
# Supports: Sony Alpha A6000 | Canon EOS Rebel T5 (1200D)
# ============================================================
set -e

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$PROJECT_DIR/backend"
FRONTEND_DIR="$PROJECT_DIR/frontend"

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║   📷  Photobooth PCKV — DSLR Launcher   ║"
echo "╚══════════════════════════════════════════╝"
echo ""

# ── 1. USB Autosuspend Fix ────────────────────────────────────
echo "⚡ [1/4] Fixing USB autosuspend (requires sudo)..."
sudo sh -c 'echo -1 > /sys/module/usbcore/parameters/autosuspend' 2>/dev/null || true
for usb_path in /sys/bus/usb/devices/usb*/power/control; do
    sudo sh -c "echo on > $usb_path" 2>/dev/null || true
done
echo "   ✅ USB autosuspend disabled"

# ── 2. Kill GNOME automount (prevents PTP lock) ───────────────
echo "🔒 [2/4] Releasing GNOME gvfs camera lock..."
killall -9 gvfs-gphoto2-volume-monitor gvfsd-gphoto2 2>/dev/null || true
sleep 0.5
echo "   ✅ gvfs killed"

# ── 3. Detect Camera ─────────────────────────────────────────
echo "🔍 [3/4] Detecting connected camera..."
LSUSB_OUT=$(lsusb 2>/dev/null || echo "")

CAMERA_DETECTED=""
if echo "$LSUSB_OUT" | grep -q "054c:094e\|ILCE-6000"; then
    CAMERA_DETECTED="Sony Alpha-A6000"
elif echo "$LSUSB_OUT" | grep -q "04a9" && echo "$LSUSB_OUT" | grep -iq "canon\|eos\|1200d\|rebel"; then
    CAMERA_DETECTED="Canon EOS Rebel T5"
fi

if [ -n "$CAMERA_DETECTED" ]; then
    echo "   ✅ Terdeteksi: $CAMERA_DETECTED"
    echo ""
    echo "   ⚠️  Pastikan kamera dalam kondisi:"
    echo "      • Mode MF (Manual Focus) — wajib, AF akan menyebabkan hang"
    if echo "$CAMERA_DETECTED" | grep -q "Canon"; then
        echo "      • Menu → PC Connection → PTP"
        echo "      • SD card terpasang di kamera"
        echo "      • Mode Shooting (bukan Playback)"
    else
        echo "      • Mode PC Remote (Sony)"
    fi
else
    echo "   ⚠️  Tidak ada kamera DSLR terdeteksi."
    echo "      Pastikan kabel USB tersambung dan kamera dalam mode PTP/PC Remote."
    echo "      Backend tetap dijalankan — kamera bisa dicolok kapan saja."
fi
echo ""

# ── 4. Start Backend ─────────────────────────────────────────
echo "🚀 [4/4] Starting backend (port 8000)..."
# Kill any existing backend on port 8000
fuser -k 8000/tcp 2>/dev/null || true
sleep 0.5

cd "$BACKEND_DIR"
source .venv/bin/activate 2>/dev/null || true
python3 -m uvicorn app:app --host 0.0.0.0 --port 8000 &
BACKEND_PID=$!
echo "   ✅ Backend started (PID $BACKEND_PID)"

# ── 5. Start Frontend ────────────────────────────────────────
echo ""
echo "🌐 Starting frontend (port 5173)..."
cd "$FRONTEND_DIR"
npm run dev -- --host 0.0.0.0 &
FRONTEND_PID=$!
echo "   ✅ Frontend started (PID $FRONTEND_PID)"

echo ""
echo "════════════════════════════════════════════"
echo "  Backend  → http://localhost:8000"
echo "  Frontend → http://localhost:5173/Photobooth-PCKV/#/camera"
echo "════════════════════════════════════════════"
echo "  Tekan Ctrl+C untuk menghentikan semua."
echo ""

# Wait and trap Ctrl+C to kill both
trap "echo ''; echo '🛑 Stopping...'; kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; exit 0" SIGINT SIGTERM
wait $BACKEND_PID $FRONTEND_PID
