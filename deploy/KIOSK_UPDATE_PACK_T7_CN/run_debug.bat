@echo off
title AutoTicket V2 - Console Log Debug (T7 - CN)
cd /d "%~dp0"
echo ==================================================================
echo   CHAY AUTOTICKET AGENT O CHE DO XEM LOG DEBUG (T7 - CN)
echo   Lich phuc vu: Thu 7 - Chu Nhat (07:00 - 20:00 lien tuc)
echo   Nhan Ctrl+C de dung.
echo ==================================================================
echo.
"%~dp0AutoTicketAgent.exe" --show
pause
