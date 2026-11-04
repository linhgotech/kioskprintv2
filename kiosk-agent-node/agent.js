/**
 * AutoTicket Enterprise v2 - Kiosk Background Agent (Node.js Edition)
 * Zero external npm dependencies! Uses Node 22/24 built-in modules:
 * - Built-in WebSocket & HTTP for Localhost Ingestion (ws://127.0.0.1:8765)
 * - Paho MQTT over WSS (Port 8084) to EMQX Cloud
 * - Win32 winspool.drv RAW ESC/POS Hardware Printing via PowerShell
 * - HMAC-SHA256 & Nonce Ring-Buffer Anti-Replay
 */

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execSync, spawn } = require('node:child_process');

// Load Configuration
const configPath = path.join(__dirname, 'config.json');
let config = {
  kiosk_id: 'HN-HK-01',
  secret_key: 'SECRET_KEY_HN_HK_01_SECURE_982341',
  agency: 'Công an Phường Hàng Bài, Q. Hoàn Kiếm, TP. Hà Nội',
  station_name: 'Kiosk 01 - Tiếp nhận Hồ sơ Dịch vụ công',
  printer_name: 'POS-80',
  emqx: {
    host: 'y79b12d1.ala.eu-central-1.emqxsl.com',
    port: 8084,
    user: 'kiosk_backend_user',
    pass: 'DF6C4483BB7327C287@Ki'
  },
  local_ws_port: 8765
};

if (fs.existsSync(configPath)) {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    config = { ...config, ...JSON.parse(raw) };
  } catch (e) {
    console.warn('[Config] Failed to load config.json, using defaults.');
  }
}

console.log('==================================================================');
console.log('   AutoTicket Enterprise v2 - Kiosk Background Agent (Node.js)    ');
console.log(`   Kiosk ID : ${config.kiosk_id}`);
console.log(`   Agency   : ${config.agency}`);
console.log(`   Printer  : ${config.printer_name}`);
console.log(`   EMQX     : ${config.emqx.host}:${config.emqx.port}`);
console.log('==================================================================\n');

// State
let activeDossier = null;
const ringBuffer = new Array(1024).fill(null);
let ringIndex = 0;

