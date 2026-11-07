@echo off
title AutoTicket Enterprise v2 - Kiosk Agent Launcher
cd /d "%~dp0"

echo ==================================================================
echo   AutoTicket Enterprise v2 - Kiosk Agent
echo   Kiosk ID: CT-CATPCT-9A
echo ==================================================================
echo.
echo [1] Chay ngam (Khong hien cua so CMD): chay file run_silent.vbs
echo [2] Cai dat khoi dong cung Windows   : chay file install_autostart.bat
echo [3] Xem log kiem tra truc tiep       : chay file run_debug.bat
echo.
echo Dang khoi dong che do xem log mac dinh...
"%~dp0AutoTicketAgent.exe" --show
pause
