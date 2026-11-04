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
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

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

        public static bool SendBytesToPrinter(string printerName, byte[] bytes)
        {
            IntPtr hPrinter = IntPtr.Zero;
            DOCINFOA di = new DOCINFOA { pDocName = "AutoTicket_Ticket", pDataType = "RAW" };
            if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero))
            {
                Console.WriteLine("[Printer Error] Cannot open printer: " + printerName);
                return false;
            }

            if (!StartDocPrinter(hPrinter, 1, di))
            {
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
            return ok && (written == bytes.Length);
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

            Console.WriteLine("  Trạm Kiosk  : " + _config.kiosk_id);
            Console.WriteLine("  Cơ quan     : " + _config.agency);
            Console.WriteLine("  Máy in USB  : " + _config.printer_name);
            Console.WriteLine("  EMQX Cloud  : " + _config.emqx_host + " (Ports: " + _config.emqx_port + " WSS / 8883 TLS)");
            Console.WriteLine("  Cổng Local  : http://127.0.0.1:" + _config.local_port + "/\n");

            // 1. Start Local HTTP Server for Extension Ingestion
            StartLocalHttpServer();

            // 2. Start Cloud IoT MQTT Connection (Dual Engine: WSS 8084 & TCP TLS 8883)
            Task.Run((Action)ConnectMqttLoop);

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

        private static byte[] BuildMqttConnectPacket()
        {
            byte[] protoName = EncodeString("MQTT");
            byte[] protoLevel = new byte[] { 0x04 };
            byte[] connectFlags = new byte[] { 0xC2 }; // Clean session, User, Pass
            byte[] keepAlive = new byte[] { 0x00, 0x1E };
            byte[] clientId = EncodeString("kiosk_native_" + _config.kiosk_id);
            byte[] username = EncodeString(_config.emqx_user);
            byte[] password = EncodeString(_config.emqx_pass);

            using (var ms = new MemoryStream())
            {
                ms.Write(protoName, 0, protoName.Length);
                ms.Write(protoLevel, 0, protoLevel.Length);
                ms.Write(connectFlags, 0, connectFlags.Length);
                ms.Write(keepAlive, 0, keepAlive.Length);
                ms.Write(clientId, 0, clientId.Length);
                ms.Write(username, 0, username.Length);
                ms.Write(password, 0, password.Length);

                byte[] varAndPayload = ms.ToArray();
                byte[] header = new byte[] { 0x10, (byte)varAndPayload.Length };

                byte[] full = new byte[header.Length + varAndPayload.Length];
                Array.Copy(header, 0, full, 0, header.Length);
                Array.Copy(varAndPayload, 0, full, header.Length, varAndPayload.Length);
                return full;
            }
        }

        private static byte[] BuildMqttSubscribePacket(string topic)
        {
            byte[] packetId = new byte[] { 0x00, 0x01 };
            byte[] topicBuf = EncodeString(topic);
            byte[] qos = new byte[] { 0x01 };

            using (var ms = new MemoryStream())
            {
                ms.Write(packetId, 0, packetId.Length);
                ms.Write(topicBuf, 0, topicBuf.Length);
                ms.Write(qos, 0, qos.Length);

                byte[] body = ms.ToArray();
                byte[] header = new byte[] { 0x82, (byte)body.Length };

                byte[] full = new byte[header.Length + body.Length];
                Array.Copy(header, 0, full, 0, header.Length);
                Array.Copy(body, 0, full, header.Length, body.Length);
                return full;
            }
        }

        private static byte[] BuildMqttPublishPacket(string topic, string payload, bool retain)
        {
            byte[] topicBuf = EncodeString(topic);
            byte[] dataBuf = Encoding.UTF8.GetBytes(payload);
            int remLen = topicBuf.Length + dataBuf.Length;

            byte firstByte = retain ? (byte)0x31 : (byte)0x30;
            byte[] header = new byte[] { firstByte, (byte)remLen };

            byte[] full = new byte[header.Length + remLen];
            Array.Copy(header, 0, full, 0, header.Length);
            Array.Copy(topicBuf, 0, full, header.Length, topicBuf.Length);
            Array.Copy(dataBuf, 0, full, header.Length + topicBuf.Length, dataBuf.Length);
            return full;
        }

        private static async Task SendMqttPacketRawAsync(byte[] packet)
        {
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
            catch { }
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

        private static async void BroadcastDossierToCloud(DossierInfo d)
        {
            try
            {
                string payload = _json.Serialize(d);
                byte[] p1 = BuildMqttPublishPacket("kiosk/" + _config.kiosk_id + "/session/current", payload, true);
                byte[] p2 = BuildMqttPublishPacket("vneid/" + _config.kiosk_id + "/session/current", payload, true);
                await SendMqttPacketRawAsync(p1);
                await SendMqttPacketRawAsync(p2);
                Console.ForegroundColor = ConsoleColor.Green;
                Console.WriteLine("[Cloud MQTT OUT] Dossier broadcasted to mobile users!");
                Console.ResetColor();
            }
            catch (Exception ex)
            {
                Console.WriteLine("[Broadcast Error] " + ex.Message);
            }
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
                        Console.WriteLine("------------------------------------------------------------------\n");
                        Console.ResetColor();

                        byte[] s1 = BuildMqttSubscribePacket("kiosk/" + _config.kiosk_id + "/print/request");
                        byte[] s2 = BuildMqttSubscribePacket("vneid/" + _config.kiosk_id + "/print/request");
                        SendMqttPacketRawAsync(s1);
                        SendMqttPacketRawAsync(s2);

                        // If active dossier cached, broadcast
                        if (_activeDossier != null)
                        {
                            BroadcastDossierToCloud(_activeDossier);
                        }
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
                    int offset = 2;
                    int topicLen = (buffer[offset] << 8) | buffer[offset + 1];
                    offset += 2;
                    string topic = Encoding.UTF8.GetString(buffer, offset, topicLen);
                    offset += topicLen;

                    int qos = (buffer[0] & 0x06) >> 1;
                    if (qos == 1) offset += 2; // skip packet id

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
                Console.WriteLine("\n[Print Request Received] Req ID: " + req.req_id);
                Console.ResetColor();

                // 1. Anti-Replay Check
                lock (_ringLock)
                {
                    for (int i = 0; i < _ringBuffer.Length; i++)
                    {
                        if (_ringBuffer[i] == req.req_id)
                        {
                            Console.WriteLine("[Anti-Replay] Duplicate print request ignored: " + req.req_id);
                            return;
                        }
                    }
                    _ringBuffer[_ringIndex] = req.req_id;
                    _ringIndex = (_ringIndex + 1) % _ringBuffer.Length;
                }

                // 2. Sliding window check (< 60s)
                long nowSec = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                if (Math.Abs(nowSec - req.client_timestamp) > 60)
                {
                    Console.WriteLine("[Security] Timestamp expired.");
                    return;
                }

                // 3. Assemble ESC/POS ticket
                DossierInfo toPrint = _activeDossier ?? new DossierInfo
                {
                    dossier_code = req.dossier_code,
                    citizen_name = "NGUOI NOP HO SO",
                    agency = _config.agency
                };

                byte[] escPos = BuildEscPosTicket(toPrint);

                // 4. Send to USB thermal printer
                bool success = RawPrinter.SendBytesToPrinter(_config.printer_name, escPos);

                if (success)
                {
                    Console.ForegroundColor = ConsoleColor.Green;
                    Console.WriteLine("==================================================================");
                    Console.WriteLine("  >>> IN VE THANH CONG! May in da nha phieu tiep nhan! <<<       ");
                    Console.WriteLine("==================================================================\n");
                    Console.ResetColor();

                    // Send response
                    string resp = string.Format("{{\"req_id\":\"{0}\",\"kiosk_id\":\"{1}\",\"status\":\"SUCCESS\",\"timestamp\":{2}}}",
                        req.req_id, _config.kiosk_id, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

                    SendMqttPublishAsync("kiosk/" + _config.kiosk_id + "/print/response", resp, false);
                    SendMqttPublishAsync("vneid/" + _config.kiosk_id + "/print/response", resp, false);

                    // Clear session
                    SendMqttPublishAsync("kiosk/" + _config.kiosk_id + "/session/current", "", true);
                    SendMqttPublishAsync("vneid/" + _config.kiosk_id + "/session/current", "", true);
                }
                else
                {
                    Console.ForegroundColor = ConsoleColor.Red;
                    Console.WriteLine("[Printer Error] Khong the in toi may in: " + _config.printer_name);
                    Console.WriteLine("Vui long kiem tra ten may in trong Control Panel / Printers!");
                    Console.ResetColor();
                }

                // Zero-Memory Wipe
                Array.Clear(escPos, 0, escPos.Length);
            }
            catch (Exception ex)
            {
                Console.WriteLine("[Print Handle Error] " + ex.Message);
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
