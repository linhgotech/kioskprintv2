<#
.SYNOPSIS
    AutoTicket Enterprise v2 - 60-Second Kiosk Station Rollout Script
.DESCRIPTION
    Automates deployment of Standalone Native Windows Kiosk Agent:
    1. Detects USB Thermal Printer (PrinterPOS-802BC2 / POS-80 / Xprinter / Epson)
    2. Provisions directory C:\ProgramData\AutoTicket_KioskAgent
    3. Generates config.json with Station parameters
    4. Copies AutoTicketAgent.exe (Native Standalone 71KB)
    5. Registers Windows User Startup (Registry Run & shell:startup VBS) in Silent Mode
    6. Starts Agent in Background
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory=$false)]
    [string]$KioskId = "CT-CATPCT-9A",

    [Parameter(Mandatory=$false)]
    [string]$Agency = "Công an Tp. Cần Thơ",

    [Parameter(Mandatory=$false)]
    [string]$StationName = "Kiosk Công an Tp. Cần Thơ",

    [Parameter(Mandatory=$false)]
    [string]$SecretKey = "SK_4ca68e9ea31b3833f9d7ccf658dc2e76",

    [Parameter(Mandatory=$false)]
    [string]$ScheduleType = "T2_T6" # "T2_T6" (Hành chính T2-T6: 7-11h, 13-17h) hoặc "T7_CN" (Cuối tuần T7-CN: 7-20h)
)

$ErrorActionPreference = "Stop"

$isWeekend = ($ScheduleType -match "T7|CN|WEEKEND")
$packFolder = if ($isWeekend) { "KIOSK_UPDATE_PACK_T7_CN" } else { "KIOSK_UPDATE_PACK_T2_T6" }
$scheduleLabel = if ($isWeekend) { "Cuối Tuần (Thứ 7 - CN: 07:00 - 20:00)" } else { "Hành Chính (Thứ 2 - T6: 7-11h, 13-17h)" }

Write-Host "==========================================================================" -ForegroundColor Red
Write-Host "  AutoTicket Enterprise v2 - Triển Khai Trạm Kiosk Tự Động (60 Giây)      " -ForegroundColor Yellow
Write-Host "==========================================================================" -ForegroundColor Red

# 1. Detect USB Thermal Printers
Write-Host "`n[1/5] Đang dò tìm máy in nhiệt USB trên hệ thống..." -ForegroundColor Cyan
$printers = Get-CimInstance -ClassName Win32_Printer | Select-Object Name, PortName, Default
$thermalPrinter = $printers | Where-Object { 
    $_.Name -match "POS|XP-|Xprinter|EPSON|TM-|Thermal|RP|PRP|802BC" -or $_.PortName -match "USB" 
} | Select-Object -First 1

if ($thermalPrinter) {
    $selectedPrinterName = $thermalPrinter.Name
    Write-Host " -> Đã phát hiện máy in nhiệt: '$selectedPrinterName' (Cổng: $($thermalPrinter.PortName))" -ForegroundColor Green
} else {
    $defaultPrinter = ($printers | Where-Object { $_.Default -eq $true } | Select-Object -First 1)
    $selectedPrinterName = if ($defaultPrinter) { $defaultPrinter.Name } else { "PrinterPOS-802BC2" }
    Write-Host " -> Không tìm thấy máy in nhiệt chuyên dụng, sử dụng cấu hình mặc định: '$selectedPrinterName'" -ForegroundColor Yellow
}

# 2. Provision Target Directory
$installDir = "C:\ProgramData\AutoTicket_KioskAgent"
Write-Host "`n[2/5] Khởi tạo thư mục cài đặt: $installDir..." -ForegroundColor Cyan
if (-not (Test-Path $installDir)) {
    New-Item -ItemType Directory -Path $installDir -Force | Out-Null
}

# 3. Generate config.json
Write-Host "`n[3/6] Tạo file cấu hình config.json (Lịch: $scheduleLabel)..." -ForegroundColor Cyan
$configObj = @{
    kiosk_id = $KioskId
    secret_key = $SecretKey
    agency = $Agency
    station_name = $StationName
    printer_name = $selectedPrinterName
    schedule_type = if ($isWeekend) { "T7_CN" } else { "WEEKDAY" }
    emqx = @{
        host = "y79b12d1.ala.eu-central-1.emqxsl.com"
        port = 8084
        user = "kiosk_backend_user"
        pass = "DF6C4483BB7327C287@Ki"
    }
    local_port = 8765
    silent_mode = $true
}

