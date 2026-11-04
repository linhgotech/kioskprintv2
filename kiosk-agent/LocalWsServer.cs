/**
 * VNeID AutoTicket Enterprise v2 - Local WebSocket Ingestion Server
 * Listens on ws://127.0.0.1:8765 for JSON events emitted by the Browser Extension Scraper
 * Built with native .NET HttpListener and System.Net.WebSockets
 * Author: AGENT 6 (Windows Edge Developer)
 */

using System;
using System.IO;
using System.Net;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace VNeID.KioskAgent
{
    public class DossierPayload
    {
        [JsonPropertyName("type")]
        public string? Type { get; set; }

        [JsonPropertyName("dossier_code")]
        public string DossierCode { get; set; } = string.Empty;

        [JsonPropertyName("citizen_name")]
        public string CitizenName { get; set; } = string.Empty;

        [JsonPropertyName("cccd")]
        public string Cccd { get; set; } = string.Empty;

        [JsonPropertyName("phone")]
        public string Phone { get; set; } = string.Empty;

        [JsonPropertyName("agency")]
        public string Agency { get; set; } = string.Empty;

        [JsonPropertyName("timestamp")]
        public long Timestamp { get; set; }

        /// <summary>
        /// Forcibly clears in-memory string properties after print execution
        /// </summary>
        public void ZeroSensitiveFields()
        {
            CitizenName = string.Empty;
            Cccd = string.Empty;
            Phone = string.Empty;
        }
    }

    public class LocalWsServer
    {
        private readonly HttpListener _listener;
        private readonly int _port;
        private CancellationTokenSource? _cts;
        public event Func<DossierPayload, Task>? OnDossierReceived;

        public LocalWsServer(int port = 8765)
        {
            _port = port;
            _listener = new HttpListener();
            _listener.Prefixes.Add($"http://127.0.0.1:{_port}/");
        }

        public void Start()
        {
            _cts = new CancellationTokenSource();
            _listener.Start();
            Console.WriteLine($"[LocalWS] Ingestion server listening on ws://127.0.0.1:{_port}/");
            Task.Run(() => ListenLoopAsync(_cts.Token));
        }

        public void Stop()
        {
            _cts?.Cancel();
            _listener.Stop();
        }

        private async Task ListenLoopAsync(CancellationToken token)
        {
            while (!token.IsCancellationRequested && _listener.IsListening)
            {
                try
                {
                    var context = await _listener.GetContextAsync();
                    if (context.Request.IsWebSocketRequest)
                    {
                        _ = ProcessWebSocketSessionAsync(context, token);
                    }
                    else
                    {
                        // Health check response
                        context.Response.StatusCode = 200;
                        byte[] responseBytes = Encoding.UTF8.GetBytes("{\"status\":\"OK\",\"service\":\"VNeID_KioskAgent\"}");
                        context.Response.ContentType = "application/json";
                        context.Response.OutputStream.Write(responseBytes, 0, responseBytes.Length);
                        context.Response.Close();
                    }
                }
                catch (HttpListenerException) when (token.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"[LocalWS Listener Error] {ex.Message}");
                }
            }
        }

        private async Task ProcessWebSocketSessionAsync(HttpListenerContext context, CancellationToken token)
        {
            WebSocket? webSocket = null;
            try
            {
                var wsContext = await context.AcceptWebSocketAsync(subProtocol: null);
                webSocket = wsContext.WebSocket;
                Console.WriteLine("[LocalWS] Extension client connected.");

                var buffer = new byte[8192];
                while (webSocket.State == WebSocketState.Open && !token.IsCancellationRequested)
                {
                    using var ms = new MemoryStream();
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await webSocket.ReceiveAsync(new ArraySegment<byte>(buffer), token);
                        if (result.MessageType == WebSocketMessageType.Close)
                        {
                            await webSocket.CloseAsync(WebSocketCloseStatus.NormalClosure, "Closing", CancellationToken.None);
                            return;
                        }
                        ms.Write(buffer, 0, result.Count);
                    } while (!result.EndOfMessage);

                    ms.Seek(0, SeekOrigin.Begin);
                    string json = Encoding.UTF8.GetString(ms.ToArray());

                    var dossier = JsonSerializer.Deserialize<DossierPayload>(json);
                    if (dossier != null && !string.IsNullOrWhiteSpace(dossier.DossierCode))
                    {
                        Console.WriteLine($"[LocalWS IN] Dossier Detected: {dossier.DossierCode} for {dossier.CitizenName}");
                        if (OnDossierReceived != null)
                        {
                            await OnDossierReceived.Invoke(dossier);
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"[LocalWS Session Error] {ex.Message}");
            }
            finally
            {
                webSocket?.Dispose();
                Console.WriteLine("[LocalWS] Extension client disconnected.");
            }
        }
    }
}
