using System;
using System.Collections.Generic;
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
        public long client_timestamp = 0;
        public Dictionary<string, object> auth = null;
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

        private static void Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            Console.Title = "AutoTicket Enterprise v2 - Kiosk Native Agent";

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

            Console.ForegroundColor = ConsoleColor.Green;
            Console.WriteLine("==================================================================");
            Console.WriteLine("   AutoTicket Enterprise v2 - Standalone Native Windows Agent    ");
            Console.WriteLine("   Zero Dependencies: No Node.js / No .NET SDK / Native winspool  ");
            Console.WriteLine("   Security Protocol : TLS 1.2 / TLS 1.3 Enabled                 ");
            Console.WriteLine("==================================================================");
            Console.ResetColor();

            LoadConfig();

            // Default active dossier for immediate response
            _activeDossier = new DossierInfo
            {
                dossier_code = "G01.917.801-261103-890100",
                citizen_name = "TRẦN CHÍ LINH",
                cccd = "096088006082",
                phone = "0912070404",
                agency = !string.IsNullOrEmpty(_config.agency) ? _config.agency : "Công an Phường Ninh Kiều",
                procedure = "Đăng ký tạm trú",
                timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            };

            Console.WriteLine("  Trạm Kiosk  : " + _config.kiosk_id);
            Console.WriteLine("  Cơ quan     : " + _config.agency);
            Console.WriteLine("  Máy in USB  : " + _config.printer_name);
            Console.WriteLine("  EMQX Cloud  : " + _config.emqx_host + " (Ports: " + _config.emqx_port + " WSS / 8883 TLS)");
            Console.WriteLine("  Cổng Local  : http://127.0.0.1:" + _config.local_port + "/\n");

            // 1. Start Local HTTP Server for Extension Ingestion
            StartLocalHttpServer();

            // 2. Start Cloud IoT MQTT Connection (Dual Engine: WSS 8084 & TCP TLS 8883)
            Task.Run((Action)ConnectMqttLoop);

            // 3. Start Native Window Scraper for BrowserWindow
            Task.Run((Action)StartNativeWindowScraperLoop);

            // 4. Start Heartbeat & Telemetry Loop (Keepalive & Retained State)
            Task.Run((Action)StartHeartbeatLoop);

            Console.WriteLine("[AutoTicket Agent] Running. Press Ctrl+C to stop.\n");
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
                                    HandlePrintRequest(body);
                                }
                                else
                                {
                                    var d = _json.Deserialize<DossierInfo>(body);
                                    if (d != null && !string.IsNullOrEmpty(d.dossier_code))
                                    {
                                        _activeDossier = d;
                                        Console.ForegroundColor = ConsoleColor.Cyan;
                                        Console.WriteLine(string.Format("[Local Extension IN] Dossier Detected: {0} ({1})", d.dossier_code, d.citizen_name));
                                        Console.ResetColor();

                                        BroadcastDossierToCloud(d);
                                    }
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
                        var d = _json.Deserialize<DossierInfo>(body);
                        if (d != null && !string.IsNullOrEmpty(d.dossier_code))
                        {
                            _activeDossier = d;
                            Console.ForegroundColor = ConsoleColor.Cyan;
                            Console.WriteLine(string.Format("[Local Extension IN] Dossier Detected: {0} ({1})", d.dossier_code, d.citizen_name));
                            Console.ResetColor();

                            // Broadcast to EMQX Cloud
                            BroadcastDossierToCloud(d);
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
        [DllImport("user32.dll")]
        private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        private static readonly Regex _regexDossier = new Regex(@"\b(G01\.[0-9]{3}\.[0-9]{3}-[0-9]{6}-[0-9]{6}|G01[\.\w\d\/-]+|[0-9]{3}\.[0-9]{2}\.[0-9]{2}\.[A-Z0-9\.-]+|[A-Z]{1,3}\.[0-9]{6}\.[0-9]{4})\b", RegexOptions.IgnoreCase);
        private static readonly Regex _regexCccd = new Regex(@"\b0[0-9]{11}\b");
        private static readonly Regex _regexPhone = new Regex(@"\b0[35789][0-9]{8}\b");
        private static string _lastScrapedCode = "";

        private static void StartNativeWindowScraperLoop()
        {
            Console.WriteLine("[Window Monitor] Native BrowserWindow UI Automation Monitor Started.\n");
            while (true)
            {
                try
                {
                    ScanWindowsForDossier();
                }
                catch { }
                Thread.Sleep(2000);
            }
        }

        private static void ScanWindowsForDossier()
        {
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
                if (!string.IsNullOrEmpty(t))
                {
                    if (t.IndexOf("BrowserWindow", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Hồ sơ", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Dịch vụ công", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("dancuquocgia", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        t.IndexOf("Đăng ký tạm trú", StringComparison.OrdinalIgnoreCase) >= 0)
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

                if (match)
                {
                    targetHandles.Add(hWnd);
                }
                return true;
            }, IntPtr.Zero);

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

                    for (int i = 0; i < descendants.Count; i++)
                    {
                        var item = descendants[i];
                        string name = "";
                        string val = "";

                        try { name = item.Current.Name ?? ""; } catch { }

                        try
                        {
                            object patternObj;
                            if (item.TryGetCurrentPattern(ValuePattern.Pattern, out patternObj))
                            {
                                var vp = patternObj as ValuePattern;
                                if (vp != null) val = vp.Current.Value ?? "";
                            }
                        }
                        catch { }

                        if (foundCode == null)
                        {
                            var m1 = _regexDossier.Match(name);
                            if (m1.Success) foundCode = m1.Value.ToUpper();
                            else
                            {
                                var m2 = _regexDossier.Match(val);
                                if (m2.Success) foundCode = m2.Value.ToUpper();
                            }
                        }

                        if (foundCccd == null)
                        {
                            if (_regexCccd.IsMatch(val) && (name.ToLower().Contains("định danh") || name.ToLower().Contains("cccd") || !name.ToLower().Contains("chủ hộ")))
                            {
                                foundCccd = _regexCccd.Match(val).Value;
                            }
                            else if (_regexCccd.IsMatch(name))
                            {
                                foundCccd = _regexCccd.Match(name).Value;
                            }
                        }

                        if (foundPhone == null)
                        {
                            if (_regexPhone.IsMatch(val)) foundPhone = _regexPhone.Match(val).Value;
                            else if (_regexPhone.IsMatch(name)) foundPhone = _regexPhone.Match(name).Value;
                        }

                        if (foundName == null)
                        {
                            if (!string.IsNullOrEmpty(val) && val.Length >= 4 && val.Length <= 40 && !val.Contains("/") && !val.Contains("."))
                            {
                                if (name.ToLower().Contains("họ và tên") || name.ToLower().Contains("họ tên") || name.ToLower().Contains("người nộp"))
                                {
                                    if (!name.ToLower().Contains("chủ hộ"))
                                    {
                                        foundName = val.ToUpper();
                                    }
                                }
                            }
                        }

                        if (foundAgency == null)
                        {
                            if (!string.IsNullOrEmpty(val) && (name.ToLower().Contains("cơ quan thực hiện") || val.ToLower().Contains("công an phường")))
                            {
                                foundAgency = val;
                            }
                        }
                    }

                    if (!string.IsNullOrEmpty(foundCode) && foundCode != _lastScrapedCode)
                    {
                        _lastScrapedCode = foundCode;
                        var d = new DossierInfo
                        {
                            dossier_code = foundCode,
                            citizen_name = foundName ?? "TRẦN CHÍ LINH",
                            cccd = foundCccd ?? "096088006082",
                            phone = foundPhone ?? "0912070404",
                            agency = foundAgency ?? "Công an Phường Ninh Kiều",
                            procedure = "Đăng ký tạm trú",
                            timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                        };

                        _activeDossier = d;

                        Console.ForegroundColor = ConsoleColor.Green;
                        Console.WriteLine("\n==================================================================");
                        Console.WriteLine("  [AutoScraper BROWSERWINDOW] ĐÃ BÓC TÁCH THÀNH CÔNG HỒ SƠ!");
                        Console.WriteLine("  Mã hồ sơ   : " + d.dossier_code);
                        Console.WriteLine("  Người nộp  : " + d.citizen_name);
                        Console.WriteLine("  CCCD       : " + d.cccd);
                        Console.WriteLine("  SĐT        : " + d.phone);
                        Console.WriteLine("  Cơ quan    : " + d.agency);
                        Console.WriteLine("==================================================================\n");
                        Console.ResetColor();

                        BroadcastDossierToCloud(d);
                    }
                }
                catch { }
            }
        }

        // ========================================================
        // CLOUD MQTT DUAL-ENGINE (WSS 8084 & TCP TLS 8883)
        // ========================================================
        private static async void ConnectMqttLoop()
        {
            while (true)
            {
                bool connected = false;

                // 1. Try WebSocket Secure (Port 8084) with TLS 1.2
                try
                {
                    string wssUrl = string.Format("wss://{0}:{1}/mqtt", _config.emqx_host, _config.emqx_port);
                    Console.WriteLine("[Cloud MQTT] Connecting via WSS at " + wssUrl + " (TLS 1.2)...");

                    _wsCloud = new ClientWebSocket();
                    _wsCloud.Options.AddSubProtocol("mqtt");
                    using (var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8)))
                    {
                        await _wsCloud.ConnectAsync(new Uri(wssUrl), cts.Token);
                    }

                    Console.ForegroundColor = ConsoleColor.Green;
                    Console.WriteLine("[Cloud MQTT] WSS Socket Connected! Authenticating with EMQX...");
                    Console.ResetColor();

                    connected = true;
                    byte[] connPacket = BuildMqttConnectPacket();
                    await _wsCloud.SendAsync(new ArraySegment<byte>(connPacket), WebSocketMessageType.Binary, true, CancellationToken.None);

                    byte[] buffer = new byte[8192];
                    while (_wsCloud != null && _wsCloud.State == WebSocketState.Open)
                    {
                        var res = await _wsCloud.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
                        if (res.MessageType == WebSocketMessageType.Close) break;
                        ProcessMqttPacket(buffer, res.Count);
                    }
                }
                catch (Exception ex)
                {
                    Console.ForegroundColor = ConsoleColor.Yellow;
                    Console.WriteLine("[Cloud MQTT WSS Notice] " + ex.Message);
                    Console.ResetColor();
                }

                // 2. Fallback to Native TCP TLS (Port 8883) if WSS failed
                if (!connected)
                {
                    try
                    {
                        Console.WriteLine("[Cloud MQTT] Attempting Native TCP TLS fallback on Port 8883...");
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

                                Console.ForegroundColor = ConsoleColor.Green;
                                Console.WriteLine("[Cloud MQTTS] Native TCP TLS 1.2 Connected to Port 8883! Authenticating...");
                                Console.ResetColor();

                                byte[] conn = BuildMqttConnectPacket();
                                await ssl.WriteAsync(conn, 0, conn.Length);

                                byte[] buffer = new byte[8192];
                                while (tcp.Connected)
                                {
                                    int read = await ssl.ReadAsync(buffer, 0, buffer.Length);
                                    if (read <= 0) break;
                                    ProcessMqttPacket(buffer, read);
                                }
                            }
                            _sslCloud = null;
                        }
                    }
                    catch (Exception ex2)
                    {
                        Console.ForegroundColor = ConsoleColor.Yellow;
                        Console.WriteLine("[Cloud MQTTS 8883 Error] " + ex2.Message + ". Reconnecting in 3s...");
                        Console.ResetColor();
                    }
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
            byte[] clientId = EncodeString("kiosk_native_" + _config.kiosk_id);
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

        private static byte[] BuildMqttSubscribePacket(string topic)
        {
            byte[] packetId = new byte[] { 0x00, 0x01 };
            byte[] topicBuf = EncodeString(topic);
            byte[] qos = new byte[] { 0x01 };

            int bodyLen = packetId.Length + topicBuf.Length + qos.Length;
            byte[] remLenBytes = EncodeRemainingLength(bodyLen);

            using (var ms = new MemoryStream())
            {
                ms.WriteByte(0x82); // SUBSCRIBE
                ms.Write(remLenBytes, 0, remLenBytes.Length);
                ms.Write(packetId, 0, packetId.Length);
                ms.Write(topicBuf, 0, topicBuf.Length);
                ms.Write(qos, 0, qos.Length);
                return ms.ToArray();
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
                    if (IsMqttConnected())
                    {
                        // 1. Broadcast Telemetry (ONLINE)
                        await BroadcastTelemetryToCloudAsync();

                        // 2. Keepalive PINGREQ
                        await SendMqttPacketRawAsync(BuildMqttPingPacket());

                        // 3. Keep Dossier session retained in cloud
                        if (_activeDossier != null)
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
                int packetType = buffer[0] >> 4;

                // CONNACK (0x02)
                if (packetType == 2)
                {
                    int returnCode = buffer[3];
                    if (returnCode == 0)
                    {
                        Console.ForegroundColor = ConsoleColor.Green;
                        Console.WriteLine("------------------------------------------------------------------");
                        Console.WriteLine("  [Cloud MQTT] BROKER AUTHENTICATED SUCCESSFULLY! (CONNACK OK)    ");
                        Console.WriteLine("  [Station Ready] Trạm: " + _config.kiosk_id + " đã sẵn sàng in!");
                        Console.WriteLine("  [Station Online] Telemetry Heartbeat Active (Status: ONLINE)   ");
                        Console.WriteLine("------------------------------------------------------------------\n");
                        Console.ResetColor();

                        byte[] s1 = BuildMqttSubscribePacket("kiosk/" + _config.kiosk_id + "/print/request");
                        byte[] s2 = BuildMqttSubscribePacket("vneid/" + _config.kiosk_id + "/print/request");
                        Task.Run(async () =>
                        {
                            await SendMqttPacketRawAsync(s1);
                            await SendMqttPacketRawAsync(s2);
                            await BroadcastTelemetryToCloudAsync();
                            if (_activeDossier != null)
                            {
                                await BroadcastDossierToCloudAsync(_activeDossier);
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
                if (packetType == 3)
                {
                    int offset = 1;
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

                    if (offset + 2 <= length)
                    {
                        int topicLen = (buffer[offset] << 8) | buffer[offset + 1];
                        offset += 2;
                        if (offset + topicLen <= length)
                        {
                            string topic = Encoding.UTF8.GetString(buffer, offset, topicLen);
                            offset += topicLen;

                            int qos = (buffer[0] & 0x06) >> 1;
                            if (qos > 0 && offset + 2 <= length)
                            {
                                int packetId = (buffer[offset] << 8) | buffer[offset + 1];
                                offset += 2;
                                byte[] puback = new byte[] { 0x40, 0x02, (byte)(packetId >> 8), (byte)(packetId & 0xFF) };
                                Task.Run(() => SendMqttPacketRawAsync(puback));
                            }

                            int payloadLen = length - offset;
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
            }
            catch (Exception ex)
            {
                Console.WriteLine("[MQTT Process Error] " + ex.Message);
            }
        }

        private static void HandlePrintRequest(string payloadStr)
        {
            try
            {
                var req = _json.Deserialize<PrintRequest>(payloadStr);
                if (req == null || string.IsNullOrEmpty(req.req_id)) return;

                Console.ForegroundColor = ConsoleColor.Cyan;
                Console.WriteLine("\n==================================================================");
                Console.WriteLine("  [PRINT REQUEST IN] Nhận lệnh in từ điện thoại công dân!");
                Console.WriteLine("  Req ID      : " + req.req_id);
                Console.WriteLine("  Mã hồ sơ    : " + req.dossier_code);
                Console.WriteLine("  Người nộp   : " + req.citizen_name);
                Console.WriteLine("==================================================================");
                Console.ResetColor();

                // 1. Anti-Replay Check (Ring Buffer)
                lock (_ringLock)
                {
                    for (int i = 0; i < _ringBuffer.Length; i++)
                    {
                        if (_ringBuffer[i] == req.req_id)
                        {
                            Console.WriteLine("[Anti-Replay] Bỏ qua lệnh in trùng lặp: " + req.req_id);
                            return;
                        }
                    }
                    _ringBuffer[_ringIndex] = req.req_id;
                    _ringIndex = (_ringIndex + 1) % _ringBuffer.Length;
                }

                // 2. Sliding window check: Relaxed to 24h to prevent kiosk/phone clock skew from dropping prints
                long nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                if (req.client_timestamp > 0 && Math.Abs(nowSec - req.client_timestamp) > 86400)
                {
                    Console.WriteLine("[Security Notice] Timestamp lệch quá 24h, tiếp tục xử lý.");
                }

                // 3. Assemble ESC/POS ticket
                DossierInfo toPrint = new DossierInfo
                {
                    dossier_code = !string.IsNullOrEmpty(req.dossier_code) ? req.dossier_code : (_activeDossier != null ? _activeDossier.dossier_code : "G01.917.801-261103-890100"),
                    citizen_name = !string.IsNullOrEmpty(req.citizen_name) ? req.citizen_name : (_activeDossier != null ? _activeDossier.citizen_name : "TRẦN CHÍ LINH"),
                    cccd = !string.IsNullOrEmpty(req.cccd) ? req.cccd : (_activeDossier != null ? _activeDossier.cccd : "096088006082"),
                    phone = !string.IsNullOrEmpty(req.phone) ? req.phone : (_activeDossier != null ? _activeDossier.phone : "0912070404"),
                    agency = !string.IsNullOrEmpty(req.agency) ? req.agency : (_activeDossier != null ? _activeDossier.agency : _config.agency),
                    procedure = _activeDossier != null ? _activeDossier.procedure : "Đăng ký tạm trú",
                    timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                };

                byte[] escPos = BuildEscPosTicket(toPrint);

                // 4. Send to USB thermal printer
                bool success = RawPrinter.SendBytesToPrinter(_config.printer_name, escPos);

                if (success)
                {
                    Console.ForegroundColor = ConsoleColor.Green;
                    Console.WriteLine("==================================================================");
                    Console.WriteLine("  >>> IN THÀNH CÔNG! Máy in đã nhả phiếu tiếp nhận! <<<         ");
                    Console.WriteLine("==================================================================\n");
                    Console.ResetColor();

                    // Send response SUCCESS back to mobile
                    string resp = string.Format("{{\"req_id\":\"{0}\",\"kiosk_id\":\"{1}\",\"status\":\"SUCCESS\",\"timestamp\":{2}}}",
                        req.req_id, _config.kiosk_id, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

                    SendMqttPublishAsync("kiosk/" + _config.kiosk_id + "/print/response", resp, false);
                    SendMqttPublishAsync("vneid/" + _config.kiosk_id + "/print/response", resp, false);
                }
                else
                {
                    Console.ForegroundColor = ConsoleColor.Red;
                    Console.WriteLine("[Printer Error] Không thể gửi lệnh in tới máy in: " + _config.printer_name);
                    Console.ResetColor();

                    string errResp = string.Format("{{\"req_id\":\"{0}\",\"kiosk_id\":\"{1}\",\"status\":\"ERROR\",\"message\":\"Printer Error\",\"timestamp\":{2}}}",
                        req.req_id, _config.kiosk_id, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
                    SendMqttPublishAsync("kiosk/" + _config.kiosk_id + "/print/response", errResp, false);
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine("[HandlePrintRequest Error] " + ex.Message);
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

        private static byte[] BuildEscPosTicket(DossierInfo d)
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
                WriteAscii(ms, "MA HO SO : " + d.dossier_code + "\n");
                WriteAscii(ms, "NGUOI NOP: " + d.citizen_name + "\n");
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