$configJson = $configObj | ConvertTo-Json -Depth 5
$configPath = Join-Path $installDir "config.json"
Set-Content -Path $configPath -Value $configJson -Encoding UTF8
Write-Host " -> Đã lưu cấu hình tại: $configPath" -ForegroundColor Green

# 4. Copy Binary Executable
Write-Host "`n[4/6] Sao chép tệp thực thi AutoTicketAgent.exe..." -ForegroundColor Cyan
$sourceBin = Join-Path $PSScriptRoot "$packFolder\AutoTicketAgent.exe"
if (-not (Test-Path $sourceBin)) {
    $sourceBin = Join-Path $PSScriptRoot "KIOSK_UPDATE_PACK_T2_T6\AutoTicketAgent.exe"
}
if (-not (Test-Path $sourceBin)) {
    $sourceBin = Join-Path $PSScriptRoot "..\AutoTicketAgent.exe"
}
$targetBin = Join-Path $installDir "AutoTicketAgent.exe"

if (Test-Path $sourceBin) {
    Copy-Item -Path $sourceBin -Destination $targetBin -Force
    Write-Host " -> Đã sao chép AutoTicketAgent.exe (Native Standalone)" -ForegroundColor Green
} else {
    Write-Host " -> CẢNH BÁO: Chưa tìm thấy AutoTicketAgent.exe tại nguồn. Vui lòng kiểm tra lại." -ForegroundColor Yellow
}

