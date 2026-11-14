@echo off
title AutoTicket - Dung Agent
taskkill /f /im AutoTicketAgent.exe >nul 2>&1
echo [OK] Da dung tien trinh AutoTicketAgent tren may Kiosk.
timeout /t 2 >nul
