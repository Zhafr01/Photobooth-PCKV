#!/usr/bin/env bash
echo "=== Menyiapkan Sony A6000 Webcam untuk Photobooth PCKV ==="

# 1. Hentikan GVFS yang mengunci kamera
killall -9 gvfs-gphoto2-volume-monitor 2>/dev/null
killall -9 gvfsd-gphoto2 2>/dev/null

# 2. Muat modul v4l2loopback jika belum ada
if ! lsmod | grep -q v4l2loopback; then
    echo "Memuat modul kernel v4l2loopback..."
    sudo modprobe v4l2loopback exclusive_caps=1 card_label="Sony A6000 Cam" max_buffers=2
fi

# 3. Cari perangkat video virtual (Sony A6000 Cam atau v4l2loopback)
VIDEO_DEV=$(v4l2-ctl --list-devices 2>/dev/null | grep -E -A 1 "Sony A6000 Cam|v4l2loopback|OBS Virtual Camera" | grep -o "/dev/video[0-9]*" | head -n 1)

if [ -z "$VIDEO_DEV" ]; then
    VIDEO_DEV="/dev/video4"
fi
echo "✅ Menggunakan virtual webcam device: $VIDEO_DEV"

# 4. Tes koneksi gphoto2
echo "Mengecek koneksi USB Sony A6000..."
gphoto2 --auto-detect

# 5. Mulai streaming MJPEG ke Virtual Device
echo ""
echo "=========================================================="
echo "🔴 STREAMING AKTIF! Buka Photobooth di browser dan pilih"
echo "   kamera 'Sony A6000 Cam' pada dropdown kamera."
echo "   (Tekan Ctrl+C di terminal ini untuk berhenti)"
echo "=========================================================="
echo ""

gphoto2 --stdout --capture-movie | ffmpeg -i - -vcodec rawvideo -pix_fmt yuv420p -threads 0 -f v4l2 "$VIDEO_DEV"
