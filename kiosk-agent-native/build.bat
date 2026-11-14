@echo off
echo ==============================================================
echo  Compiling AutoTicketAgent.exe with native .NET Framework csc.exe
echo ==============================================================

set UAC=C:\Windows\Microsoft.NET\assembly\GAC_MSIL\UIAutomationClient\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationClient.dll
set UAT=C:\Windows\Microsoft.NET\assembly\GAC_MSIL\UIAutomationTypes\v4.0_4.0.0.0__31bf3856ad364e35\UIAutomationTypes.dll
set WB=C:\Windows\Microsoft.NET\assembly\GAC_MSIL\WindowsBase\v4.0_4.0.0.0__31bf3856ad364e35\WindowsBase.dll

"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /target:exe /optimize+ /out:AutoTicketAgent.exe /r:System.Drawing.dll,System.Windows.Forms.dll,System.Web.Extensions.dll,"%UAC%","%UAT%","%WB%" Program.cs

if %ERRORLEVEL% EQU 0 (
    echo [BUILD SUCCESS] AutoTicketAgent.exe compiled successfully!
    copy /Y AutoTicketAgent.exe ..\AutoTicketAgent.exe
    if exist "..\deploy\KIOSK_UPDATE_PACK_T2_T6" copy /Y AutoTicketAgent.exe ..\deploy\KIOSK_UPDATE_PACK_T2_T6\AutoTicketAgent.exe
    if exist "..\deploy\KIOSK_UPDATE_PACK_T7_CN" copy /Y AutoTicketAgent.exe ..\deploy\KIOSK_UPDATE_PACK_T7_CN\AutoTicketAgent.exe
    if exist "..\deploy\KIOSK_UPDATE_PACK" copy /Y AutoTicketAgent.exe ..\deploy\KIOSK_UPDATE_PACK\AutoTicketAgent.exe
) else (
    echo [BUILD FAILED] Compilation error.
)
