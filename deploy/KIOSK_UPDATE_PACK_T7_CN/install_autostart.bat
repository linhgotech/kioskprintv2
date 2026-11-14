@echo off
title AutoTicket - Cai dat He Thong Kiosk Cuoi Tuan (T7-CN 07:00-20:00)
cd /d "%~dp0"
echo ==================================================================
echo   DANG KY AUTOTICKET TU DONG KHOI DONG CUNG WINDOWS (CHAY NGAM)
echo   LICH PHUC VU CUOI TUAN: THU 7 - CHU NHAT (TU 7H DEN 20H)
echo   CHUAN HOA TRINH DUYET MICROSOFT EDGE MAC DINH TRAM KIOSK
echo ==================================================================
echo.

set "TARGET=%~dp0AutoTicketAgent.exe"
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"

echo [1/3] Dang ky AutoTicketAgent vao Windows Registry Run...
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "AutoTicketAgent" /t REG_SZ /d "\"%TARGET%\" --silent" /f >nul 2>&1

echo [2/3] Tao khoi dong ngam trong thu muc Startup...
(
echo Set WshShell = CreateObject^("WScript.Shell"^)
echo WshShell.Run Chr^(34^) ^& "%TARGET%" ^& Chr^(34^) ^& " --silent", 0, False
) > "%STARTUP%\AutoTicketAgent.vbs"

echo [3/3] Cau hinh Microsoft Edge Kiosk Policies (Chan sleep tab DVC, tat popup)...
call "%~dp0setup_edge_policies.bat" >nul 2>&1

:: Tao phim tat khoi chay Edge Kiosk ra Desktop
set "EDGE_EXE="
if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
    set "EDGE_EXE=C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
) else if exist "C:\Program Files\Microsoft\Edge\Application\msedge.exe" (
    set "EDGE_EXE=C:\Program Files\Microsoft\Edge\Application\msedge.exe"
)

if not "%EDGE_EXE%"=="" (
    powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut([System.IO.Path]::Combine([Environment]::GetFolderPath('Desktop'), 'Tra Cuu Dich Vu Cong (Kiosk Edge).lnk')); $s.TargetPath = '%EDGE_EXE%'; $s.Arguments = '--app=\"https://dichvucong.dancuquocgia.gov.vn/portal/p/home/ho-so.html\" --load-extension=\"%~dp0extension\" --no-first-run --no-default-browser-check --disable-session-crashed-bubble'; $s.Save()" >nul 2>&1
)

echo.
echo ==================================================================
echo   [THANH CONG] He thong da san sang tren Microsoft Edge!
echo   - AutoTicketAgent tu dong chay ngam moi khi bat may (Lich T7-CN 7h-20h)
echo   - Microsoft Edge chuan hoa Kiosk Mode khong loi phuc hoi, khong sleep tab
echo   - Da tao phim tat 'Tra Cuu Dich Vu Cong (Kiosk Edge)' tren Desktop
echo ==================================================================
echo.
pause
