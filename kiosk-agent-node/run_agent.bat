@echo off
chcp 65001 >nul
title AutoTicket Enterprise v2 - Kiosk Background Agent (CT-CATPCT-9A)
cls
color 0A
echo ==================================================================
echo    AutoTicket Enterprise v2 - Kiosk Silent Agent (Node.js)        
echo    Tram Kiosk  : CT-CATPCT-9A                                     
echo    Cơ quan     : Cong an Tp. Can Tho                             
echo    Cong Ingestion Local: ws://127.0.0.1:8765/                     
echo    EMQX Cloud  : y79b12d1.ala.eu-central-1.emqxsl.com:8084        
echo ==================================================================
echo.
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel% neq 0 (
    color 0C
    echo [ERROR] Node.js chua duoc cai dat hoac chua them vao PATH!
    echo Vui long cai dat Node.js tu https://nodejs.org/
    pause
    exit /b 1
)

echo Dang khoi dong Kiosk Background Agent...
echo Nhan Ctrl+C de dung tien trinh.
echo.
node agent.js
pause
