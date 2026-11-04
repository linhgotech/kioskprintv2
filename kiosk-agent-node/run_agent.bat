@echo off
title AutoTicket Kiosk Background Agent (Node.js Edition)
cd /d "%~dp0"
echo ==================================================================
echo   AutoTicket Enterprise v2 - Kiosk Background Agent
echo   Connecting to EMQX Cloud and Localhost Printer Spooler...
echo ==================================================================
node agent.js
pause