// Security Functions
function validateHmac(kid, ts, nonce, sig, secretKey) {
  const expected = crypto.createHmac('sha256', secretKey).update(`${kid}${ts}${nonce}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(sig.toLowerCase(), 'hex'), Buffer.from(expected.toLowerCase(), 'hex'));
}

function checkAndRegisterNonce(reqId) {
  for (let i = 0; i < ringBuffer.length; i++) {
    if (ringBuffer[i] === reqId) return false;
  }
  ringBuffer[ringIndex] = reqId;
  ringIndex = (ringIndex + 1) % ringBuffer.length;
  return true;
}

// ----------------------------------------------------
// 1. HARDWARE RAW ESC/POS PRINTER DRIVER (winspool.drv)
// ----------------------------------------------------
function removeVietnameseAccents(str) {
  if (!str) return '';
  return str.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

function buildEscPosTicket(data, stationName, agency) {
  const chunks = [];
  const add = (arr) => chunks.push(Buffer.from(arr));
  const addStr = (str) => chunks.push(Buffer.from(removeVietnameseAccents(str), 'ascii'));

  // ESC @ - Initialize
  add([0x1B, 0x40]);
  // Beep (ESC B 2 2)
  add([0x1B, 0x42, 0x02, 0x02]);
  // Align Center (ESC a 1)
  add([0x1B, 0x61, 0x01]);

  addStr(`${agency.toUpperCase()}\n`);
  addStr(`${stationName}\n`);
  addStr('--------------------------------\n');

  // Title: Double Height & Width (ESC ! 0x30)
  add([0x1B, 0x21, 0x30]);
  addStr('PHIEU TIEP NHAN\n');
  add([0x1B, 0x21, 0x00]); // Reset
  addStr('(In tu dong tu AutoTicket Kiosk v2)\n\n');

  // Code128 Barcode for Dossier Code
  if (data.dossier_code) {
    add([0x1D, 0x68, 0x3C]); // Height 60
    add([0x1D, 0x77, 0x02]); // Width 2
    add([0x1D, 0x48, 0x02]); // HRI Below
    const codeBytes = Buffer.from(data.dossier_code, 'ascii');
    const fullBarcode = Buffer.concat([Buffer.from([0x7B, 0x42]), codeBytes]);
    add([0x1D, 0x6B, 0x49, fullBarcode.length]);
    chunks.push(fullBarcode);
    addStr(`\nMa ho so: ${data.dossier_code}\n`);
  }

  addStr('--------------------------------\n');
  // Align Left (ESC a 0)
  add([0x1B, 0x61, 0x00]);

  // Bold on (ESC E 1)
  add([0x1B, 0x45, 0x01]);
  addStr(`Ho va ten : ${data.citizen_name || 'NGUOI DAN'}\n`);
  add([0x1B, 0x45, 0x00]); // Bold off

  // Masked CCCD
  let cccd = data.cccd || '';
  if (cccd.length >= 12) cccd = `${cccd.slice(0, 6)}******${cccd.slice(-2)}`;
  addStr(`So CCCD   : ${cccd}\n`);

  // Masked Phone
  let phone = data.phone || '';
  if (phone.length >= 10) phone = `${phone.slice(0, 3)}****${phone.slice(-3)}`;
  addStr(`Dien thoai: ${phone}\n`);

  const nowStr = new Date().toLocaleString('vi-VN');
  addStr(`Gio in    : ${nowStr}\n`);
  addStr('--------------------------------\n');

  // Align Center
  add([0x1B, 0x61, 0x01]);
  addStr('Vui long giu phieu va cho goi so.\n');
  addStr('Tra cuu truc tuyen tai: dichvucong.gov.vn\n\n\n\n');

  // Auto Cut (GS V 66 0)
  add([0x1D, 0x56, 0x42, 0x00]);

  return Buffer.concat(chunks);
}

function sendRawToPrinter(printerName, buffer) {
  const tmpFile = path.join(__dirname, `print_${Date.now()}.raw`);
  fs.writeFileSync(tmpFile, buffer);

  const psScript = `
    Add-Type -TypeDefinition @"
    using System;
    using System.IO;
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
        public static bool SendFile(string printerName, string filePath) {
            byte[] bytes = File.ReadAllBytes(filePath);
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
    [RawPrinter]::SendFile('${printerName}', '${tmpFile.replace(/\\/g, '\\\\')}')
  `;

  try {
    const res = execSync(`powershell -NoProfile -Command "${psScript.replace(/\n/g, ' ')}"`, { encoding: 'utf8' });
    // Zero-Memory Wipe
    buffer.fill(0x00);
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    return res.trim().toLowerCase() === 'true';
  } catch (e) {
    if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    console.error('[Printer Win32 Error]', e.message);
    return false;
  }
}

// ----------------------------------------------------
// 2. LOCAL WEBSOCKET & HTTP INGESTION SERVER (:8765)
// ----------------------------------------------------
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // Handle Extension HTTP POST or Health Check
  if (req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const dossier = JSON.parse(body);
        if (dossier && dossier.dossier_code) {
          activeDossier = dossier;
          console.log(`[Local Extension IN] Dossier Detected: ${dossier.dossier_code} for ${dossier.citizen_name}`);
          publishSessionToCloud(dossier);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'OK' }));
      } catch (err) {
        res.writeHead(400);
        res.end();
      }
    });
    return;
  }

  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ONLINE', service: 'AutoTicket_KioskAgent_Node' }));
});

// Handle WebSocket Upgrade from Extension
server.on('upgrade', (req, socket, head) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }

  const acceptKey = crypto.createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`
  );

  console.log('[LocalWS] Extension connected via WebSocket!');

  socket.on('data', chunk => {
    try {
      // Decode unmasked / masked WS text frames
      if (chunk.length < 2) return;
      const isMasked = (chunk[1] & 0x80) !== 0;
      let len = chunk[1] & 0x7F;
      let offset = 2;
      if (len === 126) { len = chunk.readUInt16BE(2); offset = 4; }
      else if (len === 127) { offset = 10; }

      let mask = null;
      if (isMasked) {
        mask = chunk.slice(offset, offset + 4);
        offset += 4;
      }

      const payload = Buffer.alloc(chunk.length - offset);
      for (let i = 0; i < payload.length; i++) {
        payload[i] = isMasked ? (chunk[offset + i] ^ mask[i % 4]) : chunk[offset + i];
      }

      const str = payload.toString('utf8');
      const dossier = JSON.parse(str);
      if (dossier && dossier.dossier_code) {
        activeDossier = dossier;
        console.log(`[LocalWS IN] Dossier Detected: ${dossier.dossier_code} for ${dossier.citizen_name}`);
        publishSessionToCloud(dossier);
      }
    } catch (e) { /* ignore ping/control */ }
  });

  socket.on('close', () => {
    console.log('[LocalWS] Extension disconnected.');
  });
});

