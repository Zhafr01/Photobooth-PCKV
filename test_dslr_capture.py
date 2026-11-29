#!/usr/bin/env python3
import subprocess
import os
import glob
import time

def test_capture():
    print("1. Clearing gvfs lock...")
    subprocess.run(["killall", "-9", "gvfs-gphoto2-volume-monitor", "gvfsd-gphoto2"], stderr=subprocess.DEVNULL)
    time.sleep(0.5)

    print("2. Checking auto-detect...")
    res = subprocess.run(["gphoto2", "--auto-detect"], capture_output=True, text=True)
    print(res.stdout)
    if "Sony" not in res.stdout:
        print("❌ Sony camera not found in auto-detect! Is it ON and in PC Remote mode?")
        return False

    out_file = "/tmp/test_sony_capture.jpg"
    if os.path.exists(out_file):
        os.remove(out_file)

    print(f"3. Triggering shutter capture to {out_file}...")
    cmd = ["gphoto2", "--capture-image-and-download", "--filename", out_file, "--force-overwrite"]
    t0 = time.time()
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
    dur = time.time() - t0
    print(f"Result code: {res.returncode} in {dur:.2f}s")
    print("STDOUT:", res.stdout)
    print("STDERR:", res.stderr)

    if os.path.exists(out_file) and os.path.getsize(out_file) > 1000:
        print(f"✅ SUCCESS! Captured file size: {os.path.getsize(out_file)} bytes")
        return True
    else:
        print("❌ File was not captured or is empty.")
        return False

if __name__ == "__main__":
    test_capture()
