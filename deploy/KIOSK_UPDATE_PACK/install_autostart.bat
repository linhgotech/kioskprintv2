@echo off
title AutoTicket - Cai dat Tu khoi dong cung Windows
cd /d "%~dp0"
echo ==================================================================
echo   DANG KY AUTOTICKET TU DONG KHOI DONG CUNG WINDOWS (CHAY NGAM)
echo ==================================================================
echo.

set "TARGET=%~dp0AutoTicketAgent.exe"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"

echo [1/2] Dang ky vao Windows Registry Run...
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "AutoTicketAgent" /t REG_SZ /d "\"%TARGET%\" --silent" /f >nul 2>&1

echo [2/2] Tao khoi dong ngam trong thu muc Startup...
(
echo Set WshShell = CreateObject^("WScript.Shell"^)
echo WshShell.Run Chr^(34^) ^& "%TARGET%" ^& Chr^(34^) ^& " --silent", 0, False
) > "%STARTUP%\AutoTicketAgent.vbs"

echo.
echo ==================================================================
echo   [THANH CONG] AutoTicketAgent se tu dong chay ngam moi khi bat may!
echo   Khong hien cua so den, khong can thao tac thu cong.
echo ==================================================================
echo.
pause
