@echo off
title AutoTicket Enterprise v2 - Console Log Debug
cd /d "%~dp0"
echo ==================================================================
echo   CHAY AUTOTICKET AGENT O CHE DO XEM LOG DEBUG
echo   Nhan Ctrl+C de dung.
echo ==================================================================
echo.
"%~dp0AutoTicketAgent.exe" --show
pause
