# AutoTicket Enterprise v2 - PowerShell Native Kiosk Agent
# Runs on any Windows 10/11 without any installation
$Host.UI.RawUI.WindowTitle = "AutoTicket Enterprise v2 - PowerShell Agent"
Write-Host "==================================================================" -ForegroundColor Green
Write-Host "   AutoTicket Enterprise v2 - Native Windows PowerShell Agent    " -ForegroundColor Green
Write-Host "   Zero Dependencies: Runs natively on Windows 10 & 11           " -ForegroundColor Green
Write-Host "==================================================================" -ForegroundColor Green
Write-Host ""

$ConfigPath = Join-Path $PSScriptRoot "config.json"
$KioskId = "CT-CATPCT-9A"
$PrinterName = "PrinterPOS-802BC2"
$Agency = "Công an Tp. Cần Thơ"
$LocalPort = 8765

if (Test-Path $ConfigPath) {
    try {
        $json = Get-Content $ConfigPath -Raw | ConvertFrom-Json
        if ($json.kiosk_id) { $KioskId = $json.kiosk_id }
        if ($json.printer_name) { $PrinterName = $json.printer_name }
        if ($json.agency) { $Agency = $json.agency }
    } catch {}
}

Write-Host "  Tram Kiosk  : $KioskId"
Write-Host "  Co quan     : $Agency"
Write-Host "  May in USB  : $PrinterName"
Write-Host "  Cong Ingest : http://127.0.0.1:$LocalPort/"
Write-Host ""

