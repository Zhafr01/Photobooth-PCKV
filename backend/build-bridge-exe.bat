@echo off
setlocal
title Build Photobooth-DSLR-Bridge.exe

echo.
echo ========================================================
echo   Build Portable Windows EXE: Photobooth-DSLR-Bridge.exe
echo ========================================================
echo.

cd /d "%~dp0"

if not exist ".venv-build\Scripts\activate.bat" (
    echo [1/3] Membuat virtual environment .venv-build ...
    python -m venv .venv-build
    if errorlevel 1 (
        echo [ERROR] Python 3.10+ tidak ditemukan di PATH.
        pause
        exit /b 1
    )
)

call ".venv-build\Scripts\activate.bat"

echo [2/3] Menginstall Pillow ^& PyInstaller...
pip install --upgrade pip -q
pip install -q pillow pyinstaller

echo [3/3] Mem-build Photobooth-DSLR-Bridge.exe (1 file portable)...
pyinstaller ^
  --onefile ^
  --console ^
  --clean ^
  --name "Photobooth-DSLR-Bridge" ^
  dslr_bridge.py

if errorlevel 1 (
    echo.
    echo [ERROR] Build gagal!
    pause
    exit /b 1
)

echo.
echo ========================================================
echo   SUKSES! File .exe tersedia di:
echo   %~dp0dist\Photobooth-DSLR-Bridge.exe
echo.
echo   Copy file tersebut ke Asus TUF Windows 11 dan
echo   cukup double-click (tanpa perlu install Python)!
echo ========================================================
echo.
pause
