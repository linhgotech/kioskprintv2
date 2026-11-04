/**
 * AutoTicket Enterprise v2 - Cloud IoT MQTT Communication Service
 * Connects to EMQX Cloud (MQTTS TLS 8883), enforces LWT, validates requests,
 * and coordinates print dispatching with Zero-Retention cleanup.
 * Author: Windows Edge Developer & Security Lead
 */

using System;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using MQTTnet;
using MQTTnet.Client;

namespace AutoTicket.KioskAgent
{
    public class PrintAuth
    {
        [JsonPropertyName("ts")]
        public string Ts { get; set; } = string.Empty;

        [JsonPropertyName("nonce")]
        public string Nonce { get; set; } = string.Empty;

        [JsonPropertyName("sig")]
        public string Sig { get; set; } = string.Empty;
    }

    public class PrintRequestMessage
    {
        [JsonPropertyName("req_id")]
        public string ReqId { get; set; } = string.Empty;

        [JsonPropertyName("kiosk_id")]
        public string KioskId { get; set; } = string.Empty;

        [JsonPropertyName("dossier_code")]
        public string DossierCode { get; set; } = string.Empty;

        [JsonPropertyName("client_timestamp")]
        public long ClientTimestamp { get; set; }

        [JsonPropertyName("source")]
        public string Source { get; set; } = string.Empty;

        [JsonPropertyName("auth")]
        public PrintAuth? Auth { get; set; }
    }

    public class PrintResponseMessage
    {
        [JsonPropertyName("req_id")]
        public string ReqId { get; set; } = string.Empty;

        [JsonPropertyName("kiosk_id")]
        public string KioskId { get; set; } = string.Empty;

        [JsonPropertyName("status")]
        public string Status { get; set; } = string.Empty;

        [JsonPropertyName("latency_ms")]
        public long LatencyMs { get; set; }

        [JsonPropertyName("error_msg")]
        public string? ErrorMsg { get; set; }

        [JsonPropertyName("timestamp")]
        public long Timestamp { get; set; }
    }

    public class MqttService
    {
        private readonly string _kioskId;
        private readonly string _stationName;
        private readonly string _agency;
        private readonly string _brokerHost;
        private readonly int _brokerPort;
        private readonly string _username;
        private readonly string _password;
        private readonly EscPosPrinter _printer;
        private readonly SecurityValidator _security;
        private IMqttClient? _mqttClient;
        private DossierPayload? _activeDossier;
        private readonly object _dossierLock = new object();
        private Timer? _heartbeatTimer;

        public MqttService(
            string kioskId,
            string stationName,
            string agency,
            string brokerHost,
            int brokerPort,
            string username,
            string password,
            EscPosPrinter printer,
            SecurityValidator security)
        {
            _kioskId = kioskId;
            _stationName = stationName;
            _agency = agency;
            _brokerHost = brokerHost;
            _brokerPort = brokerPort;
            _username = username;
            _password = password;
            _printer = printer;
            _security = security;
        }