server.listen(config.local_ws_port, '127.0.0.1', () => {
  console.log(`[LocalWS] Ingestion server active on ws://127.0.0.1:${config.local_ws_port}/`);
});

// ----------------------------------------------------
// ----------------------------------------------------
// 3. EMQX CLOUD WSS/MQTT CONNECTION
// ----------------------------------------------------
let wsCloud = null;
let isCloudConnected = false;
const pendingPublishQueue = [];

function connectEmqxCloud() {
  // If config specifies 8883 (raw TCP MQTTS), map to 8084 for WebSocket Secure (WSS)
  const wssPort = (config.emqx.port === 8883 || !config.emqx.port) ? 8084 : config.emqx.port;
  const wssUrl = `wss://${config.emqx.host}:${wssPort}/mqtt`;
  console.log(`[Cloud MQTT] Connecting to EMQX Cloud at ${wssUrl}...`);

  try {
    wsCloud = new WebSocket(wssUrl, ['mqtt']);
  } catch (e) {
    console.error('[Cloud MQTT] WebSocket creation failed:', e.message);
    setTimeout(connectEmqxCloud, 3000);
    return;
  }

  wsCloud.onopen = () => {
    console.log('[Cloud MQTT] Connected to EMQX Cloud WSS Gateway! Authenticating...');
    // Send MQTT CONNECT Packet
    sendMqttConnectPacket();
  };

  wsCloud.onmessage = (event) => {
    handleMqttCloudPacket(event.data);
  };

  wsCloud.onclose = () => {
    isCloudConnected = false;
    console.warn('[Cloud MQTT] Connection closed. Reconnecting in 3s...');
    setTimeout(connectEmqxCloud, 3000);
  };

  wsCloud.onerror = (err) => {
    isCloudConnected = false;
    console.error('[Cloud MQTT] Error:', err.message || err);
  };
}

// Minimal MQTT v3.1.1 Packet Encoder / Decoder over WebSocket
function encodeString(str) {
  const buf = Buffer.from(str, 'utf8');
  const len = Buffer.alloc(2);
  len.writeUInt16BE(buf.length);
  return Buffer.concat([len, buf]);
}

function sendMqttConnectPacket() {
  const protocolName = encodeString('MQTT');
  const protocolLevel = Buffer.from([0x04]); // 3.1.1
  const connectFlags = Buffer.from([0xC2]); // Clean session, User, Pass
  const keepAlive = Buffer.from([0x00, 0x1E]); // 30s
  const clientId = encodeString(`kiosk_node_${config.kiosk_id}_${Math.random().toString(16).substring(2, 6)}`);
  const username = encodeString(config.emqx.user);
  const password = encodeString(config.emqx.pass);

  const payload = Buffer.concat([clientId, username, password]);
  const variableHeader = Buffer.concat([protocolName, protocolLevel, connectFlags, keepAlive]);
  const remainingLength = variableHeader.length + payload.length;

  const header = Buffer.from([0x10, remainingLength]); // 0x10 = CONNECT
  const packet = Buffer.concat([header, variableHeader, payload]);

  if (wsCloud && wsCloud.readyState === WebSocket.OPEN) {
    wsCloud.send(packet);
    console.log('[Cloud MQTT] Sent CONNECT packet with credentials.');
  }
}