# Define Win32 Printer P/Invoke
$signature = @"
using System;
using System.Runtime.InteropServices;
public class RawPrinter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public class DOCINFOA {
        [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
    }
    [DllImport("winspool.drv", EntryPoint="OpenPrinterA", SetLastError=true)]
    public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
    [DllImport("winspool.drv", EntryPoint="ClosePrinter", SetLastError=true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", EntryPoint="StartDocPrinterA", SetLastError=true)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);
    [DllImport("winspool.drv", EntryPoint="EndDocPrinter", SetLastError=true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", EntryPoint="StartPagePrinter", SetLastError=true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", EntryPoint="EndPagePrinter", SetLastError=true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);
    [DllImport("winspool.drv", EntryPoint="WritePrinter", SetLastError=true)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    public static bool PrintBytes(string printerName, byte[] bytes) {
        IntPtr hPrinter = IntPtr.Zero;
        DOCINFOA di = new DOCINFOA { pDocName = "AutoTicket_Job", pDataType = "RAW" };
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) return false;
        if (!StartDocPrinter(hPrinter, 1, di)) { ClosePrinter(hPrinter); return false; }
        StartPagePrinter(hPrinter);
        IntPtr pUnmanaged = Marshal.AllocCoTaskMem(bytes.Length);
        Marshal.Copy(bytes, 0, pUnmanaged, bytes.Length);
        int written = 0;
        bool ok = WritePrinter(hPrinter, pUnmanaged, bytes.Length, out written);
        Marshal.FreeCoTaskMem(pUnmanaged);
        EndPagePrinter(hPrinter);
        EndDocPrinter(hPrinter);
        ClosePrinter(hPrinter);
        return ok && (written == bytes.Length);
    }
}
"@
Add-Type -TypeDefinition $signature -ErrorAction SilentlyContinue

function Remove-Diacritics ([string]$text) {
    if ([string]::IsNullOrEmpty($text)) { return "" }
    $norm = $text.Normalize([Text.NormalizationForm]::FormD)
    $sb = New-Object Text.StringBuilder
    foreach ($c in [char[]]$norm) {
        if ([Globalization.CharUnicodeInfo]::GetUnicodeCategory($c) -ne [Globalization.UnicodeCategory]::NonSpacingMark) {
            [void]$sb.Append($c)
        }
    }
    return $sb.ToString().Normalize([Text.NormalizationForm]::FormC).Replace("đ","d").Replace("Đ","D")
}

function Build-EscPosTicket ($dossier) {
    $ms = New-Object IO.MemoryStream
    # ESC @ - Init
    $ms.Write([byte[]]@(0x1B, 0x40), 0, 2)
    # ESC B 2 2 - Beep
    $ms.Write([byte[]]@(0x1B, 0x42, 0x02, 0x02), 0, 4)
    # Center
    $ms.Write([byte[]]@(0x1B, 0x61, 0x01), 0, 3)

    $writeText = {
        param($str)
        $clean = Remove-Diacritics $str
        $bytes = [Text.Encoding]::ASCII.GetBytes($clean)
        $ms.Write($bytes, 0, $bytes.Length)
    }

    & $writeText "$($Agency.ToUpper())`n"
    & $writeText "Kiosk Tiep Nhan Ho So`n"
    & $writeText "--------------------------------`n"

    # Title Double Height & Width
    $ms.Write([byte[]]@(0x1B, 0x21, 0x30), 0, 3)
    & $writeText "PHIEU TIEP NHAN`n"
    $ms.Write([byte[]]@(0x1B, 0x21, 0x00), 0, 3)
    & $writeText "(In tu dong tu AutoTicket v2)`n`n"

    # Left Align
    $ms.Write([byte[]]@(0x1B, 0x61, 0x00), 0, 3)
    & $writeText "MA HO SO : $($dossier.dossier_code)`n"
    & $writeText "NGUOI NOP: $($dossier.citizen_name)`n"
    if ($dossier.cccd) { & $writeText "SO CCCD  : $($dossier.cccd)`n" }
    if ($dossier.phone) { & $writeText "SO DT    : $($dossier.phone)`n" }
    & $writeText "THOI GIAN: $(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')`n"
    & $writeText "--------------------------------`n"

    # Center
    $ms.Write([byte[]]@(0x1B, 0x61, 0x01), 0, 3)
    & $writeText "Cam on quy cong dan!`nVui long cho goi so tai quay.`n`n"

    # Cut Paper
    $ms.Write([byte[]]@(0x1B, 0x64, 0x04), 0, 3)
    $ms.Write([byte[]]@(0x1D, 0x56, 0x42, 0x00), 0, 4)

    return $ms.ToArray()
}

# Start HttpListener
$listener = New-Object Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$LocalPort/")
$listener.Start()
Write-Host "[Local Ingest] Agent HTTP server dang lang nghe tai http://127.0.0.1:$LocalPort/" -ForegroundColor Green
Write-Host "San sang nhan ho so va lenh in. Nhan Ctrl+C de dung.`n"

while ($listener.IsListening) {
    try {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response

        $res.AddHeader("Access-Control-Allow-Origin", "*")
        $res.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        $res.AddHeader("Access-Control-Allow-Headers", "Content-Type")

        if ($req.HttpMethod -eq "OPTIONS") {
            $res.StatusCode = 204
            $res.Close()
            continue
        }

        if ($req.HttpMethod -eq "POST") {
            $reader = New-Object IO.StreamReader($req.InputStream, $req.ContentEncoding)
            $body = $reader.ReadToEnd()
            $dossier = $body | ConvertFrom-Json

            Write-Host "[Extension IN] Ho so moi: $($dossier.dossier_code) - $($dossier.citizen_name)" -ForegroundColor Cyan
            
            # Auto-print if marked as print request, or ready to print
            if ($dossier.action -eq "PRINT" -or $req.RawUrl -like "*print*") {
                Write-Host "-> Dang truyen byte ESC/POS toi may in: $PrinterName..." -ForegroundColor Yellow
                $escPos = Build-EscPosTicket $dossier
                $ok = [RawPrinter]::PrintBytes($PrinterName, $escPos)
                if ($ok) {
                    Write-Host ">>> IN PHIEU TIEP NHAN THANH CONG! <<<" -ForegroundColor Green
                } else {
                    Write-Host "[ERROR] Khong the gui lenh in toi $PrinterName" -ForegroundColor Red
                }
            }

            $respBytes = [Text.Encoding]::UTF8.GetBytes('{"status":"OK","kiosk_id":"' + $KioskId + '"}')
            $res.ContentType = "application/json"
            $res.OutputStream.Write($respBytes, 0, $respBytes.Length)
            $res.Close()
            continue
        }

        # Health Check
        $health = [Text.Encoding]::UTF8.GetBytes('{"status":"ONLINE","kiosk_id":"' + $KioskId + '","printer":"' + $PrinterName + '"}')
        $res.ContentType = "application/json"
        $res.OutputStream.Write($health, 0, $health.Length)
        $res.Close()

    } catch {
        # continue loop
    }
}