        public async Task StartAsync()
        {
            var factory = new MqttFactory();
            _mqttClient = factory.CreateMqttClient();

            string lwtTopic = $"vneid/{_kioskId}/telemetry";
            string lwtPayload = JsonSerializer.Serialize(new
            {
                status = "OFFLINE",
                kiosk_id = _kioskId,
                timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            });

            var options = new MqttClientOptionsBuilder()
                .WithTcpServer(_brokerHost, _brokerPort)
                .WithTls(new MqttClientOptionsBuilderTlsParameters
                {
                    UseTls = true,
                    IgnoreCertificateChainErrors = true,
                    IgnoreCertificateRevocationErrors = true,
                    AllowUntrustedCertificates = true
                })
                .WithClientId($"kiosk_backend_{_kioskId}")
                .WithCredentials(_username, _password)
                .WithKeepAlivePeriod(TimeSpan.FromSeconds(30))
                .WithCleanSession(true)
                .WithWillTopic(lwtTopic)
                .WithWillPayload(Encoding.UTF8.GetBytes(lwtPayload))
                .WithWillQualityOfServiceLevel(MQTTnet.Protocol.MqttQualityOfServiceLevel.AtMostOnce)
                .WithWillRetain(true)
                .Build();

            _mqttClient.ApplicationMessageReceivedAsync += HandleIncomingMessageAsync;

            _mqttClient.DisconnectedAsync += async e =>
            {
                Console.WriteLine($"[MQTT Disconnected] Reason: {e.Reason}. Reconnecting in 3s...");
                await Task.Delay(3000);
                try
                {
                    if (!_mqttClient.IsConnected)
                    {
                        await _mqttClient.ConnectAsync(options);
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[MQTT Reconnect Error] {ex.Message}");
                }
            };

            Console.WriteLine($"[MQTT] Connecting to EMQX Cloud ({_brokerHost}:{_brokerPort})...");
            await _mqttClient.ConnectAsync(options);
            Console.WriteLine("[MQTT] Connected to EMQX Cloud successfully!");

            // Subscribe to print requests: kiosk/{kiosk_id}/print/request & vneid fallback
            string printRequestTopic = $"kiosk/{_kioskId}/print/request";
            await _mqttClient.SubscribeAsync(printRequestTopic, MQTTnet.Protocol.MqttQualityOfServiceLevel.AtLeastOnce);
            await _mqttClient.SubscribeAsync($"vneid/{_kioskId}/print/request", MQTTnet.Protocol.MqttQualityOfServiceLevel.AtLeastOnce);
            Console.WriteLine($"[MQTT Subscribed] {printRequestTopic}");

            // Send initial online telemetry
            await SendTelemetryHeartbeatAsync("ONLINE");

            // Setup periodic telemetry heartbeat (every 30s)
            _heartbeatTimer = new Timer(async _ =>
            {
                if (_mqttClient != null && _mqttClient.IsConnected)
                {
                    await SendTelemetryHeartbeatAsync("ONLINE");
                }
            }, null, TimeSpan.FromSeconds(30), TimeSpan.FromSeconds(30));
        }

        public async Task PublishActiveDossierAsync(DossierPayload dossier)
        {
            lock (_dossierLock)
            {
                _activeDossier = dossier;
            }

            if (_mqttClient == null || !_mqttClient.IsConnected)
            {
                Console.WriteLine("[MQTT] Client offline, cannot publish dossier session.");
                return;
            }

            string sessionTopic = $"vneid/{_kioskId}/session/current";
            string payloadJson = JsonSerializer.Serialize(dossier);

            var message = new MqttApplicationMessageBuilder()
                .WithTopic(sessionTopic)
                .WithPayload(payloadJson)
                .WithQualityOfServiceLevel(MQTTnet.Protocol.MqttQualityOfServiceLevel.AtLeastOnce)
                .WithRetainFlag(true)
                .Build();

            await _mqttClient.PublishAsync(message);
            Console.WriteLine($"[MQTT OUT] Synced Dossier to Cloud Topic: {sessionTopic}");
        }

        private async Task HandleIncomingMessageAsync(MqttApplicationMessageReceivedEventArgs e)
        {
            string topic = e.ApplicationMessage.Topic;
            string payload = Encoding.UTF8.GetString(e.ApplicationMessage.PayloadSegment);
            Console.WriteLine($"[MQTT IN] Topic: {topic}");

            if (topic == $"vneid/{_kioskId}/print/request")
            {
                await ProcessPrintRequestAsync(payload);
            }
        }

        private async Task ProcessPrintRequestAsync(string payloadJson)
        {
            var sw = Stopwatch.StartNew();
            PrintRequestMessage? req = null;
            try
            {
                req = JsonSerializer.Deserialize<PrintRequestMessage>(payloadJson);
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[Security Alert] Malformed print request: {ex.Message}");
                return;
            }

            if (req == null || string.IsNullOrWhiteSpace(req.ReqId))
            {
                return;
            }

            Console.WriteLine($"[Print Request] req_id={req.ReqId}, dossier={req.DossierCode}");

            // 1. Anti-Replay Idempotency Ring-Buffer Filter
            bool isFresh = _security.CheckAndRegisterNonce(req.ReqId);
            if (!isFresh)
            {
                Console.WriteLine($"[Anti-Replay BLOCKED] Duplicate req_id detected: {req.ReqId}");
                await SendPrintResponseAsync(req.ReqId, "DUPLICATE_REJECTED", sw.ElapsedMilliseconds, "Duplicate print request was ignored.");
                return;
            }

            // 2. Sliding Window Verification (< 60s)
            bool isTimeValid = _security.ValidateSlidingWindow(req.ClientTimestamp);
            if (!isTimeValid)
            {
                Console.WriteLine($"[Security BLOCKED] Timestamp out of sliding window: {req.ClientTimestamp}");
                await SendPrintResponseAsync(req.ReqId, "EXPIRED_TIMESTAMP", sw.ElapsedMilliseconds, "Request timestamp expired.");
                return;
            }

            // 3. HMAC-SHA256 Token Signature Verification
            if (req.Auth == null || !_security.ValidateHmac(_kioskId, req.Auth.Ts, req.Auth.Nonce, req.Auth.Sig))
            {
                Console.WriteLine($"[Security BLOCKED] Invalid HMAC-SHA256 signature for kiosk: {_kioskId}");
                await SendPrintResponseAsync(req.ReqId, "INVALID_SIGNATURE", sw.ElapsedMilliseconds, "HMAC signature mismatch.");
                return;
            }

            // 4. Retrieve Active Dossier
            DossierPayload? dossierToPrint;
            lock (_dossierLock)
            {
                dossierToPrint = _activeDossier;
            }

            if (dossierToPrint == null || string.IsNullOrWhiteSpace(dossierToPrint.DossierCode))
            {
                dossierToPrint = new DossierPayload
                {
                    DossierCode = req.DossierCode,
                    CitizenName = "NGƯỜI DÂN",
                    Cccd = "000000000000",
                    Phone = "",
                    Agency = _agency
                };
            }

            // 5. Trigger Physical RAW ESC/POS Thermal Print
            bool printed = _printer.PrintReceiptTicket(dossierToPrint, _stationName, _agency);
            sw.Stop();

            if (printed)
            {
                Console.WriteLine($"[Printer SUCCESS] Ticket printed in {sw.ElapsedMilliseconds}ms!");
                await SendPrintResponseAsync(req.ReqId, "SUCCESS", sw.ElapsedMilliseconds, null);

                // Clear current session topic on broker
                await ClearCurrentSessionAsync();
            }
            else
            {
                Console.WriteLine("[Printer FAILED] Could not send RAW bytes to printer.");
                await SendPrintResponseAsync(req.ReqId, "PRINT_ERROR", sw.ElapsedMilliseconds, "Printer hardware communication failure.");
            }
        }

        private async Task SendPrintResponseAsync(string reqId, string status, long latencyMs, string? errorMsg)
        {
            if (_mqttClient == null || !_mqttClient.IsConnected) return;

            string respTopic = $"vneid/{_kioskId}/print/response";
            var resp = new PrintResponseMessage
            {
                ReqId = reqId,
                KioskId = _kioskId,
                Status = status,
                LatencyMs = latencyMs,
                ErrorMsg = errorMsg,
                Timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            };

            var message = new MqttApplicationMessageBuilder()
                .WithTopic(respTopic)
                .WithPayload(JsonSerializer.Serialize(resp))
                .WithQualityOfServiceLevel(MQTTnet.Protocol.MqttQualityOfServiceLevel.AtLeastOnce)
                .WithRetainFlag(false)
                .Build();

            await _mqttClient.PublishAsync(message);
        }

        private async Task ClearCurrentSessionAsync()
        {
            if (_mqttClient == null || !_mqttClient.IsConnected) return;
            string sessionTopic = $"vneid/{_kioskId}/session/current";

            var message = new MqttApplicationMessageBuilder()
                .WithTopic(sessionTopic)
                .WithPayload(Array.Empty<byte>())
                .WithQualityOfServiceLevel(MQTTnet.Protocol.MqttQualityOfServiceLevel.AtLeastOnce)
                .WithRetainFlag(true)
                .Build();

            await _mqttClient.PublishAsync(message);
        }

        private async Task SendTelemetryHeartbeatAsync(string status)
        {
            if (_mqttClient == null || !_mqttClient.IsConnected) return;

            string topic = $"vneid/{_kioskId}/telemetry";
            var payload = new
            {
                kiosk_id = _kioskId,
                status = status,
                station_name = _stationName,
                paper_status = "OK",
                latency_ms = 35,
                timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            };

            var message = new MqttApplicationMessageBuilder()
                .WithTopic(topic)
                .WithPayload(JsonSerializer.Serialize(payload))
                .WithQualityOfServiceLevel(MQTTnet.Protocol.MqttQualityOfServiceLevel.AtMostOnce)
                .WithRetainFlag(true)
                .Build();

            await _mqttClient.PublishAsync(message);
        }
    }
}
