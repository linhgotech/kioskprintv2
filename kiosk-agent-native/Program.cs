using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Runtime.InteropServices;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Diagnostics;
using Microsoft.Win32;

namespace AutoTicket.NativeAgent
{
    public class KioskConfig
    {
        public string kiosk_id = "CT-CATPCT-9A";
        public string secret_key = "SK_4ca68e9ea31b3833f9d7ccf658dc2e76";
        public string agency = "Công an Tp. Cần Thơ";
        public string station_name = "Kiosk Công an Tp. Cần Thơ";
        public string printer_name = "PrinterPOS-802BC2";
        public string emqx_host = "y79b12d1.ala.eu-central-1.emqxsl.com";
        public int emqx_port = 8084;
        public string emqx_user = "kiosk_backend_user";
        public string emqx_pass = "DF6C4483BB7327C287@Ki";
        public int local_port = 8765;
        public bool silent_mode = false;
        public string schedule_type = "WEEKDAY"; // "WEEKDAY" (T2-T6: 7-11h, 13-17h) or "T7_CN" (T7-CN: 7-20h)
    }

    public class DossierInfo
    {
        public string dossier_code = "";
        public string citizen_name = "";
        public string cccd = "";
        public string phone = "";
        public string agency = "";
        public string procedure = "";
        public long timestamp = 0;
        public string session_token = "";
        public long created_at = 0;
        public int expires_in = 60;
        public bool is_printed = false;
        public bool is_detail_screen = true;
        public bool ready_to_print = true;
        public string status = "ACTIVE";
    }

    public class PrintRequest
    {
        public string req_id = "";
        public string kiosk_id = "";
        public string dossier_code = "";
        public string citizen_name = "";
        public string cccd = "";
        public string phone = "";
        public string agency = "";
        public string session_token = "";
        public long client_timestamp = 0;
        public Dictionary<string, object> auth = null;
    }

    public class PrintSecurityGuard
    {
        private string _activeSessionToken = "";
        private string _currentProfileCode = "";
        private long _sessionCreatedAt = 0;
        private bool _isPrinted = false;
        private readonly HashSet<string> _consumedRequestIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly object _lock = new object();

        // Được gọi khi Extension hoặc Scraper bóc tách được hồ sơ mới trên màn hình Kiosk
        public void UpdateActiveSession(string profileCode, string token)
        {
            lock (_lock)
            {
                _currentProfileCode = profileCode ?? "";
                _activeSessionToken = token ?? "";
                _sessionCreatedAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                _isPrinted = false; // Mở khóa cho 1 lượt in duy nhất
            }
        }

        // Được gọi khi người dân rời khỏi trang chi tiết hồ sơ trên Kiosk hoặc hủy phiên
        public void ClearSession()
        {
            lock (_lock)
            {
                _activeSessionToken = "";
                _currentProfileCode = "";
                _isPrinted = true;
            }
        }

        public string GetActiveSessionToken()
        {
            lock (_lock) { return _activeSessionToken; }
        }

        public string GetCurrentProfileCode()
        {
            lock (_lock) { return _currentProfileCode; }
        }

        public bool IsSessionActive()
        {
            lock (_lock)
            {
                if (string.IsNullOrEmpty(_activeSessionToken) || string.IsNullOrEmpty(_currentProfileCode)) return false;
                long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                if (now - _sessionCreatedAt > 60) return false;
                return !_isPrinted;
            }
        }

        // Bộ thẩm định an ninh 3 lớp trước khi cho phép in
        public bool ValidatePrintRequest(string reqId, string incomingToken, string incomingProfileCode, out string rejectReason, out string statusCode)
        {
            lock (_lock)
            {
                long now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();

                // Lớp 1: Khóa theo trạng thái hiển thị thực tế (Presence Screen Lock)
                if (string.IsNullOrEmpty(_activeSessionToken) || string.IsNullOrEmpty(_currentProfileCode))
                {
                    statusCode = "REJECTED_KIOSK_IDLE";
                    rejectReason = "Trạm Kiosk hiện không mở hồ sơ nào trên màn hình.";
                    return false;
                }

                // Chống in lặp gói tin / Replay Attack bằng Request ID
                if (!string.IsNullOrEmpty(reqId) && _consumedRequestIds.Contains(reqId))
                {
                    statusCode = "DUPLICATE_REJECTED";
                    rejectReason = "Lệnh in bị trùng lặp (Duplicate Request ID).";
                    return false;
                }

                // Lớp 2: Kiểm tra tính hợp lệ của Session Token và Profile Code
                if (!string.IsNullOrEmpty(incomingToken) && !string.Equals(incomingToken, _activeSessionToken, StringComparison.OrdinalIgnoreCase))
                {
                    statusCode = "REJECTED_TOKEN_MISMATCH";
                    rejectReason = "Mã Session ID không khớp với phiên đang hiển thị trên màn hình Kiosk.";
                    return false;
                }

                if (!string.IsNullOrEmpty(incomingProfileCode) && !string.Equals(incomingProfileCode, _currentProfileCode, StringComparison.OrdinalIgnoreCase))
                {
                    statusCode = "REJECTED_SCREEN_MISMATCH";
                    rejectReason = "Mã hồ sơ không khớp với hồ sơ đang mở tại quầy Kiosk.";
                    return false;
                }

                // Kiểm tra thời gian sống của phiên (Timeout 60s)
                if (now - _sessionCreatedAt > 60)
                {
                    statusCode = "REJECTED_TIMEOUT";
                    rejectReason = "Phiên in đã quá hạn (Timeout > 60s). Vui lòng thao tác lại tại trạm Kiosk.";
                    return false;
                }

                // Lớp 2 (Tiếp theo): Kiểm tra quy tắc DÙNG 1 LẦN DUY NHẤT (Single-Use Lock)
                if (_isPrinted)
                {
                    statusCode = "ALREADY_PRINTED";
                    rejectReason = "Hồ sơ trong phiên này đã được in rồi. Không thể in lại.";
                    return false;
                }

                // HỢP LỆ TOÀN DIỆN: Khóa ngay lập tức để không cho in lần 2
                _isPrinted = true;
                if (!string.IsNullOrEmpty(reqId)) _consumedRequestIds.Add(reqId);
                rejectReason = "";
                statusCode = "SUCCESS";
                return true;
            }
        }
    }

    public class RawPrinter
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
        public class DOCINFOA
        {
            [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
            [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
            [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
        }

        [DllImport("winspool.drv", EntryPoint = "OpenPrinterA", SetLastError = true)]
        public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

        [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true)]
        public static extern bool ClosePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "StartDocPrinterA", SetLastError = true)]
        public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

        [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
        public static extern bool EndDocPrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
        public static extern bool StartPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
        public static extern bool EndPagePrinter(IntPtr hPrinter);

        [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true)]
        public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

        public static string ResolveActualPrinterName(string preferredName)
        {
            try
            {
                var installedList = new List<string>();
                foreach (string p in System.Drawing.Printing.PrinterSettings.InstalledPrinters)
                {
                    installedList.Add(p);
                }

                Console.ForegroundColor = ConsoleColor.DarkCyan;
                Console.WriteLine("[Windows Printers] May in tim thay tren may Kiosk: " + string.Join(" | ", installedList.ToArray()));
                Console.ResetColor();

                // 1. Exact match
                foreach (string p in installedList)
                {
                    if (string.Equals(p, preferredName, StringComparison.OrdinalIgnoreCase))
                        return p;
                }

                // 2. Partial match
                foreach (string p in installedList)
                {
                    if (p.IndexOf(preferredName, StringComparison.OrdinalIgnoreCase) >= 0 ||
                        preferredName.IndexOf(p, StringComparison.OrdinalIgnoreCase) >= 0)
                        return p;
                }

                // 3. Thermal / POS match
                foreach (string p in installedList)
                {
                    string pl = p.ToLower();
                    if (pl.Contains("pos") || pl.Contains("80") || pl.Contains("thermal") || pl.Contains("receipt") || pl.Contains("printer"))
                        return p;
                }

                // 4. Default printer
                var settings = new System.Drawing.Printing.PrinterSettings();
                if (!string.IsNullOrEmpty(settings.PrinterName))
                {
                    return settings.PrinterName;
                }

                if (installedList.Count > 0) return installedList[0];
            }
            catch (Exception ex)
            {
                Console.WriteLine("[Printer Enum Warning] " + ex.Message);
            }

            return preferredName;
        }

