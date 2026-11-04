/**
 * VNeID AutoTicket Enterprise v2 - Windows Background Silent Agent
 * Headless entrypoint hosting Local WebSocket Ingestion Server,
 * EMQX Cloud MQTTS TLS connection, and Win32 RAW ESC/POS Hardware Spooler.
 * Author: AGENT 6 (Windows Edge Developer) & AGENT 1 (Project Manager)
 */

using System;
using System.IO;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace VNeID.KioskAgent
{
    public class KioskConfigRoot
    {
        public KioskConfig? KioskSettings { get; set; }
        public MqttConfig? Mqtt { get; set; }
        public PrinterConfig? Printer { get; set; }
        public LocalWsConfig? LocalWs { get; set; }
        public SecurityConfig? Security { get; set; }
    }

    public class KioskConfig
    {
        public string KioskId { get; set; } = "HN-HK-01";
        public string StationSecretKey { get; set; } = "SECRET_KEY_HN_HK_01_SECURE_982341";
        public string Agency { get; set; } = "Công an Phường Hàng Bài, Q. Hoàn Kiếm, TP. Hà Nội";
        public string StationName { get; set; } = "Kiosk 01 - Tiếp nhận Hồ sơ Dịch vụ công";
    }

    public class MqttConfig
    {
        public string BrokerHost { get; set; } = "y79b12d1.ala.eu-central-1.emqxsl.com";
        public int BrokerPort { get; set; } = 8883;
        public bool UseTls { get; set; } = true;
        public string Username { get; set; } = "kiosk_backend_user";
        public string Password { get; set; } = "EnterpriseMqtt2026!Secure";
        public int KeepAliveSec { get; set; } = 30;
    }

    public class PrinterConfig
    {
        public string PrinterName { get; set; } = "POS-80";
        public bool AutoCut { get; set; } = true;
        public bool BeepOnPrint { get; set; } = true;
    }

    public class LocalWsConfig
    {
        public string Host { get; set; } = "127.0.0.1";
        public int Port { get; set; } = 8765;
    }

    public class SecurityConfig
    {
        public int SlidingWindowSeconds { get; set; } = 60;
        public int RingBufferSize { get; set; } = 1024;
    }

    internal class Program
    {
        private static readonly ManualResetEvent _shutdownEvent = new ManualResetEvent(false);

        private static async Task Main(string[] args)
        {
            Console.WriteLine("==================================================================");
            Console.WriteLine("  VNeID AutoTicket Enterprise v2 - Windows Background Silent Agent");
            Console.WriteLine("  Architecture: Cloud IoT MQTTS + Win32 winspool.drv RAW Driver   ");
            Console.WriteLine("==================================================================");

            // 1. Load Configuration
            string configPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "appsettings.json");
            KioskConfigRoot config = LoadConfiguration(configPath);

            var kSettings = config.KioskSettings ?? new KioskConfig();
            var mSettings = config.Mqtt ?? new MqttConfig();
            var pSettings = config.Printer ?? new PrinterConfig();
            var wSettings = config.LocalWs ?? new LocalWsConfig();
            var sSettings = config.Security ?? new SecurityConfig();

            Console.WriteLine($"[Config] Kiosk ID:    {kSettings.KioskId}");
            Console.WriteLine($"[Config] Agency:      {kSettings.Agency}");
            Console.WriteLine($"[Config] Printer:     {pSettings.PrinterName} (AutoCut: {pSettings.AutoCut})");
            Console.WriteLine($"[Config] EMQX Broker: {mSettings.BrokerHost}:{mSettings.BrokerPort}");

            // 2. Initialize Hardware Printer Driver
            var printer = new EscPosPrinter(pSettings.PrinterName, pSettings.AutoCut, pSettings.BeepOnPrint);

            // 3. Initialize Cryptographic & Anti-Replay Validator
            var security = new SecurityValidator(kSettings.StationSecretKey, sSettings.SlidingWindowSeconds, sSettings.RingBufferSize);

            // 4. Initialize Local WebSocket Ingestion Server (ws://127.0.0.1:8765)
            var wsServer = new LocalWsServer(wSettings.Port);

            // 5. Initialize Cloud IoT MQTT Service
            var mqttService = new MqttService(
                kSettings.KioskId,
                kSettings.StationName,
                kSettings.Agency,
                mSettings.BrokerHost,
                mSettings.BrokerPort,
                mSettings.Username,
                mSettings.Password,
                printer,
                security
            );

            // 6. Bridge Pipeline: Extension DOM Scraper -> Cloud Session Sync
            wsServer.OnDossierReceived += async (dossier) =>
            {
                await mqttService.PublishActiveDossierAsync(dossier);
            };

            // Hook process shutdown signals
            Console.CancelKeyPress += (sender, eventArgs) =>
            {
                eventArgs.Cancel = true;
                _shutdownEvent.Set();
            };
            AppDomain.CurrentDomain.ProcessExit += (sender, eventArgs) =>
            {
                _shutdownEvent.Set();
            };

            // Start services
            try
            {
                wsServer.Start();
                await mqttService.StartAsync();
                Console.WriteLine("[Agent] System is fully operational and awaiting DOM events...");
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[Agent Critical Error] {ex.Message}");
            }

            // Keep alive headless background task
            _shutdownEvent.WaitOne();

            Console.WriteLine("[Agent] Terminating cleanly...");
            wsServer.Stop();
        }

        private static KioskConfigRoot LoadConfiguration(string filePath)
        {
            if (File.Exists(filePath))
            {
                try
                {
                    string json = File.ReadAllText(filePath);
                    var cfg = JsonSerializer.Deserialize<KioskConfigRoot>(json, new JsonSerializerOptions
                    {
                        PropertyNameCaseInsensitive = true
                    });
                    if (cfg != null) return cfg;
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[Config Load Warning] Error reading {filePath}: {ex.Message}. Using defaults.");
                }
            }
            return new KioskConfigRoot();
        }
    }
}
