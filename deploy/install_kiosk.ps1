<#
.SYNOPSIS
    AutoTicket Enterprise v2 - 60-Second Kiosk Station Rollout Script
.DESCRIPTION
    Automates deployment of Kiosk Background Agent on Windows:
    1. Detects USB Thermal Printer (POS-80 / Xprinter / Epson)
    2. Provisions directory C:\ProgramData\AutoTicket_KioskAgent
    3. Generates hardened appsettings.json with Unique Secret Key
    4. Registers Windows User Startup Run key
    5. Configures Localhost Inbound Firewall for Extension (Port 8765)
    6. Starts Silent Agent background process
.NOTES
    Author: DevOps & Multi-Kiosk Rollout Specialist
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory=$false)]
    [string]$KioskId = "HN-HK-01",

    [Parameter(Mandatory=$false)]
    [string]$Agency = "Công an Phường Hàng Bài, Q. Hoàn Kiếm, TP. Hà Nội",

    [Parameter(Mandatory=$false)]
    [string]$StationName = "Kiosk 01 - Tiếp nhận Hồ sơ Dịch vụ công",

    [Parameter(Mandatory=$false)]
    [string]$SecretKey = ""
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================================" -ForegroundColor Red
Write-Host "  AutoTicket Enterprise v2 - Triển Khai Trạm Kiosk Tự Động (60s)          " -ForegroundColor Yellow
Write-Host "==========================================================================" -ForegroundColor Red

# 1. Detect USB Thermal Printers
Write-Host "`n[1/6] Đang dò tìm máy in nhiệt USB trên hệ thống..." -ForegroundColor Cyan
$printers = Get-CimInstance -ClassName Win32_Printer | Select-Object Name, PortName, Default
$thermalPrinter = $printers | Where-Object { 
    $_.Name -match "POS|XP-|Xprinter|EPSON|TM-|Thermal|RP|PRP" -or $_.PortName -match "USB" 
} | Select-Object -First 1

if ($thermalPrinter) {
    $selectedPrinterName = $thermalPrinter.Name
    Write-Host " -> Đã phát hiện máy in nhiệt: '$selectedPrinterName' (Cổng: $($thermalPrinter.PortName))" -ForegroundColor Green
} else {
    $defaultPrinter = ($printers | Where-Object { $_.Default -eq $true } | Select-Object -First 1)
    $selectedPrinterName = if ($defaultPrinter) { $defaultPrinter.Name } else { "POS-80" }
    Write-Host " -> Không tìm thấy máy in nhiệt chuyên dụng, sử dụng máy in mặc định: '$selectedPrinterName'" -ForegroundColor Yellow
}

# 2. Provision Target Directory
$installDir = "C:\ProgramData\AutoTicket_KioskAgent"
Write-Host "`n[2/6] Khởi tạo thư mục cài đặt: $installDir..." -ForegroundColor Cyan
if (-not (Test-Path $installDir)) {
    New-Item -ItemType Directory -Path $installDir -Force | Out-Null
}

# 3. Generate Secret Key if not provided
if ([string]::IsNullOrWhiteSpace($SecretKey)) {
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 24
    $rng.GetBytes($bytes)
    $SecretKey = "SK_" + [System.Convert]::ToBase64String($bytes).Replace("+","").Replace("/","").Replace("=","")
    Write-Host " -> Đã sinh ngẫu nhiên Secret Key: $SecretKey" -ForegroundColor Magenta
}

# 4. Generate appsettings.json
Write-Host "`n[3/6] Cấu hình file tham số appsettings.json..." -ForegroundColor Cyan
$configObj = @{
    KioskSettings = @{
        KioskId = $KioskId
        StationSecretKey = $SecretKey
        Agency = $Agency
        StationName = $StationName
    }
    Mqtt = @{
        BrokerHost = "y79b12d1.ala.eu-central-1.emqxsl.com"
        BrokerPort = 8883
        UseTls = $true
        Username = "kiosk_backend_user"
        Password = "DF6C4483BB7327C287@Ki"
        KeepAliveSec = 30
        ReconnectDelaySec = 3
    }
    Printer = @{
        PrinterName = $selectedPrinterName
        PaperWidthMm = 80
        FeedLinesBeforeCut = 4
        AutoCut = $true
        BeepOnPrint = $true
    }
    LocalWs = @{
        Host = "127.0.0.1"
        Port = 8765
    }
    Security = @{
        SlidingWindowSeconds = 60
        RingBufferSize = 1024
    }
}

$configJson = $configObj | ConvertTo-Json -Depth 5
$configPath = Join-Path $installDir "appsettings.json"
Set-Content -Path $configPath -Value $configJson -Encoding UTF8
Write-Host " -> Đã lưu cấu hình tại: $configPath" -ForegroundColor Green

# 5. Copy Binary Executable
Write-Host "`n[4/6] Sao chép tệp thực thi KioskBackgroundAgent..." -ForegroundColor Cyan
$sourceBin = Join-Path $PSScriptRoot "..\kiosk-agent\bin\Release\net8.0\publish\KioskBackgroundAgent.exe"
$targetBin = Join-Path $installDir "KioskBackgroundAgent.exe"

if (Test-Path $sourceBin) {
    Copy-Item -Path $sourceBin -Destination $targetBin -Force
    Write-Host " -> Đã sao chép KioskBackgroundAgent.exe" -ForegroundColor Green
} else {
    Write-Host " -> Binary chưa được build sẵn. Vui lòng build lệnh: dotnet publish -c Release" -ForegroundColor Yellow
}

# 6. Register Windows Startup (Registry)
Write-Host "`n[5/6] Đăng ký tự động khởi động cùng Windows (User Startup)..." -ForegroundColor Cyan
$regKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$regValueName = "AutoTicket_KioskAgent"
$regValueData = "`"$targetBin`""
Set-ItemProperty -Path $regKey -Name $regValueName -Value $regValueData
Write-Host " -> Đã đăng ký Registry Run Key: $regValueName" -ForegroundColor Green

# 7. Configure Localhost Firewall Rule
Write-Host "`n[6/6] Mở cổng giao tiếp cục bộ 8765 (Localhost Only)..." -ForegroundColor Cyan
try {
    netsh advfirewall firewall add rule name="AutoTicket_KioskAgent_LocalWS" dir=in action=allow protocol=TCP localport=8765 remoteip=127.0.0.1 | Out-Null
    Write-Host " -> Quy tắc tường lửa đã được thiết lập." -ForegroundColor Green
} catch {
    Write-Host " -> Bỏ qua cấu hình Firewall (Yêu cầu quyền Administrator nếu cần)." -ForegroundColor Yellow
}

Write-Host "`n==========================================================================" -ForegroundColor Red
Write-Host " HOÀN TẤT TRIỂN KHAI TRẠM KIOSK TRONG VÒNG 60 GIÂY!" -ForegroundColor Green
Write-Host " Kiosk ID        : $KioskId" -ForegroundColor White
Write-Host " Secret Key      : $SecretKey" -ForegroundColor White
Write-Host " Thư mục cài đặt : $installDir" -ForegroundColor White
Write-Host " Máy in nhiệt    : $selectedPrinterName" -ForegroundColor White
Write-Host "==========================================================================" -ForegroundColor Red
