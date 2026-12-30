@echo off
setlocal EnableDelayedExpansion
title Photobooth PCKV - Windows DSLR Bridge

echo.
echo ================================================
echo   Photobooth PCKV - DSLR Bridge (Windows 11)
echo   Live Preview + Shutter Full-Res via 1 USB
echo ================================================
echo.

set "SCRIPT_DIR=%~dp0"
set "BACKEND_DIR=%SCRIPT_DIR%backend"
set "DIGICAM_EXE=C:\Program Files (x86)\digiCamControl\CameraControl.exe"
set "DSLR_BACKEND=digicamcontrol"
set "DIGICAM_URL=http://127.0.0.1:5513"

:: 1. Check / start digiCamControl
echo [1/3] Mengecek digiCamControl...
tasklist /FI "IMAGENAME eq CameraControl.exe" 2>NUL | find /I "CameraControl.exe" >NUL
if "%ERRORLEVEL%"=="0" (
    echo    OK - digiCamControl sudah berjalan.
) else (
    if exist "%DIGICAM_EXE%" (
        echo    Menjalankan digiCamControl...
        start "" "%DIGICAM_EXE%"
        timeout /t 4 /nobreak >NUL
    ) else (
        echo    [PERINGATAN] digiCamControl tidak ditemukan di:
        echo    %DIGICAM_EXE%
        echo.
        echo    Silakan install gratis dari: https://digicamcontrol.com/
        echo    Setelah terpasang:
        echo      1. Buka digiCamControl
        echo      2. File ^> Settings ^> Webserver ^> centang Enable Webserver (port 5513)
        echo      3. Pastikan kamera Canon ON, mode MF, SD card terpasang
        echo.
    )
)

echo.
echo    Pastikan kamera Canon dalam kondisi:
echo      * Kabel USB Type-B terhubung ke laptop
echo      * Mode MF (Manual Focus) dan dial Shooting (bukan Playback)
echo      * SD card terpasang di kamera
echo      * Tutup Canon EOS Utility jika sedang terbuka
echo      * Webserver digiCamControl aktif di port 5513
echo.

:: 2. Setup Python virtual environment
echo [2/3] Menyiapkan Python backend...
cd /d "%BACKEND_DIR%"
if not exist ".venv\Scripts\activate.bat" (
    echo    Membuat virtual environment .venv ...
    python -m venv .venv
    if errorlevel 1 (
        echo    [ERROR] Python tidak ditemukan. Install Python 3.10+ terlebih dahulu.
        pause
        exit /b 1
    )
)
call ".venv\Scripts\activate.bat"
pip install -q -r requirements.txt

:: 3. Run FastAPI DSLR bridge on localhost:8000
echo.
echo [3/3] Menjalankan DSLR Bridge di http://127.0.0.1:8000 ...
echo.
echo ================================================
echo   Buka web Photobooth yang sudah di-deploy:
echo   https://zhafr01.github.io/Photobooth-PCKV/#/camera
echo.
echo   Live preview ^& shutter Canon akan otomatis aktif!
echo   Tekan Ctrl+C untuk menghentikan.
echo ================================================
echo.

python -m uvicorn app:app --host 127.0.0.1 --port 8000
pause
