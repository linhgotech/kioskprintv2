@echo off
title AutoTicket V2 - Tan Hung Phat (Lich T7 - CN 07:00-20:00)
cd /d "%~dp0"

echo ==================================================================
echo   AutoTicket V2 - Tan Hung Phat
echo   Kiosk ID: CT-CATPCT-9A
echo   Lich phuc vu: Thu 7 - Chu Nhat (07:00 - 20:00 lien tuc)
echo ==================================================================
echo.
echo [1] Chay tu dong (Hien lich 3s roi tu dong an): AutoTicketAgent.exe
echo [2] Cai dat khoi dong cung Windows           : install_autostart.bat
echo [3] Xem log kiem tra truc tiep               : run_debug.bat
echo.
"%~dp0AutoTicketAgent.exe"
pause
