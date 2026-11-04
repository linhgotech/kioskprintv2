@echo off
title AutoTicket Enterprise v2 - Kiosk Silent Agent
cd /d "%~dp0"

echo ==================================================================
echo    AutoTicket Enterprise v2 - Standalone Kiosk Agent
echo    Kiosk ID: CT-CATPCT-9A
echo    Agency  : Cong an Tp. Can Tho
echo    Status  : Starting native Windows background process...
echo ==================================================================
echo.

if exist "%~dp0AutoTicketAgent.exe" (
    echo [OK] Phat hien ban Native Agent khong can cai dat (AutoTicketAgent.exe)
    "%~dp0AutoTicketAgent.exe"
    goto end
)

if exist "%~dp0..\AutoTicketAgent.exe" (
    echo [OK] Phat hien ban Native Agent (..\AutoTicketAgent.exe)
    "%~dp0..\AutoTicketAgent.exe"
    goto end
)

if exist "%~dp0..\kiosk-agent-native\AutoTicketAgent.exe" (
    echo [OK] Phat hien ban Native Agent (..\kiosk-agent-native\AutoTicketAgent.exe)
    "%~dp0..\kiosk-agent-native\AutoTicketAgent.exe"
    goto end
)

where node >nul 2>nul
if %errorlevel% equ 0 (
    echo [OK] Node.js da san sang. Khoi chay agent.js...
    node agent.js
    goto end
)

echo [INFO] Su dung trinh PowerShell mac dinh cua Windows...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0agent.ps1"

:end
pause
