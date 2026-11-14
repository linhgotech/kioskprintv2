@echo off
title AutoTicket - Cau Hinh Microsoft Edge Kiosk
cd /d "%~dp0"

echo ==================================================================
echo   TOI UU HOA MICROSOFT EDGE MAC DINH CHO TRAM KIOSK
echo ==================================================================
echo.

echo [1/5] Chan tinh nang 'Sleeping Tabs' tren Cong Dich vu cong...
reg add "HKCU\Software\Policies\Microsoft\Edge\SleepingTabsBlockedForUrls" /v "1" /t REG_SZ /d "https://dichvucong.dancuquocgia.gov.vn" /f >nul 2>&1
reg add "HKCU\Software\Policies\Microsoft\Edge\SleepingTabsBlockedForUrls" /v "2" /t REG_SZ /d "https://*.dancuquocgia.gov.vn" /f >nul 2>&1
reg add "HKCU\Software\Policies\Microsoft\Edge\SleepingTabsBlockedForUrls" /v "3" /t REG_SZ /d "https://*.gov.vn" /f >nul 2>&1

reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge\SleepingTabsBlockedForUrls" /v "1" /t REG_SZ /d "https://dichvucong.dancuquocgia.gov.vn" /f >nul 2>&1
reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge\SleepingTabsBlockedForUrls" /v "2" /t REG_SZ /d "https://*.dancuquocgia.gov.vn" /f >nul 2>&1
reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge\SleepingTabsBlockedForUrls" /v "3" /t REG_SZ /d "https://*.gov.vn" /f >nul 2>&1

echo [2/5] Tat man hinh chao mung First-Run va thong bao dong bo...
reg add "HKCU\Software\Policies\Microsoft\Edge" /v "HideFirstRunExperience" /t REG_DWORD /d 1 /f >nul 2>&1
reg add "HKCU\Software\Policies\Microsoft\Edge" /v "AutoImportAtFirstRun" /t REG_DWORD /d 0 /f >nul 2>&1
reg add "HKCU\Software\Policies\Microsoft\Edge" /v "MetricsReportingEnabled" /t REG_DWORD /d 0 /f >nul 2>&1

reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge" /v "HideFirstRunExperience" /t REG_DWORD /d 1 /f >nul 2>&1
reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge" /v "AutoImportAtFirstRun" /t REG_DWORD /d 0 /f >nul 2>&1

echo [3/5] Kich hoat chay ngam Extension (Background Mode)...
reg add "HKCU\Software\Policies\Microsoft\Edge" /v "BackgroundModeEnabled" /t REG_DWORD /d 1 /f >nul 2>&1
reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge" /v "BackgroundModeEnabled" /t REG_DWORD /d 1 /f >nul 2>&1

echo [4/5] Cho phep cai dat va nap extension noi bo tram Kiosk...
reg add "HKCU\Software\Policies\Microsoft\Edge" /v "DeveloperToolsAvailability" /t REG_DWORD /d 1 /f >nul 2>&1
reg add "HKLM\SOFTWARE\Policies\Microsoft\Edge" /v "DeveloperToolsAvailability" /t REG_DWORD /d 1 /f >nul 2>&1

echo [5/5] Cau hinh mo Cong DVC mac dinh khi khoi dong Edge...
reg add "HKCU\Software\Policies\Microsoft\Edge" /v "RestoreOnStartup" /t REG_DWORD /d 4 /f >nul 2>&1
reg add "HKCU\Software\Policies\Microsoft\Edge\RestoreOnStartupURLs" /v "1" /t REG_SZ /d "https://dichvucong.dancuquocgia.gov.vn/portal/p/home/ho-so.html" /f >nul 2>&1

echo.
echo ==================================================================
echo   [HOAN TAT] Da thiet lap Microsoft Edge lam trinh duyet chuan Kiosk!
echo   - Tab Dich vu cong luon hoat dong (khong bao gio bi ngu)
echo   - Khong bao gio hien man hinh chao mung / popup bao loi phuc hoi
echo ==================================================================
echo.
pause
