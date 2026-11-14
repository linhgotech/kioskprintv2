@echo off
title AutoTicket - Khoi chay Microsoft Edge Kiosk
cd /d "%~dp0"

echo ==================================================================
echo   KHOI CHAY MICROSOFT EDGE CHO TRAM KIOSK DICH VU CONG
echo ==================================================================
echo.

:: 1. Tim duong dan msedge.exe tren he thong
set "EDGE_EXE="
if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
    set "EDGE_EXE=C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
) else if exist "C:\Program Files\Microsoft\Edge\Application\msedge.exe" (
    set "EDGE_EXE=C:\Program Files\Microsoft\Edge\Application\msedge.exe"
) else (
    where msedge.exe >nul 2>&1
    if %errorlevel% equ 0 (
        for /f "delims=" %%I in ('where msedge.exe') do set "EDGE_EXE=%%I"
    )
)

if "%EDGE_EXE%"=="" (
    echo [LOI] Khong tim thay trinh duyet Microsoft Edge tren he thong!
    pause
    exit /b 1
)

:: 2. Xac dinh duong dan Extension & Cong DVC
set "EXT_DIR=%~dp0extension"
set "PORTAL_URL=https://dichvucong.dancuquocgia.gov.vn/portal/p/home/ho-so.html"

echo [1/2] Trinh duyet  : %EDGE_EXE%
echo [2/2] AutoTicket Ext: %EXT_DIR%
echo       Cong DVC     : %PORTAL_URL%
echo.

:: 3. Khoi chay Microsoft Edge toi uu cho Kiosk (App mode, load extension, chan popup rac)
start "" "%EDGE_EXE%" ^
    --app="%PORTAL_URL%" ^
    --load-extension="%EXT_DIR%" ^
    --no-first-run ^
    --no-default-browser-check ^
    --disable-session-crashed-bubble ^
    --disable-features=Translate,OptimizationHints ^
    --restore-last-session=false

echo [OK] Microsoft Edge da duoc khoi chay voi tien ich AutoTicket!