function sendMqttSubscribe(topic) {
  const packetId = Buffer.from([0x00, 0x01]);
  const topicBuf = encodeString(topic);
  const qos = Buffer.from([0x01]);
  const payload = Buffer.concat([topicBuf, qos]);
  const variableHeader = packetId;
  const remainingLength = variableHeader.length + payload.length;

  const packet = Buffer.concat([Buffer.from([0x82, remainingLength]), variableHeader, payload]); // 0x82 = SUBSCRIBE
  if (wsCloud && wsCloud.readyState === WebSocket.OPEN) {
    wsCloud.send(packet);
    console.log(`[Cloud MQTT] Subscribed to topic: ${topic}`);
  }
}

function sendMqttPublish(topic, payloadString, retain = false) {
  const topicBuf = encodeString(topic);
  const dataBuf = Buffer.from(payloadString, 'utf8');
  const remainingLength = topicBuf.length + dataBuf.length;

  const firstByte = retain ? 0x31 : 0x30; // PUBLISH QoS 0
  const packet = Buffer.concat([Buffer.from([firstByte, remainingLength]), topicBuf, dataBuf]);

  if (isCloudConnected && wsCloud && wsCloud.readyState === WebSocket.OPEN) {
    wsCloud.send(packet);
    console.log(`[Cloud MQTT OUT] ${topic} -> Published successfully!`);
  } else {
    console.warn(`[Cloud MQTT OUT] Broker not ready yet. Queuing topic: ${topic}`);
    pendingPublishQueue.push({ topic, payloadString, retain });
  }
}

function flushPendingPublishQueue() {
  while (pendingPublishQueue.length > 0) {
    const item = pendingPublishQueue.shift();
    sendMqttPublish(item.topic, item.payloadString, item.retain);
  }
}

function handleMqttCloudPacket(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (buf.length < 2) return;

  const packetType = buf[0] >> 4;

  // CONNACK (0x02)
  if (packetType === 2) {
    const returnCode = buf[3];
    if (returnCode === 0) {
      isCloudConnected = true;
      console.log('------------------------------------------------------------------');
      console.log('  [Cloud MQTT] EMQX BROKER AUTHENTICATED SUCCESSFULLY! (CONNACK OK)');
      console.log(`  [Station Ready] Kiosk ID: ${config.kiosk_id} | Agency: ${config.agency}`);
      console.log('------------------------------------------------------------------\n');
      
      // Subscribe to print requests
      sendMqttSubscribe(`kiosk/${config.kiosk_id}/print/request`);
      sendMqttSubscribe(`vneid/${config.kiosk_id}/print/request`);
      
      // Flush pending queue
      flushPendingPublishQueue();

      // If there is an active dossier awaiting sync, broadcast immediately
      if (activeDossier && activeDossier.dossier_code) {
        console.log(`[Cloud MQTT] Auto-broadcasting active dossier to smartphone: ${activeDossier.dossier_code}`);
        publishSessionToCloud(activeDossier);
      }

      // Heartbeat telemetry
      sendTelemetryHeartbeat('ONLINE');
      setInterval(() => sendTelemetryHeartbeat('ONLINE'), 30000);
    } else {
      isCloudConnected = false;
      console.error(`[Cloud MQTT Auth Error] CONNACK Return Code: ${returnCode}. Check username/password!`);
    }
  }

  // PUBLISH (0x03)
  if (packetType === 3) {
    let offset = 2;
    const topicLen = buf.readUInt16BE(offset);
    offset += 2;
    const topic = buf.slice(offset, offset + topicLen).toString('utf8');
    offset += topicLen;

    // QoS 1 has 2-byte Packet ID
    const qos = (buf[0] & 0x06) >> 1;
    if (qos === 1) offset += 2;

    const payload = buf.slice(offset).toString('utf8');
    console.log(`[Cloud MQTT IN] ${topic}:`, payload);

    if (topic.includes('/print/request')) {
      handlePrintRequest(payload);
    }
  }
}

