@echo off
title AutoTicket - Go bo Tu khoi dong cung Windows
cd /d "%~dp0"
echo ==================================================================
echo   GO BO AUTOTICKET KHOI DONG CUNG WINDOWS
echo ==================================================================
echo.

set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"

echo [1/3] Xoa khoi Registry Run...
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "AutoTicketAgent" /f >nul 2>&1

echo [2/3] Xoa script trong thu muc Startup...
if exist "%STARTUP%\AutoTicketAgent.vbs" del /f /q "%STARTUP%\AutoTicketAgent.vbs"

echo [3/3] Dung tien trinh AutoTicketAgent dang chay...
taskkill /f /im AutoTicketAgent.exe >nul 2>&1

echo.
echo ==================================================================
echo   [HOAN TAT] Da go bo Auto-Start va dung tien trinh agent.
echo ==================================================================
echo.
pause