# 5. Register Windows Startup (Registry & Startup VBS - Silent Mode)
Write-Host "`n[5/5] Cấu hình khởi động ngầm cùng Windows (Zero-Touch Boot)..." -ForegroundColor Cyan
try {
    $regKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
    $regValueName = "AutoTicketAgent"
    $regValueData = "`"$targetBin`" --silent"
    Set-ItemProperty -Path $regKey -Name $regValueName -Value $regValueData
    Write-Host " -> Đã đăng ký Registry Run Key: $regValueName" -ForegroundColor Green
} catch {
    Write-Host " -> Bỏ qua Registry. Dùng Startup VBS fallback." -ForegroundColor Yellow
}

$startupFolder = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Startup)
if (Test-Path $startupFolder) {
    $vbsPath = Join-Path $startupFolder "AutoTicketAgent.vbs"
    $vbsContent = "Set WshShell = CreateObject(""WScript.Shell"")`r`nWshShell.Run Chr(34) & ""$targetBin"" & Chr(34) & "" --silent"", 0, False`r`n"
    [System.IO.File]::WriteAllText($vbsPath, $vbsContent, [System.Text.Encoding]::ASCII)
    Write-Host " -> Đã tạo file VBS khởi động ngầm trong: shell:startup" -ForegroundColor Green
}

# Start agent now
Write-Host "`nKhởi chạy AutoTicketAgent ở chế độ chạy ngầm ngay bây giờ..." -ForegroundColor Cyan
Start-Process -FilePath $targetBin -ArgumentList "--silent"

# 6. Standardize Microsoft Edge for Kiosk Mode
Write-Host "`n[6/6] Chuẩn hóa trình duyệt Microsoft Edge làm mặc định trên trạm Kiosk..." -ForegroundColor Cyan

# Copy Extension to permanent ProgramData location
$targetExtDir = Join-Path $installDir "extension"
$sourceExtDir = Join-Path $PSScriptRoot "$packFolder\extension"
if (-not (Test-Path $sourceExtDir)) {
    $sourceExtDir = Join-Path $PSScriptRoot "KIOSK_UPDATE_PACK_T2_T6\extension"
}
if (-not (Test-Path $sourceExtDir)) {
    $sourceExtDir = Join-Path $PSScriptRoot "..\extension"
}
if (Test-Path $sourceExtDir) {
    Copy-Item -Path $sourceExtDir -Destination $targetExtDir -Recurse -Force
    Write-Host " -> Đã sao chép Extension ($scheduleLabel) vào: $targetExtDir" -ForegroundColor Green
}

# Copy Edge launcher bat
$launcherBatSource = Join-Path $PSScriptRoot "$packFolder\start_edge_kiosk.bat"
if (-not (Test-Path $launcherBatSource)) {
    $launcherBatSource = Join-Path $PSScriptRoot "KIOSK_UPDATE_PACK_T2_T6\start_edge_kiosk.bat"
}
if (Test-Path $launcherBatSource) {
    Copy-Item -Path $launcherBatSource -Destination (Join-Path $installDir "start_edge_kiosk.bat") -Force
}

# Apply Edge Kiosk Policies (Disable sleeping tabs for portal, disable first run)
try {
    $edgePolicyKey = "HKCU:\Software\Policies\Microsoft\Edge"
    if (-not (Test-Path $edgePolicyKey)) { New-Item -Path $edgePolicyKey -Force | Out-Null }
    Set-ItemProperty -Path $edgePolicyKey -Name "HideFirstRunExperience" -Value 1 -Type DWord
    Set-ItemProperty -Path $edgePolicyKey -Name "BackgroundModeEnabled" -Value 1 -Type DWord
    Set-ItemProperty -Path $edgePolicyKey -Name "AutoImportAtFirstRun" -Value 0 -Type DWord
    Set-ItemProperty -Path $edgePolicyKey -Name "RestoreOnStartup" -Value 4 -Type DWord

    $sleepBlockKey = "HKCU:\Software\Policies\Microsoft\Edge\SleepingTabsBlockedForUrls"
    if (-not (Test-Path $sleepBlockKey)) { New-Item -Path $sleepBlockKey -Force | Out-Null }
    Set-ItemProperty -Path $sleepBlockKey -Name "1" -Value "https://dichvucong.dancuquocgia.gov.vn" -Type String
    Set-ItemProperty -Path $sleepBlockKey -Name "2" -Value "https://*.dancuquocgia.gov.vn" -Type String

    $restoreUrlKey = "HKCU:\Software\Policies\Microsoft\Edge\RestoreOnStartupURLs"
    if (-not (Test-Path $restoreUrlKey)) { New-Item -Path $restoreUrlKey -Force | Out-Null }
    Set-ItemProperty -Path $restoreUrlKey -Name "1" -Value "https://dichvucong.dancuquocgia.gov.vn/portal/p/home/ho-so.html" -Type String
    Write-Host " -> Đã thiết lập chính sách Microsoft Edge Kiosk (Chặn sleep tab, tắt popup rác)" -ForegroundColor Green
} catch {
    Write-Host " -> Ghi chú: Cần quyền Administrator để áp dụng toàn bộ Edge Policy HKLM." -ForegroundColor Yellow
}

# Create Desktop Shortcut for Edge Kiosk
try {
    $edgeExe = ""
    if (Test-Path "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe") {
        $edgeExe = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
    } elseif (Test-Path "C:\Program Files\Microsoft\Edge\Application\msedge.exe") {
        $edgeExe = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
    }

    if ($edgeExe) {
        $desktopPath = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Desktop)
        $wshShell = New-Object -ComObject WScript.Shell
        $shortcut = $wshShell.CreateShortcut((Join-Path $desktopPath "Tra Cuu Dich Vu Cong (Kiosk Edge).lnk"))
        $shortcut.TargetPath = $edgeExe
        $shortcut.Arguments = "--app=""https://dichvucong.dancuquocgia.gov.vn/portal/p/home/ho-so.html"" --load-extension=""$targetExtDir"" --no-first-run --no-default-browser-check --disable-session-crashed-bubble"
        $shortcut.IconLocation = "$edgeExe,0"
        $shortcut.Description = "Cổng Dịch Vụ Công Bộ Công An (Microsoft Edge Kiosk Mode)"
        $shortcut.Save()
        Write-Host " -> Đã tạo phím tắt Desktop khởi chạy Microsoft Edge Kiosk tối ưu" -ForegroundColor Green
    }
} catch {
    Write-Host " -> Không thể tạo shortcut desktop: $_" -ForegroundColor Yellow
}

Write-Host "`n==========================================================================" -ForegroundColor Red
Write-Host " HOÀN TẤT TRIỂN KHAI TRẠM KIOSK THÀNH CÔNG!" -ForegroundColor Green
Write-Host " Kiosk ID        : $KioskId" -ForegroundColor White
Write-Host " Lịch phục vụ    : $scheduleLabel" -ForegroundColor Yellow
Write-Host " Thư mục cài đặt : $installDir" -ForegroundColor White
Write-Host " Máy in nhiệt    : $selectedPrinterName" -ForegroundColor White
Write-Host " Trình duyệt     : Microsoft Edge (Tối ưu hóa Kiosk App & Chặn sleep tab)" -ForegroundColor White
Write-Host " Trạng thái      : Chạy ngầm 100%, tự bật khi mở máy, không cần mở port firewall." -ForegroundColor Green
Write-Host "==========================================================================" -ForegroundColor Red