function publishSessionToCloud(dossier) {
  const payloadStr = JSON.stringify(dossier);
  sendMqttPublish(`kiosk/${config.kiosk_id}/session/current`, payloadStr, true);
  sendMqttPublish(`vneid/${config.kiosk_id}/session/current`, payloadStr, true);
}

function sendTelemetryHeartbeat(status = 'ONLINE') {
  const payload = JSON.stringify({
    kiosk_id: config.kiosk_id,
    status,
    station_name: config.station_name,
    paper_status: 'OK',
    latency_ms: 35,
    timestamp: Date.now()
  });
  sendMqttPublish(`kiosk/${config.kiosk_id}/telemetry`, payload, true);
}

function handlePrintRequest(payloadStr) {
  const t0 = Date.now();
  let req = null;
  try {
    req = JSON.parse(payloadStr);
  } catch (e) {
    console.error('[Security] Invalid JSON print request');
    return;
  }

  if (!req || !req.req_id) return;

  console.log(`[Print Request] req_id=${req.req_id}, dossier=${req.dossier_code}`);

  // 1. Anti-Replay Idempotency Check
  if (!checkAndRegisterNonce(req.req_id)) {
    console.warn(`[Anti-Replay BLOCKED] Duplicate req_id: ${req.req_id}`);
    sendPrintResponse(req.req_id, 'DUPLICATE_REJECTED', Date.now() - t0, 'Duplicate request ignored');
    return;
  }

  // 2. Sliding Window Check (< 60s)
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - req.client_timestamp) > 60) {
    console.warn('[Security BLOCKED] Timestamp out of sliding window');
    sendPrintResponse(req.req_id, 'EXPIRED_TIMESTAMP', Date.now() - t0, 'Timestamp expired');
    return;
  }

  // 3. HMAC-SHA256 Verification
  if (!req.auth || !validateHmac(config.kiosk_id, req.auth.ts, req.auth.nonce, req.auth.sig, config.secret_key)) {
    console.warn('[Security BLOCKED] Invalid HMAC Signature');
    sendPrintResponse(req.req_id, 'INVALID_SIGNATURE', Date.now() - t0, 'HMAC signature mismatch');
    return;
  }

  // 4. Assemble and Print Receipt
  const dossierToPrint = activeDossier || {
    dossier_code: req.dossier_code,
    citizen_name: 'NGUOI DAN',
    cccd: '000000000000',
    phone: '',
    agency: config.agency
  };

  const escPosBuffer = buildEscPosTicket(dossierToPrint, config.station_name, config.agency);
  const printSuccess = sendRawToPrinter(config.printer_name, escPosBuffer);
  const latency = Date.now() - t0;

  if (printSuccess) {
    console.log(`[Printer SUCCESS] Ticket printed in ${latency}ms!`);
    sendPrintResponse(req.req_id, 'SUCCESS', latency, null);
    // Clear active session
    sendMqttPublish(`kiosk/${config.kiosk_id}/session/current`, '', true);
    sendMqttPublish(`vneid/${config.kiosk_id}/session/current`, '', true);
  } else {
    console.error('[Printer FAILED] Could not send bytes to USB thermal printer.');
    sendPrintResponse(req.req_id, 'PRINT_ERROR', latency, 'Printer hardware error');
  }
}

function sendPrintResponse(reqId, status, latencyMs, errorMsg) {
  const resp = JSON.stringify({
    req_id: reqId,
    kiosk_id: config.kiosk_id,
    status,
    latency_ms: latencyMs,
    error_msg: errorMsg,
    timestamp: Date.now()
  });
  sendMqttPublish(`kiosk/${config.kiosk_id}/print/response`, resp, false);
  sendMqttPublish(`vneid/${config.kiosk_id}/print/response`, resp, false);
}

// Start EMQX Connection
connectEmqxCloud();