        public static bool SendBytesToPrinter(string printerName, byte[] bytes)
        {
            string actualName = ResolveActualPrinterName(printerName);
            Console.WriteLine(string.Format("[RawPrinter] Chuan bi in {0} bytes toi may in: '{1}' (Cau hinh: '{2}')", bytes.Length, actualName, printerName));

            IntPtr hPrinter = IntPtr.Zero;
            DOCINFOA di = new DOCINFOA { pDocName = "AutoTicket_Ticket", pDataType = "RAW" };
            if (!OpenPrinter(actualName, out hPrinter, IntPtr.Zero))
            {
                int err = Marshal.GetLastWin32Error();
                Console.ForegroundColor = ConsoleColor.Red;
                Console.WriteLine(string.Format("[Printer Error] OpenPrinter '{0}' that bai (Win32 Error: {1})", actualName, err));
                Console.ResetColor();

                // Fallback to default printer
                try
                {
                    var defSettings = new System.Drawing.Printing.PrinterSettings();
                    string defPrinter = defSettings.PrinterName;
                    if (!string.IsNullOrEmpty(defPrinter) && !string.Equals(defPrinter, actualName, StringComparison.OrdinalIgnoreCase))
                    {
                        Console.WriteLine("[Printer Fallback] Thu in bang Default Printer: " + defPrinter);
                        if (OpenPrinter(defPrinter, out hPrinter, IntPtr.Zero))
                        {
                            actualName = defPrinter;
                        }
                    }
                }
                catch { }

                if (hPrinter == IntPtr.Zero) return false;
            }

            try
            {
                if (!StartDocPrinter(hPrinter, 1, di))
                {
                    int err = Marshal.GetLastWin32Error();
                    Console.WriteLine("[Printer Error] StartDocPrinter fail: " + err);
                    ClosePrinter(hPrinter);
                    return false;
                }

                StartPagePrinter(hPrinter);
                IntPtr pUnmanaged = Marshal.AllocCoTaskMem(bytes.Length);
                Marshal.Copy(bytes, 0, pUnmanaged, bytes.Length);
                int written = 0;
                bool ok = WritePrinter(hPrinter, pUnmanaged, bytes.Length, out written);
                Marshal.FreeCoTaskMem(pUnmanaged);
                EndPagePrinter(hPrinter);
                EndDocPrinter(hPrinter);
                ClosePrinter(hPrinter);

                Console.WriteLine(string.Format("[RawPrinter] Da ghi {0}/{1} bytes xuong may in thanh cong!", written, bytes.Length));
                return ok && (written == bytes.Length);
            }
            catch (Exception ex)
            {
                Console.WriteLine("[RawPrinter Exception] " + ex.Message);
                if (hPrinter != IntPtr.Zero) ClosePrinter(hPrinter);
                return false;
            }
        }
    }

    internal class Program
    {
        private static KioskConfig _config = new KioskConfig();
        private static DossierInfo _activeDossier = null;
        private static ClientWebSocket _wsCloud = null;
        private static SslStream _sslCloud = null;
        private static readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private static readonly string[] _ringBuffer = new string[1024];
        private static int _ringIndex = 0;
        private static readonly object _ringLock = new object();
        private static readonly SemaphoreSlim _sendLock = new SemaphoreSlim(1, 1);
        private static DateTime _startTime = DateTime.UtcNow;
        private static readonly HashSet<string> _printedDossiers = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private static readonly object _historyLock = new object();
        private static string _historyFile = "";
        private static readonly PrintSecurityGuard _securityGuard = new PrintSecurityGuard();
        private static int _noDossierCount = 0;
        private static DateTime _lastExtensionSyncTime = DateTime.MinValue;

        private static void PurgeActiveSession(string reason)
        {
            try
            {
                _securityGuard.ClearSession();
                _lastScrapedCode = "";
                _lastCleanDossierCode = "";
                _lastCleanCitizenName = "";
                _lastSelectedDossierCode = "";
                _activeDossier = null;
                lock (_harvestLock)
                {
                    _harvestedTopDossierCode = "";
                    _harvestedCodes.Clear();
                }

                var emptySession = new Dictionary<string, object>
                {
                    { "status", "SESSION_CLOSED" },
                    { "dossier_code", "" },
                    { "session_token", "" },
                    { "message", "Phiên giao dịch đã kết thúc" },
                    { "timestamp", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }
                };
                string emptyJson = _json.Serialize(emptySession);

                Task.Run(async () =>
                {
                    await SendMqttPublishAsync("kiosk/" + _config.kiosk_id + "/session/current", emptyJson, true);
                    await SendMqttPublishAsync("vneid/" + _config.kiosk_id + "/session/current", emptyJson, true);
                });

                Console.ForegroundColor = ConsoleColor.Yellow;
                Console.WriteLine("[Lớp 3: Auto-Purge on Exit] Đã hủy phiên & xóa sạch trên Cloud: " + reason);
                Console.ResetColor();
            }
            catch { }
        }

        public static bool IsWorkingHours()
        {
            DateTime now = DateTime.Now;
            string st = (_config != null && !string.IsNullOrEmpty(_config.schedule_type)) 
                ? _config.schedule_type.ToUpperInvariant() 
                : "WEEKDAY";

            if (st == "WEEKEND" || st == "T7_CN" || st == "T7-CN" || st == "SAT_SUN")
            {
                // Lịch làm việc cuối tuần: Thứ 7 đến Chủ nhật, từ 7h sáng đến 20h tối
                if (now.DayOfWeek != DayOfWeek.Saturday && now.DayOfWeek != DayOfWeek.Sunday)
                    return false;
                TimeSpan t = now.TimeOfDay;
                TimeSpan start = new TimeSpan(7, 0, 0);
                TimeSpan end = new TimeSpan(20, 0, 0);
                return (t >= start && t < end);
            }
            else
            {
                // Lịch làm việc hành chính: Thứ 2 đến Thứ 6, sáng 7-11h, chiều 13-17h
                if (now.DayOfWeek == DayOfWeek.Saturday || now.DayOfWeek == DayOfWeek.Sunday)
                    return false;
                TimeSpan t = now.TimeOfDay;
                TimeSpan mStart = new TimeSpan(7, 0, 0);
                TimeSpan mEnd = new TimeSpan(11, 0, 0);
                TimeSpan aStart = new TimeSpan(13, 0, 0);
                TimeSpan aEnd = new TimeSpan(17, 0, 0);
                return (t >= mStart && t < mEnd) || (t >= aStart && t < aEnd);
            }
        }

        private static void Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            Console.Title = "AutoTicket V2 - Tân Hưng Phát";

            // 1. Check command line for auto-start registration (Windows Boot)
            if (args != null && args.Length > 0)
            {
                string arg0 = args[0].ToLowerInvariant();
                if (arg0 == "--install-autostart" || arg0 == "-i" || arg0 == "/install")
                {
                    try
                    {
                        string exePath = System.Reflection.Assembly.GetExecutingAssembly().Location;
                        // 1. Registry Run
                        try
                        {
                            using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                            {
                                if (key != null) key.SetValue("AutoTicketAgent", "\"" + exePath + "\" --silent");
                            }
                        }
                        catch { }

                        // 2. Startup Folder VBS
                        try
                        {
                            string startupDir = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
                            if (Directory.Exists(startupDir))
                            {
                                string vbsPath = Path.Combine(startupDir, "AutoTicketAgent.vbs");
                                string vbsContent = "Set WshShell = CreateObject(\"WScript.Shell\")\r\nWshShell.Run Chr(34) & \"" + exePath.Replace("\\", "\\\\") + "\" & Chr(34) & \" --silent\", 0, False\r\n";
                                File.WriteAllText(vbsPath, vbsContent, Encoding.ASCII);
                            }
                        }
                        catch { }

                        Console.ForegroundColor = ConsoleColor.Green;
                        Console.WriteLine("\n[AutoStart] Đã đăng ký AutoTicketAgent tự khởi động cùng Windows (chạy ngầm) thành công!");
                        Console.WriteLine("  Đường dẫn thực thi: " + exePath);
                        Console.WriteLine("  Chế độ: --silent (Không hiện cửa sổ đen)");
                        Console.ResetColor();
                    }
                    catch (Exception ex)
                    {
                        Console.ForegroundColor = ConsoleColor.Red;
                        Console.WriteLine("\n[AutoStart Error] " + ex.Message);
                        Console.ResetColor();
                    }
                    return;
                }
                else if (arg0 == "--uninstall-autostart" || arg0 == "-u" || arg0 == "/uninstall")
                {
                    try
                    {
                        try
                        {
                            using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
                            {
                                if (key != null && key.GetValue("AutoTicketAgent") != null) key.DeleteValue("AutoTicketAgent");
                            }
                        }
                        catch { }

                        try
                        {
                            string startupDir = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
                            string vbsPath = Path.Combine(startupDir, "AutoTicketAgent.vbs");
                            if (File.Exists(vbsPath)) File.Delete(vbsPath);
                        }
                        catch { }

                        Console.ForegroundColor = ConsoleColor.Yellow;
                        Console.WriteLine("\n[AutoStart] Đã gỡ bỏ đăng ký tự khởi động cùng Windows.");
                        Console.ResetColor();
                    }
                    catch (Exception ex)
                    {
                        Console.WriteLine("\n[AutoStart Error] " + ex.Message);
                    }
                    return;
                }
            }

            // CRITICAL: Force Windows .NET to use TLS 1.2 / TLS 1.3 (Required for EMQX Cloud)
            try
            {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 /* Tls12 */ 
                    | (SecurityProtocolType)768  /* Tls11 */ 
                    | (SecurityProtocolType)12288 /* Tls13 */ 
                    | SecurityProtocolType.Tls;
                ServicePointManager.ServerCertificateValidationCallback = (sender, cert, chain, sslPolicyErrors) => true;
            }
            catch { }

            LoadConfig();

            // 2. Check if developer requested explicit debug/show mode or weekend schedule via CLI
            bool keepOpen = false;
            if (args != null)
            {
                foreach (var a in args)
                {
                    string low = a.ToLowerInvariant();
                    if (low == "--show" || low == "-v" || low == "/show" || low == "--debug")
                    {
                        keepOpen = true;
                    }
                    if (low == "--weekend" || low == "--t7-cn" || low == "-w" || low == "/weekend" || low == "/t7-cn")
                    {
                        _config.schedule_type = "T7_CN";
                    }
                }
            }

            // 3. Clean professional console display: Working hours schedule & system readiness only
            try
            {
                Console.Clear();
            }
            catch { }

            bool isWork = IsWorkingHours();
            string sched = (_config != null && !string.IsNullOrEmpty(_config.schedule_type)) 
                ? _config.schedule_type.ToUpperInvariant() 
                : "WEEKDAY";

            Console.ForegroundColor = ConsoleColor.Cyan;
            Console.WriteLine("==================================================================");
            Console.WriteLine("                  AUTOTICKET V2 - TÂN HƯNG PHÁT                   ");
            Console.WriteLine("==================================================================");
            Console.ForegroundColor = ConsoleColor.White;

            if (sched == "WEEKEND" || sched == "T7_CN" || sched == "T7-CN" || sched == "SAT_SUN")
            {
                Console.WriteLine("  LỊCH LÀM VIỆC CUỐI TUẦN (THỨ 7 - CHỦ NHẬT):");
                Console.WriteLine("  - Thứ Bảy và Chủ Nhật hàng tuần");
                Console.WriteLine("  - Thời gian phục vụ: 07:00 - 20:00 (Liên tục)\n");
            }
            else
            {
                Console.WriteLine("  LỊCH LÀM VIỆC HÀNH CHÍNH:");
                Console.WriteLine("  - Thứ Hai đến Thứ Sáu hàng tuần");
                Console.WriteLine("  - Buổi Sáng : 07:00 - 11:00");
                Console.WriteLine("  - Buổi Chiều: 13:00 - 17:00\n");
            }

            if (isWork)
            {
                Console.ForegroundColor = ConsoleColor.Green;
                Console.WriteLine("  TRẠNG THÁI: [●] Hệ thống đã sẵn sàng phục vụ");
            }
            else
            {
                Console.ForegroundColor = ConsoleColor.Yellow;
                Console.WriteLine("  TRẠNG THÁI: [○] Hệ thống đang nghỉ ngơi");
            }

            Console.ForegroundColor = ConsoleColor.DarkGray;
            Console.WriteLine("==================================================================");
            if (!keepOpen)
            {
                Console.WriteLine("  (Cửa sổ sẽ tự động đóng sau 3 giây và chuyển sang chạy ngầm...)");
            }
            Console.ResetColor();

            InitPrintedHistory();

            // Sẵn sàng ở chế độ Standby: Không nạp dữ liệu giả lập, chờ công dân chọn hồ sơ thực tế
            _activeDossier = null;
            _securityGuard.ClearSession();

            // Check command line for instant test print
            if (args != null && args.Length > 0 && (args[0] == "--test-print" || args[0] == "-t"))
            {
                DossierInfo sample = new DossierInfo
                {
                    dossier_code = "G01.917.306-261105-890048",
                    citizen_name = "NGUYỄN MINH NGỌC",
                    cccd = "092070002239",
                    phone = "0912612707",
                    agency = _config.agency,
                    procedure = "Cấp đổi thẻ căn cước công dân",
                    timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    is_detail_screen = true,
                    ready_to_print = true
                };
                byte[] testEsc = BuildEscPosTicket(sample);
                RawPrinter.SendBytesToPrinter(_config.printer_name, testEsc);
            }

            // 1. Start Local HTTP Server for Extension Ingestion
            StartLocalHttpServer();

            // 2. Start Cloud IoT MQTT Connection (Dual Engine: WSS 8084 & TCP TLS 8883)
            Task.Run((Action)ConnectMqttLoop);

            // 3. Start Native Window Scraper for BrowserWindow
            Task.Run((Action)StartNativeWindowScraperLoop);

            // 4. Start Heartbeat & Telemetry Loop (Keepalive & Retained State)
            Task.Run((Action)StartHeartbeatLoop);

            // 5. Start Keyboard listener for instant manual test prints
            Task.Run((Action)ListenToConsoleKeys);

            // Tự động đóng cửa sổ sau 3 giây và chuyển sang chạy ngầm
            if (!keepOpen)
            {
                Thread.Sleep(3000);
                try
                {
                    IntPtr hWnd = GetConsoleWindow();
                    if (hWnd != IntPtr.Zero)
                    {
                        ShowWindow(hWnd, SW_HIDE);
                    }
                }
                catch { }
            }

            Thread.Sleep(Timeout.Infinite);
        }

        private static void LoadConfig()
        {
            try
            {
                string baseDir = AppDomain.CurrentDomain.BaseDirectory;
                string path1 = Path.Combine(baseDir, "config.json");
                string path2 = Path.Combine(baseDir, "appsettings.json");
                string jsonStr = "";

                if (File.Exists(path1)) jsonStr = File.ReadAllText(path1);
                else if (File.Exists(path2)) jsonStr = File.ReadAllText(path2);

                if (!string.IsNullOrEmpty(jsonStr))
                {
                    var dict = _json.Deserialize<Dictionary<string, object>>(jsonStr);
                    if (dict != null)
                    {
                        if (dict.ContainsKey("kiosk_id")) _config.kiosk_id = dict["kiosk_id"].ToString();
                        if (dict.ContainsKey("agency")) _config.agency = dict["agency"].ToString();
                        if (dict.ContainsKey("station_name")) _config.station_name = dict["station_name"].ToString();
                        if (dict.ContainsKey("printer_name")) _config.printer_name = dict["printer_name"].ToString();
                        if (dict.ContainsKey("secret_key")) _config.secret_key = dict["secret_key"].ToString();
                        if (dict.ContainsKey("silent_mode")) _config.silent_mode = Convert.ToBoolean(dict["silent_mode"]);
                        if (dict.ContainsKey("schedule_type")) _config.schedule_type = dict["schedule_type"].ToString();
                        if (dict.ContainsKey("emqx"))
                        {
                            var emqx = dict["emqx"] as Dictionary<string, object>;
                            if (emqx != null)
                            {
                                if (emqx.ContainsKey("host")) _config.emqx_host = emqx["host"].ToString();
                                if (emqx.ContainsKey("user")) _config.emqx_user = emqx["user"].ToString();
                                if (emqx.ContainsKey("pass")) _config.emqx_pass = emqx["pass"].ToString();
                                if (emqx.ContainsKey("port"))
                                {
                                    int p = Convert.ToInt32(emqx["port"]);
                                    _config.emqx_port = (p == 8883) ? 8084 : p;
                                }
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("[Config] Using default settings: " + ex.Message);
            }
        }

        private static void StartLocalHttpServer()
        {
            bool httpListenerOk = false;
            try
            {
                var listener = new HttpListener();
                listener.Prefixes.Add("http://127.0.0.1:" + _config.local_port + "/");
                listener.Start();
                Console.WriteLine("[Local Ingestion] Listening on http://127.0.0.1:" + _config.local_port + "/ (HttpListener)");
                httpListenerOk = true;

                Task.Run(async () =>
                {
                    while (true)
                    {
                        try
                        {
                            var ctx = await listener.GetContextAsync();
                            ProcessHttpRequest(ctx);
                        }
                        catch (Exception e)
                        {
                            // ignore
                        }
                    }
                });
            }
            catch (Exception ex)
            {
                // HttpListener failed (non-admin or urlacl), use TcpListener
            }

            if (!httpListenerOk)
            {
                StartTcpHttpFallback();
            }
        }

        private static void StartTcpHttpFallback()
        {
            try
            {
                var tcp = new System.Net.Sockets.TcpListener(IPAddress.Loopback, _config.local_port);
                tcp.Start();
                Console.WriteLine("[Local Ingestion] Listening on http://127.0.0.1:" + _config.local_port + "/ (TcpListener Native)");

                Task.Run(async () =>
                {
                    while (true)
                    {
                        try
                        {
                            var client = await tcp.AcceptTcpClientAsync();
                            Task.Run(() => HandleTcpClient(client));
                        }
                        catch { }
                    }
                });
            }
            catch (Exception ex)
            {
                Console.WriteLine("[Local Ingestion Error] " + ex.Message);
            }
        }

        private static void HandleTcpClient(System.Net.Sockets.TcpClient client)
        {
            using (client)
            using (var stream = client.GetStream())
            {
                try
                {
                    var reader = new StreamReader(stream, Encoding.UTF8);
                    string line = reader.ReadLine();
                    if (string.IsNullOrEmpty(line)) return;

                    string[] parts = line.Split(' ');
                    string method = parts.Length > 0 ? parts[0] : "GET";
                    string path = parts.Length > 1 ? parts[1] : "/";

                    int contentLength = 0;
                    while (!string.IsNullOrEmpty(line = reader.ReadLine()))
                    {
                        if (line.ToLower().StartsWith("content-length:"))
                        {
                            int.TryParse(line.Substring(15).Trim(), out contentLength);
                        }
                    }

                    string body = "";
                    if (contentLength > 0)
                    {
                        char[] buf = new char[contentLength];
                        int read = reader.ReadBlock(buf, 0, contentLength);
                        body = new string(buf, 0, read);
                    }

                    if (method == "OPTIONS")
                    {
                        byte[] opt = Encoding.UTF8.GetBytes("HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\n\r\n");
                        stream.Write(opt, 0, opt.Length);
                        return;
                    }

                    if (method == "POST")
                    {
                        if (!string.IsNullOrEmpty(body))
                        {
                            try
                            {
                                if (path.Contains("/print"))
                                {
                                    string res = HandlePrintRequest(body);
                                    byte[] printBytes = Encoding.UTF8.GetBytes(res);
                                    string printHeader = string.Format("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {0}\r\n\r\n", printBytes.Length);
                                    byte[] pHeaderBytes = Encoding.UTF8.GetBytes(printHeader);
                                    stream.Write(pHeaderBytes, 0, pHeaderBytes.Length);
                                    stream.Write(printBytes, 0, printBytes.Length);
                                    return;
                                }
                                else if (path.Contains("/clear") || body.Contains("CLEAR_SESSION") || body.Contains("SESSION_CLOSED"))
                                {
                                    PurgeActiveSession("Yêu cầu hủy phiên từ Extension");
                                }
                                else
                                {
                                    var d = _json.Deserialize<DossierInfo>(body);
                                    HandleExtensionDossierPayload(d);
                                }
                            }
                            catch { }
                        }

                        byte[] respJson = Encoding.UTF8.GetBytes("{\"status\":\"OK\",\"kiosk_id\":\"" + _config.kiosk_id + "\"}");
                        string respHeader = string.Format("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {0}\r\n\r\n", respJson.Length);
                        byte[] headerBytes = Encoding.UTF8.GetBytes(respHeader);
                        stream.Write(headerBytes, 0, headerBytes.Length);
                        stream.Write(respJson, 0, respJson.Length);
                        return;
                    }

                    // GET
                    byte[] healthJson = Encoding.UTF8.GetBytes("{\"status\":\"ONLINE\",\"kiosk_id\":\"" + _config.kiosk_id + "\"}");
                    string getHeader = string.Format("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: {0}\r\n\r\n", healthJson.Length);
                    byte[] getHeaderBytes = Encoding.UTF8.GetBytes(getHeader);
                    stream.Write(getHeaderBytes, 0, getHeaderBytes.Length);
                    stream.Write(healthJson, 0, healthJson.Length);
                }
                catch { }
            }
        }

        private static void HandleExtensionDossierPayload(DossierInfo d)
        {
            if (d == null) return;
            _lastExtensionSyncTime = DateTime.UtcNow;

            if (!string.IsNullOrEmpty(d.dossier_code) && d.dossier_code.StartsWith("G01."))
            {
                var mCodeSel = _regexDossier.Match(d.dossier_code);
                if (mCodeSel.Success)
                {
                    _lastSelectedDossierCode = mCodeSel.Value.ToUpper();
                    _lastCleanDossierCode = mCodeSel.Value.ToUpper();
                    Console.ForegroundColor = ConsoleColor.Cyan;
                    Console.WriteLine("[Local Ingestion] Đã ghi nhận mã hồ sơ được chọn: " + _lastSelectedDossierCode);
                    Console.ResetColor();
                }
            }

            string rawName = d.citizen_name ?? "";
            string cleanName = SanitizeAndValidateCitizenName(rawName);
            bool isPlaceholderPrompt = !string.IsNullOrEmpty(rawName) &&
                                       rawName.IndexOf("Vui lòng chọn", StringComparison.OrdinalIgnoreCase) >= 0;

            bool isRealDetail = d.is_detail_screen && d.ready_to_print && d.status == "ACTIVE" &&
                                !string.IsNullOrEmpty(d.dossier_code) && !isPlaceholderPrompt;

            if (isRealDetail)
            {
                var mCode = _regexDossier.Match(d.dossier_code);
                if (mCode.Success) d.dossier_code = mCode.Value.ToUpper();
                else if (d.dossier_code.Contains("_")) d.dossier_code = d.dossier_code.Split('_')[0];

                if (!string.IsNullOrEmpty(cleanName))
                {
                    d.citizen_name = cleanName;
                    _lastCleanCitizenName = cleanName;
                }
                else if (_activeDossier != null && _activeDossier.dossier_code == d.dossier_code &&
                         !string.IsNullOrEmpty(SanitizeAndValidateCitizenName(_activeDossier.citizen_name)))
                {
                    d.citizen_name = SanitizeAndValidateCitizenName(_activeDossier.citizen_name);
                }
                else if (!string.IsNullOrEmpty(_lastCleanCitizenName) && _lastCleanDossierCode == d.dossier_code &&
                         !string.IsNullOrEmpty(SanitizeAndValidateCitizenName(_lastCleanCitizenName)))
                {
                    d.citizen_name = SanitizeAndValidateCitizenName(_lastCleanCitizenName);
                }
                else
                {
                    d.citizen_name = "NGƯỜI NỘP HỒ SƠ";
                }

                _lastCleanDossierCode = d.dossier_code;
                d.status = "ACTIVE";
                d.is_detail_screen = true;
                d.ready_to_print = true;
                _activeDossier = d;
                _securityGuard.UpdateActiveSession(d.dossier_code, d.session_token);
                Console.ForegroundColor = ConsoleColor.Green;
                Console.WriteLine(string.Format("[Local Extension IN] Hồ sơ chi tiết (Hình 2) ĐÃ SẴN SÀNG IN: {0} ({1})", d.dossier_code, d.citizen_name));
                Console.ResetColor();
                BroadcastDossierToCloud(d);
            }
            else
            {
                _securityGuard.ClearSession();
                _activeDossier = null;
                _lastCleanCitizenName = "";
                Console.ForegroundColor = ConsoleColor.Yellow;
                Console.WriteLine("[Local Extension IN] Kiosk đang ở danh sách hồ sơ (Hình 1) - Chế độ chờ Standby");
                Console.ResetColor();
                BroadcastStandbyToCloud();
            }
        }

        private static void ProcessHttpRequest(HttpListenerContext ctx)
        {
            try
            {
                ctx.Response.AddHeader("Access-Control-Allow-Origin", "*");
                ctx.Response.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
                ctx.Response.AddHeader("Access-Control-Allow-Headers", "Content-Type");

                if (ctx.Request.HttpMethod == "OPTIONS")
                {
                    ctx.Response.StatusCode = 204;
                    ctx.Response.Close();
                    return;
                }

                if (ctx.Request.HttpMethod == "POST")
                {
                    using (var reader = new StreamReader(ctx.Request.InputStream, ctx.Request.ContentEncoding))
                    {
                        string body = reader.ReadToEnd();
                        string path = ctx.Request.Url.AbsolutePath.ToLower();

                        if (path.Contains("/print"))
                        {
                            string res = HandlePrintRequest(body);
                            byte[] printResp = Encoding.UTF8.GetBytes(res);
                            ctx.Response.ContentType = "application/json";
                            ctx.Response.OutputStream.Write(printResp, 0, printResp.Length);
                            ctx.Response.Close();
                            return;
                        }
                        else if (path.Contains("/clear") || body.Contains("CLEAR_SESSION") || body.Contains("SESSION_CLOSED"))
                        {
                            PurgeActiveSession("Yêu cầu hủy phiên từ Extension");
                        }
                        else
                        {
                            var d = _json.Deserialize<DossierInfo>(body);
                            HandleExtensionDossierPayload(d);
                        }
                    }

                    byte[] resp = Encoding.UTF8.GetBytes("{\"status\":\"OK\",\"kiosk_id\":\"" + _config.kiosk_id + "\"}");
                    ctx.Response.ContentType = "application/json";
                    ctx.Response.OutputStream.Write(resp, 0, resp.Length);
                    ctx.Response.Close();
                    return;
                }

                // GET Health Check
                byte[] health = Encoding.UTF8.GetBytes("{\"status\":\"ONLINE\",\"kiosk_id\":\"" + _config.kiosk_id + "\",\"agency\":\"" + _config.agency + "\"}");
                ctx.Response.ContentType = "application/json";
                ctx.Response.OutputStream.Write(health, 0, health.Length);
                ctx.Response.Close();
            }
            catch (Exception ex)
            {
                try { ctx.Response.StatusCode = 500; ctx.Response.Close(); } catch { }
            }
        }

        // ========================================================
        // NATIVE WINDOW SCRAPER (UI AUTOMATION FOR BROWSERWINDOW)
        // ========================================================
        [DllImport("kernel32.dll")]
        private static extern IntPtr GetConsoleWindow();

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        private const int SW_HIDE = 0;
        private const int SW_SHOW = 5;

        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        private static readonly Regex _regexDossier = new Regex(@"\b(G01\.[0-9]{3}\.[0-9]{3}-[0-9]{6}-[0-9]{6}|G01[\.\w\d\/-]+|[0-9]{3}\.[0-9]{2}\.[0-9]{2}\.[A-Z0-9\.-]+|[A-Z]{1,3}\.[0-9]{6}\.[0-9]{4})\b", RegexOptions.IgnoreCase);
        private static readonly Regex _regexCccd = new Regex(@"\b0[0-9]{11}\b");
        private static readonly Regex _regexPhone = new Regex(@"\b0[35789][0-9]{8}\b");
        private static string _lastScrapedCode = "";
        private static string _lastCleanDossierCode = "";
        private static string _lastCleanCitizenName = "";
        private static string _lastSelectedDossierCode = "";
        private static string _harvestedTopDossierCode = "";
        private static readonly List<string> _harvestedCodes = new List<string>();
        private static readonly object _harvestLock = new object();

        private static readonly string[] _forbiddenNamePhrases = new[]
        {
            "họ, chữ đệm", "chữ đệm", "họ và tên", "họ tên",
            "vui lòng", "chọn hồ sơ", "người nộp", "người kê khai",
            "chủ hộ", "đại diện", "người cần cấp", "cần cấp đổi",
            "thông tin", "nhập họ", "nhập tên", "ngày, tháng",
            "ngày sinh", "năm sinh", "giới tính", "định danh",
            "căn cước", "điện thoại", "thư điện tử", "email",
            "cơ quan", "thực hiện", "tiếp nhận", "địa chỉ",
            "nơi thường trú", "nơi tạm trú", "lý do cấp", "loại hồ sơ",
            "dịch vụ công", "bộ công an", "cơ quan công an", "công an tp",
            "công an tỉnh", "công an thành phố", "công an quận", "công an huyện",
            "công an phường", "công an xã", "công an thị", "thủ tục",
            "tiếng việt", "hướng dẫn", "trang chủ", "đăng xuất",
            "đăng nhập", "tài khoản", "quản lý hồ sơ", "tra cứu",
            "nộp hồ sơ", "phản ánh", "đánh giá",
            "hỏi đáp", "hỗ trợ", "kết quả", "tiếp theo",
            "quay lại", "thêm tài liệu", "giọng nói", "chưa phát hiện",
            "đồng bộ", "autoticket", "kiosk", "cấp đổi thẻ", "thông báo"
        };

        private static readonly Regex _otherPersonContextRegex = new Regex(
            @"(?:chủ hộ|tên cha|họ tên cha|họ, chữ đệm và tên cha|tên mẹ|họ tên mẹ|họ, chữ đệm và tên mẹ|tên vợ|tên chồng|người cần cấp đổi)",
            RegexOptions.IgnoreCase);

        private static string SanitizeAndValidateCitizenName(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "";

            string s = raw.Normalize(NormalizationForm.FormC)
                .Replace('\u00A0', ' ')
                .Replace('\u200B', ' ')
                .Replace('\u200C', ' ')
                .Replace('\u200D', ' ')
                .Replace('\uFEFF', ' ')
                .Replace("👤", " ")
                .Replace("⌵", " ")
                .Replace("▼", " ")
                .Replace("▾", " ")
                .Replace("▴", " ")
                .Replace("▲", " ")
                .Trim();

            s = Regex.Replace(s, @"^\s*(?:Công\s*dân|Xin\s*chào|Chào)\b\s*[:\-]?\s*", "", RegexOptions.IgnoreCase);
            s = Regex.Replace(s, @"\s+", " ").Trim();

            if (s.Length < 4 || s.Length > 80) return "";

            for (int idx = 0; idx < s.Length; idx++)
            {
                char c = s[idx];
                if (c == ' ' || c == '\'' || c == '-') continue;
                if (char.IsLetter(c)) continue;
                var uc = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c);
                if (uc == System.Globalization.UnicodeCategory.NonSpacingMark) continue;
                return "";
            }

            string[] words = s.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            int letterWords = 0;
            for (int idx = 0; idx < words.Length; idx++)
            {
                bool hasLetter = false;
                for (int j = 0; j < words[idx].Length; j++)
                {
                    if (char.IsLetter(words[idx][j]))
                    {
                        hasLetter = true;
                        break;
                    }
                }
                if (hasLetter) letterWords++;
            }
            if (letterWords < 2 || letterWords > 8) return "";

            var viCulture = System.Globalization.CultureInfo.GetCultureInfo("vi-VN");
            string upper = s.ToUpper(viCulture);
            string low = upper.ToLower(viCulture);

            for (int idx = 0; idx < _forbiddenNamePhrases.Length; idx++)
            {
                if (low.Contains(_forbiddenNamePhrases[idx])) return "";
            }

            return upper;
        }

        private static string ReadAutomationElementValue(AutomationElement el)
        {
            if (el == null) return "";
            string val = "";
            try
            {
                object patternObj;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out patternObj))
                {
                    var vp = patternObj as ValuePattern;
                    if (vp != null) val = vp.Current.Value ?? "";
                }
            }
            catch { }

            if (string.IsNullOrEmpty(val))
            {
                try
                {
                    object tpObj;
                    if (el.TryGetCurrentPattern(TextPattern.Pattern, out tpObj))
                    {
                        var tp = tpObj as TextPattern;
                        if (tp != null)
                        {
                            string tv = tp.DocumentRange.GetText(256);
                            if (!string.IsNullOrEmpty(tv)) val = tv.Trim();
                        }
                    }
                }
                catch { }
            }

            if (string.IsNullOrEmpty(val))
            {
                try
                {
                    var legPattern = AutomationPattern.LookupById(10018);
                    object legObj;
                    if (legPattern != null && el.TryGetCurrentPattern(legPattern, out legObj))
                    {
                        var propVal = legObj.GetType().GetProperty("Current");
                        if (propVal != null)
                        {
                            var cur = propVal.GetValue(legObj, null);
                            if (cur != null)
                            {
                                var vProp = cur.GetType().GetProperty("Value");
                                if (vProp != null)
                                {
                                    string lv = vProp.GetValue(cur, null) as string;
                                    if (!string.IsNullOrEmpty(lv)) val = lv;
                                }
                            }
                        }
                    }
                }
                catch { }
            }

            return (val ?? "").Trim();
        }

        private static void OnFocusChanged(object sender, AutomationFocusChangedEventArgs e)
        {
            try
            {
                var el = sender as AutomationElement;
                if (el == null) return;
                var cur = el;
                int depth = 0;
                while (cur != null && depth < 6)
                {
                    string name = "";
                    try { name = cur.Current.Name ?? ""; } catch { }
                    var m = _regexDossier.Match(name);
                    if (m.Success && m.Value.StartsWith("G01."))
                    {
                        string code = m.Value.ToUpper();
                        _lastSelectedDossierCode = code;
                        _lastCleanDossierCode = code;
                        Console.ForegroundColor = ConsoleColor.Cyan;
                        Console.WriteLine("[UIA Focus Tracker] Công dân đã bấm chọn hồ sơ: " + code);
                        Console.ResetColor();
                        break;
                    }
                    cur = TreeWalker.RawViewWalker.GetParent(cur);
                    depth++;
                }
            }
            catch { }
        }

        private static void StartNativeWindowScraperLoop()
        {
            try
            {
                Automation.AddAutomationFocusChangedEventHandler(OnFocusChanged);
            }
            catch { }

            while (true)
            {
                try
                {
                    if (IsWorkingHours())
                    {
                        ScanWindowsForDossier();
                    }
                }
                catch { }
                Thread.Sleep(1000);
            }
        }

        private static void ScanWindowsForDossier()
        {
            // Chỉ tạm nhường 2s nếu Extension vừa mới đẩy hồ sơ chi tiết lên
            if (_activeDossier != null && _activeDossier.is_detail_screen && _activeDossier.ready_to_print &&
                (DateTime.UtcNow - _lastExtensionSyncTime).TotalSeconds < 2)
            {
                return;
            }

            var targetHandles = new List<IntPtr>();

            EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
            {
                var title = new StringBuilder(256);
                GetWindowText(hWnd, title, 256);
                string t = title.ToString();

                var cls = new StringBuilder(256);
                GetClassName(hWnd, cls, 256);
                string c = cls.ToString();

                bool match = false;

                // 1. Kiểm tra Process: Ưu tiên nhận diện Microsoft Edge (msedge) trên trạm Kiosk
                uint pid = 0;
                GetWindowThreadProcessId(hWnd, out pid);
                if (pid > 0)
                {
                    try
                    {
                        var proc = Process.GetProcessById((int)pid);
                        string procName = proc.ProcessName.ToLower();
                        if (procName == "msedge" || procName == "chrome")
                        {
                            match = true;
                        }
                    }
                    catch { }
                }

                // 2. Kiểm tra Tiêu đề cửa sổ (Window Title)
                if (!string.IsNullOrEmpty(t))
                {
                    if (t.IndexOf("BrowserWindow", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Hồ sơ", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Dịch vụ công", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("dancuquocgia", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Đăng ký tạm trú", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Căn cước", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Cấp đổi", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Bộ Công An", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Kiosk", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Edge", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Microsoft", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Chrome", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        match = true;
                    }
                }
                if (!string.IsNullOrEmpty(c))
                {
                    if (c.IndexOf("Chrome_WidgetWin", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        match = true;
                    }
                }

                // Dò quét mọi cửa sổ ứng dụng có kích thước lớn đang hiển thị (Kiosk app / Browser)
                RECT r;
                if (GetWindowRect(hWnd, out r))
                {
                    int w = r.Right - r.Left;
                    int h = r.Bottom - r.Top;
                    if (IsWindowVisible(hWnd) && w >= 450 && h >= 350)
                    {
                        if (c != "Shell_TrayWnd" && c != "Progman" && c != "WorkerW" && t != "Program Manager")
                        {
                            match = true;
                        }
                    }
                }

                if (match)
                {
                    targetHandles.Add(hWnd);
                }
                return true;
            }, IntPtr.Zero);

            bool foundAnyDossier = false;

            foreach (var hWnd in targetHandles)
            {
                try
                {
                    var el = AutomationElement.FromHandle(hWnd);
                    if (el == null) continue;

                    var descendants = el.FindAll(TreeScope.Descendants, Condition.TrueCondition);
                    if (descendants == null || descendants.Count == 0) continue;

                    string foundCode = null;
                    string foundName = null;
                    string foundCccd = null;
                    string foundPhone = null;
                    string foundAgency = null;
                    string foundProcedure = null;

                    for (int i = 0; i < descendants.Count; i++)
                    {
                        var item = descendants[i];
                        string name = "";
                        string val = "";

                        try { name = item.Current.Name ?? ""; } catch { }

                        val = ReadAutomationElementValue(item);

                        string lowName = name.ToLower();
                        string lowVal = val.ToLower();
                        string checkVal = !string.IsNullOrEmpty(val) ? val.Trim() : name.Trim();

                        var mCode = _regexDossier.Match(name);
                        if (!mCode.Success) mCode = _regexDossier.Match(val);
                        if (mCode.Success)
                        {
                            string codeCand = mCode.Value.ToUpper();
                            if (codeCand.StartsWith("G01."))
                            {
                                if (foundCode == null) foundCode = codeCand;
                                lock (_harvestLock)
                                {
                                    if (string.IsNullOrEmpty(_harvestedTopDossierCode))
                                    {
                                        _harvestedTopDossierCode = codeCand;
                                    }
                                    if (!_harvestedCodes.Contains(codeCand))
                                    {
                                        _harvestedCodes.Add(codeCand);
                                    }
                                }
                            }
                        }

                        if (foundCccd == null)
                        {
                            if (_regexCccd.IsMatch(val) && !lowName.Contains("chủ hộ") && !lowName.Contains("cha") && !lowName.Contains("mẹ"))
                            {
                                foundCccd = _regexCccd.Match(val).Value;
                            }
                            else if (_regexCccd.IsMatch(name) && !lowName.Contains("chủ hộ") && !lowName.Contains("cha") && !lowName.Contains("mẹ"))
                            {
                                foundCccd = _regexCccd.Match(name).Value;
                            }
                            else if (lowName.Contains("định danh") || lowName.Contains("cccd"))
                            {
                                // Quét các phần tử liền kề tiếp theo trong DOM nếu phần tử nhãn không chứa giá trị
                                for (int k = i + 1; k < Math.Min(i + 5, descendants.Count); k++)
                                {
                                    try
                                    {
                                        var nextEl = descendants[k];
                                        string nextVal = "";
                                        object nPatternObj;
                                        if (nextEl.TryGetCurrentPattern(ValuePattern.Pattern, out nPatternObj))
                                        {
                                            var nvp = nPatternObj as ValuePattern;
                                            if (nvp != null) nextVal = nvp.Current.Value ?? "";
                                        }
                                        if (string.IsNullOrEmpty(nextVal)) nextVal = nextEl.Current.Name ?? "";
                                        var mCccd = _regexCccd.Match(nextVal);
                                        if (mCccd.Success)
                                        {
                                            foundCccd = mCccd.Value;
                                            break;
                                        }
                                    }
                                    catch { }
                                }
                            }
                        }

                        if (foundPhone == null)
                        {
                            if (_regexPhone.IsMatch(val)) foundPhone = _regexPhone.Match(val).Value;
                            else if (_regexPhone.IsMatch(name)) foundPhone = _regexPhone.Match(name).Value;
                            else if (lowName.Contains("điện thoại") || lowName.Contains("sđt") || lowName.Contains("liên hệ"))
                            {
                                for (int k = i + 1; k < Math.Min(i + 5, descendants.Count); k++)
                                {
                                    try
                                    {
                                        var nextEl = descendants[k];
                                        string nextVal = "";
                                        object nPatternObj;
                                        if (nextEl.TryGetCurrentPattern(ValuePattern.Pattern, out nPatternObj))
                                        {
                                            var nvp = nPatternObj as ValuePattern;
                                            if (nvp != null) nextVal = nvp.Current.Value ?? "";
                                        }
                                        if (string.IsNullOrEmpty(nextVal)) nextVal = nextEl.Current.Name ?? "";
                                        var mPhone = _regexPhone.Match(nextVal);
                                        if (mPhone.Success)
                                        {
                                            foundPhone = mPhone.Value;
                                            break;
                                        }
                                    }
                                    catch { }
                                }
                            }
                        }

                        if (foundName == null)
                        {
                            if (checkVal.Contains("👤") || checkVal.EndsWith("⌵") || checkVal.EndsWith("▼") || checkVal.EndsWith("▾"))
                            {
                                string validHeaderName = SanitizeAndValidateCitizenName(checkVal);
                                if (!string.IsNullOrEmpty(validHeaderName))
                                {
                                    foundName = validHeaderName;
                                }
                            }
                            else if ((lowName.Contains("họ, chữ đệm") || lowName.Contains("chữ đệm") || lowName.Contains("họ và tên") || lowName.Contains("họ tên") || lowName.Contains("người nộp") || lowName.Contains("người kê khai")) && !lowName.Contains("thông tin"))
                            {
                                if (!_otherPersonContextRegex.IsMatch(lowName))
                                {
                                    string validSelf = SanitizeAndValidateCitizenName(val);
                                    if (!string.IsNullOrEmpty(validSelf))
                                    {
                                        foundName = validSelf;
                                    }
                                    else
                                    {
                                        // Kiểm tra các phần tử liền kề tiếp theo trong DOM nếu phần tử hiện tại là nhãn (tối đa +10 node cho UIA của Edge)
                                        for (int k = i + 1; k < Math.Min(i + 10, descendants.Count); k++)
                                        {
                                            try
                                            {
                                                var nextEl = descendants[k];
                                                string nextName = "";
                                                try { nextName = nextEl.Current.Name ?? ""; } catch { }
                                                string lowNextLabel = nextName.ToLower();
                                                if (lowNextLabel.Contains("ngày, tháng") || lowNextLabel.Contains("ngày sinh") ||
                                                    lowNextLabel.Contains("định danh") || lowNextLabel.Contains("cccd") ||
                                                    lowNextLabel.Contains("điện thoại"))
                                                {
                                                    break;
                                                }

                                                string nextVal = ReadAutomationElementValue(nextEl);
                                                if (string.IsNullOrEmpty(nextVal)) nextVal = nextName;

                                                string validNext = SanitizeAndValidateCitizenName(nextVal);
                                                if (!string.IsNullOrEmpty(validNext))
                                                {
                                                    foundName = validNext;
                                                    break;
                                                }
                                            }
                                            catch { }
                                        }
                                    }
                                }
                            }
                        }

                        if (foundProcedure == null)
                        {
                            if (lowName.Contains("cấp đổi thẻ căn cước") || lowVal.Contains("cấp đổi thẻ căn cước") || lowName.Contains("căn cước") || lowVal.Contains("căn cước"))
                            {
                                foundProcedure = "Cấp đổi thẻ căn cước công dân";
                            }
                            else if (lowName.Contains("tạm trú") || lowVal.Contains("tạm trú"))
                            {
                                foundProcedure = "Đăng ký tạm trú";
                            }
                            else if (lowName.Contains("thường trú") || lowVal.Contains("thường trú"))
                            {
                                foundProcedure = "Đăng ký thường trú";
                            }
                        }

                        if (foundAgency == null)
                        {
                            if (!string.IsNullOrEmpty(val) && (lowName.Contains("cơ quan thực hiện") || lowName.Contains("nơi tiếp nhận") || lowVal.Contains("công an phường") || lowVal.Contains("công an xã")))
                            {
                                foundAgency = val;
                            }
                        }
                    }

                    // UIA FALLBACK (CHỈ CHẠY KHI KHÔNG CÓ EXTENSION HOẶC ĐỂ XÁC NHẬN HIỆN DIỆN TRANG CHI TIẾT):
                    // BẮT BUỘC: Phải có CCCD trên màn hình chi tiết
                    if (!string.IsNullOrEmpty(foundCccd))
                    {
                        // Bảo đảm foundName luôn sạch, không bao giờ là nhãn biểu mẫu
                        foundName = SanitizeAndValidateCitizenName(foundName);

                        // Làm sạch mã hồ sơ nếu tìm thấy trên màn hình
                        if (!string.IsNullOrEmpty(foundCode))
                        {
                            var cleanM = _regexDossier.Match(foundCode);
                            if (cleanM.Success) foundCode = cleanM.Value.ToUpper();
                            else if (foundCode.Contains("_")) foundCode = foundCode.Split('_')[0];
                        }

                        // 1. Ưu tiên số 1: Mã hồ sơ do công dân vừa bấm chọn trực tiếp trên Kiosk hoặc Extension thông báo
                        if (!string.IsNullOrEmpty(_lastSelectedDossierCode) && _lastSelectedDossierCode.StartsWith("G01."))
                        {
                            foundCode = _lastSelectedDossierCode;
                        }
                        else if (!string.IsNullOrEmpty(foundCode) && foundCode.StartsWith("G01."))
                        {
                            // Mã được tìm thấy trực tiếp trên form/title của cửa sổ hiện tại
                        }
                        else
                        {
                            // Fallback: Khi đang ở màn hình chi tiết, sử dụng mã hồ sơ thực tế đã thu thập của công dân
                            lock (_harvestLock)
                            {
                                if (_harvestedCodes.Count > 0)
                                {
                                    foundCode = _harvestedCodes[0];
                                }
                                else if (!string.IsNullOrEmpty(_harvestedTopDossierCode))
                                {
                                    foundCode = _harvestedTopDossierCode;
                                }
                                else
                                {
                                    foundCode = null;
                                }
                            }
                        }

                        // TUYỆT ĐỐI KHÔNG TỰ SINH MÃ GIẢ: Chỉ phát sinh phiên in khi mã là mã thật bắt đầu bằng G01.
                        if (!string.IsNullOrEmpty(foundCode) && foundCode.StartsWith("G01."))
                        {
                            // Nếu Extension đã đồng bộ họ tên hợp lệ cho đúng hồ sơ này, ưu tiên giữ nguyên tên chuẩn từ DOM
                            if (string.IsNullOrEmpty(foundName) && _activeDossier != null && _activeDossier.dossier_code == foundCode)
                            {
                                foundName = SanitizeAndValidateCitizenName(_activeDossier.citizen_name);
                            }

                            if (!string.IsNullOrEmpty(foundName))
                            {
                                foundAnyDossier = true;
                                bool recentExtensionSync = _activeDossier != null &&
                                                           _activeDossier.dossier_code == foundCode &&
                                                           _activeDossier.is_detail_screen &&
                                                           _activeDossier.ready_to_print &&
                                                           (DateTime.UtcNow - _lastExtensionSyncTime).TotalSeconds < 12;

                                if (!recentExtensionSync)
                                {
                                    bool isNewSession = (foundCode != _lastCleanDossierCode || foundName != _lastCleanCitizenName || _activeDossier == null || !_securityGuard.IsSessionActive());
                                    if (isNewSession)
                                    {
                                        _lastCleanDossierCode = foundCode;
                                        _lastCleanCitizenName = foundName;
                                string newToken = Guid.NewGuid().ToString();

                                var d = new DossierInfo
                                {
                                    dossier_code = foundCode,
                                    citizen_name = foundName,
                                    cccd = foundCccd,
                                    phone = foundPhone ?? "",
                                    agency = !string.IsNullOrEmpty(foundAgency) ? foundAgency : _config.agency,
                                    procedure = !string.IsNullOrEmpty(foundProcedure) ? foundProcedure : "Cấp đổi thẻ căn cước công dân",
                                    timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                                    session_token = newToken,
                                    created_at = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
                                    expires_in = 60,
                                    is_printed = false,
                                    is_detail_screen = true,
                                    ready_to_print = true,
                                    status = "ACTIVE"
                                };

                                _securityGuard.UpdateActiveSession(foundCode, newToken);
                                _activeDossier = d;

                                Console.ForegroundColor = ConsoleColor.Green;
                                Console.WriteLine("\n==================================================================");
                                Console.WriteLine("  [AutoScraper BROWSERWINDOW] ĐÃ BÓC TÁCH THÀNH CÔNG HỒ SƠ!");
                                Console.WriteLine("  Mã hồ sơ      : " + d.dossier_code);
                                Console.WriteLine("  Người nộp     : " + d.citizen_name);
                                Console.WriteLine("  CCCD          : " + d.cccd);
                                Console.WriteLine("  SĐT           : " + d.phone);
                                Console.WriteLine("  Cơ quan       : " + d.agency);
                                Console.WriteLine("  Thủ tục       : " + d.procedure);
                                Console.WriteLine("  Session Token : " + d.session_token);
                                Console.WriteLine("  Expires In    : 60s (Single-Use Locked)");
                                Console.WriteLine("==================================================================\n");
                                        Console.ResetColor();

                                        BroadcastDossierToCloud(d);
                                    }
                                }
                            }
                        }
                    }
                }
                catch { }
            }

            if (foundAnyDossier)
            {
                _noDossierCount = 0;
            }
            else
            {
                _noDossierCount++;
                // TỨC THÌ (<= 1-2s): Khi Kiosk đã chuyển qua giao diện khác, không còn ở giao diện chi tiết,
                // lập tức cập nhật chuyển sang màn hình chờ tiếp nhận hồ sơ mới ngay trên điện thoại!
                if (_noDossierCount >= 1 && _activeDossier != null && _activeDossier.ready_to_print)
                {
                    _noDossierCount = 0;
                    _activeDossier = null;
                    _lastScrapedCode = null;
                    _lastCleanDossierCode = null;
                    _lastCleanCitizenName = null;
                    _lastSelectedDossierCode = null;
                    _lastExtensionSyncTime = DateTime.MinValue;
                    _securityGuard.ClearSession();
                    Console.ForegroundColor = ConsoleColor.Yellow;
                    Console.WriteLine("[Presence Screen Lock] Kiosk đã rời màn hình chi tiết - Tự động đưa về trạng thái chờ (<= 1.5s).");
                    Console.ResetColor();
                    BroadcastStandbyToCloud();
                }
            }
        }

        // ========================================================
        // CLOUD MQTT DUAL-ENGINE (WSS 8084 & TCP TLS 8883)
        // ========================================================
        private static async void ConnectMqttLoop()
        {
            while (true)
            {
                // TỐI ƯU HÓA TÀI NGUYÊN: Tự động ngắt kết nối Cloud MQTT ngoài giờ hành chính (T2-T6: 7-11h & 13-17h)
                if (!IsWorkingHours())
                {
                    try
                    {
                        if (_wsCloud != null)
                        {
                            try { await _wsCloud.CloseAsync(WebSocketCloseStatus.NormalClosure, "Outside working hours", CancellationToken.None); } catch { }
                            try { _wsCloud.Dispose(); } catch { }
                            _wsCloud = null;
                        }
                    }
                    catch { }

                    try
                    {
                        if (_sslCloud != null)
                        {
                            try { _sslCloud.Dispose(); } catch { }
                            _sslCloud = null;
                        }
                    }
                    catch { }

                    Thread.Sleep(15000);
                    continue;
                }

                bool connected = false;

                // 1. Try WebSocket Secure (Port 8084) with TLS 1.2
                try
                {
                    string wssUrl = string.Format("wss://{0}:{1}/mqtt", _config.emqx_host, _config.emqx_port);

                    _wsCloud = new ClientWebSocket();
                    _wsCloud.Options.AddSubProtocol("mqtt");
                    using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8)))
                    {
                        await _wsCloud.ConnectAsync(new Uri(wssUrl), cts.Token);
                    }

                    connected = true;
                    byte[] connPacket = BuildMqttConnectPacket();
                    await _wsCloud.SendAsync(new ArraySegment<byte>(connPacket), WebSocketMessageType.Binary, true, CancellationToken.None);

                    byte[] buffer = new byte[8192];
                    while (_wsCloud != null && _wsCloud.State == WebSocketState.Open)
                    {
                        if (!IsWorkingHours())
                        {
                            try { await _wsCloud.CloseAsync(WebSocketCloseStatus.NormalClosure, "Outside working hours", CancellationToken.None); } catch { }
                            break;
                        }
                        var res = await _wsCloud.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
                        if (res.MessageType == WebSocketMessageType.Close) break;
                        ProcessMqttPacket(buffer, res.Count);
                    }
                }
                catch { }
                finally
                {
                    try
                    {
                        if (_wsCloud != null)
                        {
                            try { _wsCloud.Dispose(); } catch { }
                            _wsCloud = null;
                        }
                    }
                    catch { }
                }

                // 2. Fallback to Native TCP TLS (Port 8883) if WSS failed
                if (!connected && IsWorkingHours())
                {
                    try
                    {
                        using (var tcp = new TcpClient())
                        {
                            using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8)))
                            {
                                var t = tcp.ConnectAsync(_config.emqx_host, 8883);
                                if (await Task.WhenAny(t, Task.Delay(8000)) != t)
                                {
                                    throw new TimeoutException("TCP Connect to 8883 timed out.");
                                }
                            }

                            using (var ssl = new SslStream(tcp.GetStream(), false, (s, cert, chain, err) => true))
                            {
                                await ssl.AuthenticateAsClientAsync(_config.emqx_host, null, (SslProtocols)3072, false);
                                _sslCloud = ssl;

                                byte[] conn = BuildMqttConnectPacket();
                                await ssl.WriteAsync(conn, 0, conn.Length);

                                byte[] buffer = new byte[8192];
                                while (tcp.Connected)
                                {
                                    if (!IsWorkingHours()) break;
                                    int read = await ssl.ReadAsync(buffer, 0, buffer.Length);
                                    if (read <= 0) break;
                                    ProcessMqttPacket(buffer, read);
                                }
                            }
                            _sslCloud = null;
                        }
                    }
                    catch { }
                }

                Thread.Sleep(3000);
            }
        }

        private static byte[] EncodeString(string str)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(str);
            byte[] len = new byte[2];
            len[0] = (byte)(bytes.Length >> 8);
            len[1] = (byte)(bytes.Length & 0xFF);
            byte[] res = new byte[2 + bytes.Length];
            Array.Copy(len, 0, res, 0, 2);
            Array.Copy(bytes, 0, res, 2, bytes.Length);
            return res;
        }

        private static byte[] EncodeRemainingLength(int length)
        {
            using (var ms = new MemoryStream())
            {
                do
                {
                    byte digit = (byte)(length % 128);
                    length /= 128;
                    if (length > 0)
                    {
                        digit |= 0x80;
                    }
                    ms.WriteByte(digit);
                } while (length > 0);
                return ms.ToArray();
            }
        }

        private static byte[] BuildMqttConnectPacket()
        {
            byte[] protoName = EncodeString("MQTT");
            byte[] protoLevel = new byte[] { 0x04 };
            byte[] connectFlags = new byte[] { 0xC2 }; // Clean session, User, Pass
            byte[] keepAlive = new byte[] { 0x00, 0x1E }; // 30s
            string clientRandomId = "kiosk_native_" + _config.kiosk_id + "_" + Guid.NewGuid().ToString("N").Substring(0, 6);
            byte[] clientId = EncodeString(clientRandomId);
            byte[] username = EncodeString(_config.emqx_user);
            byte[] password = EncodeString(_config.emqx_pass);

            int varAndPayloadLen = protoName.Length + protoLevel.Length + connectFlags.Length + keepAlive.Length + clientId.Length + username.Length + password.Length;
            byte[] remLenBytes = EncodeRemainingLength(varAndPayloadLen);

            using (var ms = new MemoryStream())
            {
                ms.WriteByte(0x10); // CONNECT
                ms.Write(remLenBytes, 0, remLenBytes.Length);
                ms.Write(protoName, 0, protoName.Length);
                ms.Write(protoLevel, 0, protoLevel.Length);
                ms.Write(connectFlags, 0, connectFlags.Length);
                ms.Write(keepAlive, 0, keepAlive.Length);
                ms.Write(clientId, 0, clientId.Length);
                ms.Write(username, 0, username.Length);
                ms.Write(password, 0, password.Length);
                return ms.ToArray();
            }
        }

        private static ushort _subPacketIdCounter = 1;
        private static byte[] BuildMqttSubscribePacket(params string[] topics)
        {
            ushort pid;
            lock (_ringLock)
            {
                pid = _subPacketIdCounter++;
                if (_subPacketIdCounter == 0) _subPacketIdCounter = 1;
            }

            using (var body = new MemoryStream())
            {
                body.WriteByte((byte)(pid >> 8));
                body.WriteByte((byte)(pid & 0xFF));

                foreach (var t in topics)
                {
                    byte[] tBytes = EncodeString(t);
                    body.Write(tBytes, 0, tBytes.Length);
                    body.WriteByte(0x01); // QoS 1
                }

                byte[] bodyArr = body.ToArray();
                byte[] remLen = EncodeRemainingLength(bodyArr.Length);

                using (var ms = new MemoryStream())
                {
                    ms.WriteByte(0x82); // SUBSCRIBE
                    ms.Write(remLen, 0, remLen.Length);
                    ms.Write(bodyArr, 0, bodyArr.Length);
                    return ms.ToArray();
                }
            }
        }

        private static byte[] BuildMqttPublishPacket(string topic, string payload, bool retain)
        {
            byte[] topicBuf = EncodeString(topic);
            byte[] dataBuf = Encoding.UTF8.GetBytes(payload);
            int remLen = topicBuf.Length + dataBuf.Length;

            byte firstByte = retain ? (byte)0x31 : (byte)0x30;
            byte[] remLenBytes = EncodeRemainingLength(remLen);

            using (var ms = new MemoryStream())
            {
                ms.WriteByte(firstByte); // PUBLISH
                ms.Write(remLenBytes, 0, remLenBytes.Length);
                ms.Write(topicBuf, 0, topicBuf.Length);
                ms.Write(dataBuf, 0, dataBuf.Length);
                return ms.ToArray();
            }
        }

        private static byte[] BuildMqttPingPacket()
        {
            return new byte[] { 0xC0, 0x00 };
        }

        private static async Task SendMqttPacketRawAsync(byte[] packet)
        {
            if (packet == null || packet.Length == 0) return;
            await _sendLock.WaitAsync();
            try
            {
                if (_wsCloud != null && _wsCloud.State == WebSocketState.Open)
                {
                    await _wsCloud.SendAsync(new ArraySegment<byte>(packet), WebSocketMessageType.Binary, true, CancellationToken.None);
                }
                else if (_sslCloud != null && _sslCloud.CanWrite)
                {
                    await _sslCloud.WriteAsync(packet, 0, packet.Length);
                    await _sslCloud.FlushAsync();
                }
            }
            catch (Exception ex)
            {
                // ignore send failures without aborting
            }
            finally
            {
                _sendLock.Release();
            }
        }

        private static async Task SendMqttPublishAsync(string topic, string payload, bool retain)
        {
            try
            {
                byte[] packet = BuildMqttPublishPacket(topic, payload, retain);
                await SendMqttPacketRawAsync(packet);
            }
            catch { }
        }

        private static async Task BroadcastTelemetryToCloudAsync()
        {
            try
            {
                var telem = new Dictionary<string, object>
                {
                    { "status", "ONLINE" },
                    { "kiosk_id", _config.kiosk_id },
                    { "station_name", _config.station_name },
                    { "agency", _config.agency },
                    { "printer_name", _config.printer_name },
                    { "uptime_sec", (int)(DateTime.UtcNow - _startTime).TotalSeconds },
                    { "timestamp", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }
                };
                string json = _json.Serialize(telem);
                byte[] p1 = BuildMqttPublishPacket("kiosk/" + _config.kiosk_id + "/telemetry", json, true);
                byte[] p2 = BuildMqttPublishPacket("vneid/" + _config.kiosk_id + "/telemetry", json, true);
                await SendMqttPacketRawAsync(p1);
                await SendMqttPacketRawAsync(p2);
            }
            catch { }
        }

        private static async Task BroadcastDossierToCloudAsync(DossierInfo d)
        {
            try
            {
                string payload = _json.Serialize(d);
                byte[] p1 = BuildMqttPublishPacket("kiosk/" + _config.kiosk_id + "/session/current", payload, true);
                byte[] p2 = BuildMqttPublishPacket("vneid/" + _config.kiosk_id + "/session/current", payload, true);
                await SendMqttPacketRawAsync(p1);
                await SendMqttPacketRawAsync(p2);
                Console.ForegroundColor = ConsoleColor.Green;
                Console.WriteLine("[Cloud MQTT OUT] Dossier broadcasted to mobile users (Retained: True)!");
                Console.ResetColor();
            }
            catch (Exception ex)
            {
                Console.WriteLine("[Broadcast Error] " + ex.Message);
            }
        }

        private static async Task BroadcastStandbyToCloudAsync()
        {
            try
            {
                var standby = new Dictionary<string, object>
                {
                    { "status", "LIST_SCREEN" },
                    { "is_detail_screen", false },
                    { "ready_to_print", false },
                    { "dossier_code", "" },
                    { "citizen_name", "Vui lòng chọn hồ sơ trên màn hình Kiosk" },
                    { "procedure", "Quản lý hồ sơ DVC" },
                    { "agency", _config.agency },
                    { "session_token", "" },
                    { "message", "Trạm Kiosk sẵn sàng - Chờ công dân chọn hồ sơ" },
                    { "timestamp", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }
                };
                string json = _json.Serialize(standby);
                byte[] p1 = BuildMqttPublishPacket("kiosk/" + _config.kiosk_id + "/session/current", json, true);
                byte[] p2 = BuildMqttPublishPacket("vneid/" + _config.kiosk_id + "/session/current", json, true);
                await SendMqttPacketRawAsync(p1);
                await SendMqttPacketRawAsync(p2);
                Console.ForegroundColor = ConsoleColor.Yellow;
                Console.WriteLine("[Cloud MQTT OUT] Standby mode broadcasted: Waiting for dossier selection");
                Console.ResetColor();
            }
            catch { }
        }

        private static void BroadcastStandbyToCloud()
        {
            _activeDossier = null;
            _lastSelectedDossierCode = "";
            _lastCleanDossierCode = "";
            _harvestedTopDossierCode = "";
            lock (_harvestLock)
            {
                _harvestedCodes.Clear();
            }
            Task.Run(async () => await BroadcastStandbyToCloudAsync());
        }

        private static void BroadcastDossierToCloud(DossierInfo d)
        {
            Task.Run(async () => await BroadcastDossierToCloudAsync(d));
        }

        private static void BroadcastTelemetryToCloud()
        {
            Task.Run(async () => await BroadcastTelemetryToCloudAsync());
        }

        private static async void StartHeartbeatLoop()
        {
            while (true)
            {
                try
                {
                    if (IsWorkingHours() && IsMqttConnected())
                    {
                        // 1. Broadcast Telemetry (ONLINE)
                        await BroadcastTelemetryToCloudAsync();

                        // 2. Keepalive PINGREQ
                        await SendMqttPacketRawAsync(BuildMqttPingPacket());

                        // 3. Keep Dossier session retained in cloud if active
                        if (_activeDossier != null && _activeDossier.ready_to_print && !string.IsNullOrEmpty(_activeDossier.dossier_code))
                        {
                            await BroadcastDossierToCloudAsync(_activeDossier);
                        }
                    }
                }
                catch { }

                await Task.Delay(10000);
            }
        }

        private static bool IsMqttConnected()
        {
            return (_wsCloud != null && _wsCloud.State == WebSocketState.Open) ||
                   (_sslCloud != null && _sslCloud.CanWrite);
        }

        private static void ProcessMqttPacket(byte[] buffer, int length)
        {
            try
            {
                int offset = 0;
                while (offset < length)
                {
                    if (offset >= length) break;
                    byte firstByte = buffer[offset];
                    int packetType = firstByte >> 4;
                    offset++;

                    // Decode Remaining Length
                    int multiplier = 1;
                    int remLen = 0;
                    byte digit;
                    do
                    {
                        if (offset >= length) break;
                        digit = buffer[offset++];
                        remLen += (digit & 0x7F) * multiplier;
                        multiplier *= 128;
                    } while ((digit & 0x80) != 0);

                    int packetEnd = offset + remLen;
                    if (packetEnd > length)
                    {
                        // Fragmented packet or reached end of stream
                        break;
                    }

                    // CONNACK (0x02)
                    if (packetType == 2)
                    {
                        int returnCode = (offset + 1 < packetEnd) ? buffer[offset + 1] : 0;
                        if (returnCode == 0)
                        {
                            Console.ForegroundColor = ConsoleColor.Green;
                            Console.WriteLine("------------------------------------------------------------------");
                            Console.WriteLine("  [Cloud MQTT] BROKER AUTHENTICATED SUCCESSFULLY! (CONNACK OK)    ");
                            Console.WriteLine("  [Station Ready] Trạm: " + _config.kiosk_id + " đã sẵn sàng in!");
                            Console.WriteLine("  [Station Online] Telemetry Heartbeat Active (Status: ONLINE)   ");
                            Console.WriteLine("------------------------------------------------------------------\n");
                            Console.ResetColor();

                            byte[] subPacket = BuildMqttSubscribePacket(
                                "kiosk/" + _config.kiosk_id + "/print/request",
                                "vneid/" + _config.kiosk_id + "/print/request",
                                "kiosk/" + _config.kiosk_id + "/command"
                            );

                            Task.Run(async () =>
                            {
                                await SendMqttPacketRawAsync(subPacket);
                                await BroadcastTelemetryToCloudAsync();
                                if (_activeDossier != null && _activeDossier.ready_to_print && !string.IsNullOrEmpty(_activeDossier.dossier_code))
                                {
                                    await BroadcastDossierToCloudAsync(_activeDossier);
                                }
                                else
                                {
                                    // Quét trước xem có cửa sổ chi tiết nào đang mở hay không trước khi gửi Standby
                                    try { ScanWindowsForDossier(); } catch { }
                                    if (_activeDossier != null && _activeDossier.ready_to_print && !string.IsNullOrEmpty(_activeDossier.dossier_code))
                                    {
                                        await BroadcastDossierToCloudAsync(_activeDossier);
                                    }
                                    else
                                    {
                                        await BroadcastStandbyToCloudAsync();
                                    }
                                }
                            });
                        }
                        else
                        {
                            Console.ForegroundColor = ConsoleColor.Red;
                            Console.WriteLine("[Cloud MQTT Auth Error] Code: " + returnCode);
                            Console.ResetColor();
                        }
                    }
                    // PUBLISH (0x03)
                    else if (packetType == 3)
                    {
                        if (offset + 2 <= packetEnd)
                        {
                            int topicLen = (buffer[offset] << 8) | buffer[offset + 1];
                            offset += 2;
                            if (offset + topicLen <= packetEnd)
                            {
                                string topic = Encoding.UTF8.GetString(buffer, offset, topicLen);
                                offset += topicLen;

                                int qos = (firstByte & 0x06) >> 1;
                                if (qos > 0 && offset + 2 <= packetEnd)
                                {
                                    int packetId = (buffer[offset] << 8) | buffer[offset + 1];
                                    offset += 2;
                                    byte[] puback = new byte[] { 0x40, 0x02, (byte)(packetId >> 8), (byte)(packetId & 0xFF) };
                                    Task.Run(() => SendMqttPacketRawAsync(puback));
                                }

                                int payloadLen = packetEnd - offset;
                                if (payloadLen > 0)
                                {
                                    string payloadStr = Encoding.UTF8.GetString(buffer, offset, payloadLen);
                                    if (topic.Contains("/print/request"))
                                    {
                                        HandlePrintRequest(payloadStr);
                                    }
                                }
                            }
                        }
                    }
                    // SUBACK (0x09)
                    else if (packetType == 9)
                    {
                        Console.ForegroundColor = ConsoleColor.DarkGreen;
                        Console.WriteLine("[Cloud MQTT] Subscribe confirmed by Broker (SUBACK OK)!");
                        Console.ResetColor();
                    }
                    // PINGRESP (0x0D)
                    else if (packetType == 13)
                    {
                        // Ping response OK
                    }

                    // Advance pointer to next packet in stream
                    offset = packetEnd;
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("[MQTT Process Error] " + ex.Message);
            }
        }

        private static void InitPrintedHistory()
        {
            try
            {
                _historyFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "printed_history.txt");
                if (File.Exists(_historyFile))
                {
                    string[] lines = File.ReadAllLines(_historyFile);
                    foreach (string line in lines)
                    {
                        string trimmed = line.Trim();
                        if (!string.IsNullOrEmpty(trimmed) && !trimmed.StartsWith("#"))
                        {
                            string[] parts = trimmed.Split('|');
                            if (parts.Length > 0 && !string.IsNullOrEmpty(parts[0]))
                            {
                                _printedDossiers.Add(parts[0].Trim());
                            }
                        }
                    }
                    Console.WriteLine(string.Format("[Anti-Spam Idempotency] Da nap {0} ho so da in tu lich su de chong in trung lap.", _printedDossiers.Count));
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("[History Warning] " + ex.Message);
            }
        }

        private static void RecordPrintedDossier(string dossierCode, string citizenName, string reqId)
        {
            try
            {
                lock (_historyLock)
                {
                    _printedDossiers.Add(dossierCode);
                    string record = string.Format("{0}|{1}|{2}|{3}\r\n", dossierCode, citizenName, reqId, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
                    File.AppendAllText(_historyFile, record, Encoding.UTF8);
                }
            }
            catch { }
        }

        private static void SendPrintResponse(string reqId, string status, string message)
        {
            Task.Run(async () =>
            {
                try
                {
                    var respObj = new Dictionary<string, object>
                    {
                        { "req_id", reqId },
                        { "kiosk_id", _config.kiosk_id },
                        { "status", status },
                        { "message", message },
                        { "timestamp", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }
                    };
                    string json = _json.Serialize(respObj);
                    await SendMqttPublishAsync("kiosk/" + _config.kiosk_id + "/print/response", json, false);
                    await SendMqttPublishAsync("vneid/" + _config.kiosk_id + "/print/response", json, false);
                    Console.WriteLine(string.Format("[Print Response Sent] req_id: {0} -> status: {1}", reqId, status));
                }
                catch (Exception ex)
                {
                    Console.WriteLine("[Print Response Error] " + ex.Message);
                }
            });
        }

        private static string HandlePrintRequest(string payloadStr)
        {
            try
            {
                var req = _json.Deserialize<PrintRequest>(payloadStr);
                if (req == null || string.IsNullOrEmpty(req.req_id)) return "{\"status\":\"ERROR\",\"message\":\"Invalid request format\"}";

                Console.ForegroundColor = ConsoleColor.Cyan;
                Console.WriteLine("\n==================================================================");
                Console.WriteLine("  [PRINT REQUEST IN] Nhận lệnh in từ điện thoại công dân!");
                Console.WriteLine("  Req ID        : " + req.req_id);
                Console.WriteLine("  Mã hồ sơ      : " + req.dossier_code);
                Console.WriteLine("  Người nộp     : " + req.citizen_name);
                Console.WriteLine("  Session Token : " + (string.IsNullOrEmpty(req.session_token) ? "(None)" : req.session_token));
                Console.WriteLine("==================================================================");
                Console.ResetColor();

                // 1. Thẩm định an ninh bằng PrintSecurityGuard (3 Lớp: Screen Lock, Ephemeral Token, Single-Use Lock)
                string rejectReason;
                string statusCode;
                bool valid = _securityGuard.ValidatePrintRequest(req.req_id, req.session_token, req.dossier_code, out rejectReason, out statusCode);

                if (!valid)
                {
                    Console.ForegroundColor = ConsoleColor.Yellow;
                    Console.WriteLine(string.Format("  [BỘ LỌC TỪ CHỐI] {0} (Code: {1})", rejectReason, statusCode));
                    Console.ResetColor();
                    SendPrintResponse(req.req_id, statusCode, rejectReason);
                    return "{\"status\":\"" + statusCode + "\",\"req_id\":\"" + req.req_id + "\",\"message\":\"" + rejectReason + "\"}";
                }

                // 2. Kiểm tra chống in lặp hồ sơ vĩnh viễn (Global Idempotency Lock)
                string finalDossierCode = _securityGuard.GetCurrentProfileCode();
                if (string.IsNullOrEmpty(finalDossierCode)) finalDossierCode = req.dossier_code;

                lock (_historyLock)
                {
                    if (_printedDossiers.Contains(finalDossierCode))
                    {
                        Console.ForegroundColor = ConsoleColor.Yellow;
                        Console.WriteLine("[Bảo mật Toàn cục] Hồ sơ này đã in phiếu tiếp nhận trước đó: " + finalDossierCode);
                        Console.ResetColor();
                        SendPrintResponse(req.req_id, "ALREADY_PRINTED", "Hồ sơ này đã được in phiếu tiếp nhận trước đó. Vui lòng đến quầy giao dịch!");
                        return "{\"status\":\"ALREADY_PRINTED\",\"req_id\":\"" + req.req_id + "\",\"message\":\"Hồ sơ này đã được in phiếu tiếp nhận trước đó.\"}";
                    }
                }

                // 3. Chuẩn bị vé in ESC/POS (làm sạch tên công dân, tránh in nhãn 'Họ, chữ đệm và tên')
                string resolvedCitizen = SanitizeAndValidateCitizenName(_activeDossier != null ? _activeDossier.citizen_name : "");
                if (string.IsNullOrEmpty(resolvedCitizen)) resolvedCitizen = SanitizeAndValidateCitizenName(req.citizen_name);
                if (string.IsNullOrEmpty(resolvedCitizen)) resolvedCitizen = "NGƯỜI NỘP HỒ SƠ";

                DossierInfo toPrint = new DossierInfo
                {
                    dossier_code = finalDossierCode,
                    citizen_name = resolvedCitizen,
                    cccd = (_activeDossier != null && !string.IsNullOrEmpty(_activeDossier.cccd)) ? _activeDossier.cccd : req.cccd,
                    phone = (_activeDossier != null && !string.IsNullOrEmpty(_activeDossier.phone)) ? _activeDossier.phone : req.phone,
                    agency = (_activeDossier != null && !string.IsNullOrEmpty(_activeDossier.agency)) ? _activeDossier.agency : _config.agency,
                    procedure = (_activeDossier != null && !string.IsNullOrEmpty(_activeDossier.procedure)) ? _activeDossier.procedure : "Cấp đổi thẻ căn cước công dân",
                    timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                };

                byte[] escPos = BuildEscPosTicket(toPrint);

                // 4. Gửi lệnh in xuống máy in nhiệt USB
                bool success = RawPrinter.SendBytesToPrinter(_config.printer_name, escPos);

                if (success)
                {
                    // Ghi nhận hồ sơ đã in thành công vào cơ sở dữ liệu lịch sử
                    RecordPrintedDossier(finalDossierCode, toPrint.citizen_name, req.req_id);

                    Console.ForegroundColor = ConsoleColor.Green;
                    Console.WriteLine("==================================================================");
                    Console.WriteLine("  >>> IN THÀNH CÔNG! Máy in đã nhả phiếu tiếp nhận! <<<         ");
                    Console.WriteLine("  Mã hồ sơ: " + finalDossierCode + " | Khóa 1 lần duy nhất: OK ");
                    Console.WriteLine("==================================================================\n");
                    Console.ResetColor();

                    SendPrintResponse(req.req_id, "SUCCESS", "In phiếu tiếp nhận thành công.");

                    // Lớp 3: Tự động tiêu hủy phiên sau 3 giây để xóa trắng màn hình điện thoại công dân
                    Task.Run(async () =>
                    {
                        await Task.Delay(3000);
                        PurgeActiveSession("Đã hoàn tất in phiếu thành công - Tự động tiêu hủy phiên");
                    });

                    return "{\"status\":\"SUCCESS\",\"req_id\":\"" + req.req_id + "\",\"message\":\"In phiếu tiếp nhận thành công.\"}";
                }
                else
                {
                    Console.ForegroundColor = ConsoleColor.Red;
                    Console.WriteLine("[Printer Error] Không thể gửi lệnh in tới máy in: " + _config.printer_name);
                    Console.ResetColor();

                    SendPrintResponse(req.req_id, "ERROR", "Lỗi kết nối máy in phần cứng tại trạm.");
                    return "{\"status\":\"ERROR\",\"req_id\":\"" + req.req_id + "\",\"message\":\"Lỗi kết nối máy in phần cứng tại trạm.\"}";
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("[HandlePrintRequest Error] " + ex.Message);
                return "{\"status\":\"ERROR\",\"message\":\"" + ex.Message + "\"}";
            }
        }

        private static void ListenToConsoleKeys()
        {
            while (true)
            {
                try
                {
                    var keyInfo = Console.ReadKey(true);
                    if (keyInfo.Key == ConsoleKey.P || keyInfo.Key == ConsoleKey.T)
                    {
                        Console.ForegroundColor = ConsoleColor.Magenta;
                        Console.WriteLine("\n[KEYBOARD TEST] Phím 'P'/'T' được bấm! Đang thực hiện in kiểm tra máy in tại chỗ...");
                        Console.ResetColor();

                        DossierInfo testInfo = _activeDossier ?? new DossierInfo
                        {
                            dossier_code = "G01.917.306-261105-890048",
                            citizen_name = "NGUYỄN MINH NGỌC",
                            cccd = "092070002239",
                            phone = "0912612707",
                            agency = _config.agency,
                            procedure = "Cấp đổi thẻ căn cước công dân",
                            timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                            is_detail_screen = true,
                            ready_to_print = true
                        };

                        byte[] esc = BuildEscPosTicket(testInfo);
                        bool ok = RawPrinter.SendBytesToPrinter(_config.printer_name, esc);
                        if (ok)
                        {
                            Console.ForegroundColor = ConsoleColor.Green;
                            Console.WriteLine("[KEYBOARD TEST] In thử phiếu thành công!\n");
                            Console.ResetColor();
                        }
                        else
                        {
                            Console.ForegroundColor = ConsoleColor.Red;
                            Console.WriteLine("[KEYBOARD TEST] In thử thất bại! Vui lòng kiểm tra cáp USB và nguồn máy in.\n");
                            Console.ResetColor();
                        }
                    }
                }
                catch { }
                Thread.Sleep(100);
            }
        }

        private static string RemoveDiacritics(string text)
        {
            if (string.IsNullOrEmpty(text)) return "";
            string normalized = text.Normalize(NormalizationForm.FormD);
            var sb = new StringBuilder();
            foreach (char c in normalized)
            {
                var uc = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c);
                if (uc != System.Globalization.UnicodeCategory.NonSpacingMark)
                {
                    sb.Append(c);
                }
            }
            return sb.ToString().Normalize(NormalizationForm.FormC)
                .Replace("đ", "d").Replace("Đ", "D");
        }

        private static void WriteAscii(MemoryStream ms, string s)
        {
            byte[] b = Encoding.ASCII.GetBytes(RemoveDiacritics(s));
            ms.Write(b, 0, b.Length);
        }

        // ========================================================
        // VIETNAMESE ACCENTED RECEIPT BUILDER (ESC/POS RASTER GS v 0)
        // 100% Crisp Unicode Vietnamese on ALL Thermal POS Printers
        // ========================================================
        private static byte[] BuildVietnameseReceiptRaster(DossierInfo d)
        {
            try
            {
                int printWidth = 576; // 80mm thermal paper standard printable area (72 bytes)
                int estimatedHeight = 1100;

                using (Bitmap bmp = new Bitmap(printWidth, estimatedHeight))
                {
                    using (Graphics g = Graphics.FromImage(bmp))
                    {
                        g.Clear(Color.White);
                        g.SmoothingMode = SmoothingMode.AntiAlias;
                        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                        g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;

                        using (Brush blackBrush = new SolidBrush(Color.Black))
                        using (Pen dashedPen = new Pen(Color.Black, 3) { DashStyle = DashStyle.Dash })
                        using (Pen solidPen = new Pen(Color.Black, 3))
                        {
                            float y = 14;

                            // 1. Header: Cơ quan & Tên trạm Kiosk (Cỡ chữ lớn 21pt Bold, nổi bật)
                            using (Font fontOrg = new Font("Segoe UI", 21, FontStyle.Bold))
                            {
                                string agencyText = !string.IsNullOrEmpty(d.agency) ? d.agency.ToUpper() : _config.agency.ToUpper();
                                StringFormat centerFormat = new StringFormat { Alignment = StringAlignment.Center };
                                g.DrawString(agencyText, fontOrg, blackBrush, new RectangleF(10, y, printWidth - 20, 50), centerFormat);
                                y += 46;
                            }

                            using (Font fontSubOrg = new Font("Segoe UI", 14, FontStyle.Bold))
                            {
                                StringFormat centerFormat = new StringFormat { Alignment = StringAlignment.Center };
                                g.DrawString(_config.station_name, fontSubOrg, blackBrush, new RectangleF(10, y, printWidth - 20, 32), centerFormat);
                                y += 32;
                            }

                            // Dòng kẻ phân cách đậm nét
                            g.DrawLine(solidPen, 15, y, printWidth - 15, y);
                            y += 18;

                            // 2. Tiêu đề: PHIẾU TIẾP NHẬN (Cỡ chữ cực lớn 28pt Bold)
                            using (Font fontTitle = new Font("Segoe UI", 28, FontStyle.Bold))
                            {
                                StringFormat centerFormat = new StringFormat { Alignment = StringAlignment.Center };
                                g.DrawString("PHIẾU TIẾP NHẬN", fontTitle, blackBrush, new RectangleF(10, y, printWidth - 20, 58), centerFormat);
                                y += 54;
                            }

                            using (Font fontSub = new Font("Segoe UI", 12, FontStyle.Italic))
                            {
                                StringFormat centerFormat = new StringFormat { Alignment = StringAlignment.Center };
                                g.DrawString("(Hệ thống in tự động AutoTicket v2)", fontSub, blackBrush, new RectangleF(10, y, printWidth - 20, 28), centerFormat);
                                y += 28;
                            }

                            // Dòng kẻ phân cách
                            g.DrawLine(dashedPen, 15, y, printWidth - 15, y);
                            y += 24;

                            // 3. Thông tin chi tiết hồ sơ (Chữ lớn, cân đối toàn khổ giấy 80mm)
                            float labelX = 15;
                            float valX = 190;
                            float contentWidth = printWidth - valX - 15; // 371 dots rộng rãi

                            using (Font fontLabel = new Font("Segoe UI", 15, FontStyle.Bold))
                            using (Font fontCode = new Font("Segoe UI", 20, FontStyle.Bold))
                            using (Font fontProc = new Font("Segoe UI", 16, FontStyle.Bold))
                            using (Font fontName = new Font("Segoe UI", 18, FontStyle.Bold))
                            using (Font fontVal = new Font("Segoe UI", 17, FontStyle.Bold))
                            using (Font fontTime = new Font("Segoe UI", 15, FontStyle.Bold))
                            {
                                // MÃ HỒ SƠ
                                g.DrawString("MÃ HỒ SƠ:", fontLabel, blackBrush, labelX, y + 2);
                                g.DrawString(d.dossier_code ?? "", fontCode, blackBrush, valX, y);
                                y += 46;

                                // THỦ TỤC
                                string procName = !string.IsNullOrEmpty(d.procedure) ? d.procedure : "Cấp đổi thẻ căn cước công dân";
                                g.DrawString("THỦ TỤC:", fontLabel, blackBrush, labelX, y);
                                SizeF procSize = g.MeasureString(procName, fontProc, (int)contentWidth);
                                g.DrawString(procName, fontProc, blackBrush, new RectangleF(valX, y, contentWidth, procSize.Height + 5));
                                y += Math.Max(40, procSize.Height + 10);

                                // NGƯỜI NỘP (Tự động xuống dòng + co giãn phông chữ cho họ tên dài 4-8+ từ trên khổ giấy 80mm)
                                string citizen = SanitizeAndValidateCitizenName(d.citizen_name);
                                if (string.IsNullOrEmpty(citizen)) citizen = "NGƯỜI NỘP HỒ SƠ";
                                g.DrawString("NGƯỜI NỘP:", fontLabel, blackBrush, labelX, y);
                                Font citizenFontToUse = fontName;
                                Font fontNameCompact = null;
                                SizeF citizenSize = g.MeasureString(citizen, citizenFontToUse, (int)contentWidth);
                                if (citizenSize.Height > 72)
                                {
                                    fontNameCompact = new Font("Segoe UI", 15, FontStyle.Bold);
                                    citizenFontToUse = fontNameCompact;
                                    citizenSize = g.MeasureString(citizen, citizenFontToUse, (int)contentWidth);
                                }
                                g.DrawString(citizen, citizenFontToUse, blackBrush, new RectangleF(valX, y, contentWidth, citizenSize.Height + 6));
                                if (fontNameCompact != null) fontNameCompact.Dispose();
                                y += Math.Max(42, citizenSize.Height + 12);

                                // SỐ CCCD
                                if (!string.IsNullOrEmpty(d.cccd))
                                {
                                    g.DrawString("SỐ CCCD:", fontLabel, blackBrush, labelX, y);
                                    g.DrawString(d.cccd, fontVal, blackBrush, valX, y);
                                    y += 40;
                                }

                                // SỐ ĐT
                                if (!string.IsNullOrEmpty(d.phone))
                                {
                                    g.DrawString("SỐ ĐT:", fontLabel, blackBrush, labelX, y);
                                    g.DrawString(d.phone, fontVal, blackBrush, valX, y);
                                    y += 40;
                                }

                                // THỜI GIAN
                                g.DrawString("THỜI GIAN:", fontLabel, blackBrush, labelX, y);
                                g.DrawString(DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss"), fontTime, blackBrush, valX, y);
                                y += 44;
                            }

                            // Dòng kẻ phân cách
                            g.DrawLine(dashedPen, 15, y, printWidth - 15, y);
                            y += 24;

                            // 4. Lời cảm ơn & Hướng dẫn (Chữ to, rõ ràng)
                            using (Font fontFoot = new Font("Segoe UI", 13, FontStyle.Regular))
                            using (Font fontThanks = new Font("Segoe UI", 16, FontStyle.Bold))
                            {
                                StringFormat centerFormat = new StringFormat { Alignment = StringAlignment.Center };
                                g.DrawString("Vui lòng giữ phiếu và chờ gọi số tại quầy tiếp nhận.", fontFoot, blackBrush, new RectangleF(10, y, printWidth - 20, 28), centerFormat);
                                y += 30;
                                g.DrawString("Cảm ơn Quý công dân!", fontThanks, blackBrush, new RectangleF(10, y, printWidth - 20, 34), centerFormat);
                                y += 42;
                            }

                            int actualHeight = (int)Math.Ceiling(y + 10);

                            // Cắt bitmap đúng chiều cao thực tế
                            using (Bitmap cropped = new Bitmap(printWidth, actualHeight))
                            {
                                using (Graphics gCrop = Graphics.FromImage(cropped))
                                {
                                    gCrop.DrawImage(bmp, 0, 0, new Rectangle(0, 0, printWidth, actualHeight), GraphicsUnit.Pixel);
                                }

                                return ConvertBitmapToEscPosRaster(cropped);
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("[Raster Build Exception] " + ex.Message + " -> Fallback to ASCII ESC/POS");
                return BuildAsciiTicketFallback(d);
            }
        }

        private static byte[] ConvertBitmapToEscPosRaster(Bitmap bmp)
        {
            int width = bmp.Width;
            int height = bmp.Height;
            int widthBytes = (width + 7) / 8; // 576 / 8 = 72 bytes

            using (MemoryStream ms = new MemoryStream())
            {
                // 1. Initialize printer: ESC @
                ms.Write(new byte[] { 0x1B, 0x40 }, 0, 2);

                // 2. Beep: ESC B 2 2
                ms.Write(new byte[] { 0x1B, 0x42, 0x02, 0x02 }, 0, 4);

                // 3. Center alignment: ESC a 1
                ms.Write(new byte[] { 0x1B, 0x61, 0x01 }, 0, 3);

                // 4. GS v 0 m xL xH yL yH (ESC/POS Raster bit image mode)
                byte xL = (byte)(widthBytes % 256);
                byte xH = (byte)(widthBytes / 256);
                byte yL = (byte)(height % 256);
                byte yH = (byte)(height / 256);

                byte[] header = new byte[] { 0x1D, 0x76, 0x30, 0x00, xL, xH, yL, yH };
                ms.Write(header, 0, header.Length);

                // 5. Chuyển đổi pixel sang 1-bit monochrome data
                for (int y = 0; y < height; y++)
                {
                    for (int xByte = 0; xByte < widthBytes; xByte++)
                    {
                        byte b = 0;
                        for (int bit = 0; bit < 8; bit++)
                        {
                            int px = xByte * 8 + bit;
                            if (px < width)
                            {
                                Color c = bmp.GetPixel(px, y);
                                int luminance = (int)(c.R * 0.299 + c.G * 0.587 + c.B * 0.114);
                                if (c.A > 128 && luminance < 192)
                                {
                                    b |= (byte)(0x80 >> bit);
                                }
                            }
                        }
                        ms.WriteByte(b);
                    }
                }

                // 6. Paper feed: ESC d 4
                ms.Write(new byte[] { 0x1B, 0x64, 0x04 }, 0, 3);

                // 7. Partial cut: GS V 66 0
                ms.Write(new byte[] { 0x1D, 0x56, 0x42, 0x00 }, 0, 4);

                return ms.ToArray();
            }
        }

        private static byte[] BuildEscPosTicket(DossierInfo d)
        {
            return BuildVietnameseReceiptRaster(d);
        }

        private static byte[] BuildAsciiTicketFallback(DossierInfo d)
        {
            using (var ms = new MemoryStream())
            {
                // ESC @ - Init
                ms.Write(new byte[] { 0x1B, 0x40 }, 0, 2);
                // ESC B 2 2 - Beep
                ms.Write(new byte[] { 0x1B, 0x42, 0x02, 0x02 }, 0, 4);
                // ESC a 1 - Center
                ms.Write(new byte[] { 0x1B, 0x61, 0x01 }, 0, 3);

                WriteAscii(ms, _config.agency.ToUpper() + "\n");
                WriteAscii(ms, _config.station_name + "\n");
                WriteAscii(ms, "--------------------------------\n");

                // Title - Double Height & Width (ESC ! 0x30)
                ms.Write(new byte[] { 0x1B, 0x21, 0x30 }, 0, 3);
                WriteAscii(ms, "PHIEU TIEP NHAN\n");
                ms.Write(new byte[] { 0x1B, 0x21, 0x00 }, 0, 3); // Reset
                WriteAscii(ms, "(He thong in tu dong AutoTicket v2)\n\n");

                // Left align
                ms.Write(new byte[] { 0x1B, 0x61, 0x00 }, 0, 3);
                string asciiCitizen = SanitizeAndValidateCitizenName(d.citizen_name);
                if (string.IsNullOrEmpty(asciiCitizen)) asciiCitizen = "NGUOI NOP HO SO";
                WriteAscii(ms, "MA HO SO : " + d.dossier_code + "\n");
                WriteAscii(ms, "THU TUC  : " + d.procedure + "\n");
                WriteAscii(ms, "NGUOI NOP: " + asciiCitizen + "\n");
                if (!string.IsNullOrEmpty(d.cccd)) WriteAscii(ms, "SO CCCD  : " + d.cccd + "\n");
                if (!string.IsNullOrEmpty(d.phone)) WriteAscii(ms, "SO DT    : " + d.phone + "\n");
                WriteAscii(ms, "THOI GIAN: " + DateTime.Now.ToString("dd/MM/yyyy HH:mm:ss") + "\n");
                WriteAscii(ms, "--------------------------------\n");

                // Center
                ms.Write(new byte[] { 0x1B, 0x61, 0x01 }, 0, 3);
                WriteAscii(ms, "Cam on quy cong dan!\nVui long cho goi so tai quay tiep nhan.\n\n");

                // Feed 4 lines & Cut (GS V 66 0)
                ms.Write(new byte[] { 0x1B, 0x64, 0x04 }, 0, 3);
                ms.Write(new byte[] { 0x1D, 0x56, 0x42, 0x00 }, 0, 4);

                return ms.ToArray();
            }
        }
    }
}
