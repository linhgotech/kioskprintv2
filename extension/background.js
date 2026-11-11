/**
 * AutoTicket Enterprise v2 - Extension Background Service Worker
 * Dual-Channel Bridge:
 * Channel 1: Direct EMQX Cloud IoT (WSS 8084) Broadcast (Immediate sync to citizen phone)
 * Channel 2: Localhost Win32 Agent Bridge (http://127.0.0.1:8765) for USB Thermal Printing
 */

const LOCAL_AGENT_HTTP = 'http://127.0.0.1:8765';
const LOCAL_AGENT_WS = 'ws://127.0.0.1:8765';

const EMQX_CONFIG = {
  host: 'y79b12d1.ala.eu-central-1.emqxsl.com',
  port: 8084,
  user: 'kiosk_backend_user',
  pass: 'DF6C4483BB7327C287@Ki',
  kiosk_id: 'CT-CATPCT-9A'
};

let isAgentOnline = false;
let isCloudConnected = false;
let lastKnownDossier = null;
let wsCloud = null;
const pendingCloudQueue = [];

function encodeRemainingLength(length) {
  const bytes = [];
  do {
    let digit = length % 128;
    length = Math.floor(length / 128);
    if (length > 0) digit |= 0x80;
    bytes.push(digit);
  } while (length > 0);
  return new Uint8Array(bytes);
}

// ========================================================
// 0. WORKING SCHEDULE CONFIGURATION (MON-FRI 7-11h, 13-17h)
// ========================================================
function isWorkingHours() {
  const now = new Date();
  const day = now.getDay(); // 0 is Sunday, 6 is Saturday
  if (day === 0 || day === 6) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  const morningStart = 7 * 60; // 07:00
  const morningEnd = 11 * 60;  // 11:00
  const afternoonStart = 13 * 60; // 13:00
  const afternoonEnd = 17 * 60;   // 17:00
  return (minutes >= morningStart && minutes < morningEnd) || (minutes >= afternoonStart && minutes < afternoonEnd);
}

// ========================================================
// 1. DIRECT EMQX CLOUD WSS CONNECTION (ZERO-AGENT SYNC)
// ========================================================
function connectEmqxCloud() {
  if (!isWorkingHours()) {
    if (wsCloud) {
      try { wsCloud.close(); } catch (e) {}
      wsCloud = null;
    }
    isCloudConnected = false;
    setTimeout(connectEmqxCloud, 15000);
    return;
  }

  const wssUrl = `wss://${EMQX_CONFIG.host}:${EMQX_CONFIG.port}/mqtt`;
  console.log('[Background SW] Connecting to EMQX Cloud WSS:', wssUrl);

  try {
    wsCloud = new WebSocket(wssUrl, ['mqtt']);
    wsCloud.binaryType = 'arraybuffer';

    wsCloud.onopen = () => {
      console.log('[Background SW] Connected to EMQX Cloud WSS! Authenticating...');
      sendMqttConnect();
    };

    wsCloud.onmessage = (event) => {
      handleCloudMessage(event.data);
    };

    wsCloud.onclose = () => {
      isCloudConnected = false;
      const delay = isWorkingHours() ? 3000 : 15000;
      setTimeout(connectEmqxCloud, delay);
    };

    wsCloud.onerror = (err) => {
      isCloudConnected = false;
    };
  } catch (e) {
    const delay = isWorkingHours() ? 4000 : 15000;
    setTimeout(connectEmqxCloud, delay);
  }
}

function encodeString(str) {
  const enc = new TextEncoder();
  const bytes = enc.encode(str);
  const len = new Uint8Array([bytes.length >> 8, bytes.length & 0xFF]);
  const res = new Uint8Array(2 + bytes.length);
  res.set(len, 0);
  res.set(bytes, 2);
  return res;
}

function sendMqttConnect() {
  const protoName = encodeString('MQTT');
  const protoLevel = new Uint8Array([0x04]);
  const connectFlags = new Uint8Array([0xC2]);
  const keepAlive = new Uint8Array([0x00, 0x1E]);
  const clientId = encodeString(`kiosk_sw_${EMQX_CONFIG.kiosk_id}_${Math.random().toString(16).substring(2, 6)}`);
  const username = encodeString(EMQX_CONFIG.user);
  const password = encodeString(EMQX_CONFIG.pass);

  const payloadLen = clientId.length + username.length + password.length;
  const varLen = protoName.length + protoLevel.length + connectFlags.length + keepAlive.length;
  const remLen = varLen + payloadLen;
  const remLenBytes = encodeRemainingLength(remLen);

  const packet = new Uint8Array(1 + remLenBytes.length + remLen);
  packet[0] = 0x10;
  packet.set(remLenBytes, 1);

  let offset = 1 + remLenBytes.length;
  packet.set(protoName, offset); offset += protoName.length;
  packet.set(protoLevel, offset); offset += protoLevel.length;
  packet.set(connectFlags, offset); offset += connectFlags.length;
  packet.set(keepAlive, offset); offset += keepAlive.length;
  packet.set(clientId, offset); offset += clientId.length;
  packet.set(username, offset); offset += username.length;
  packet.set(password, offset);

  if (wsCloud && wsCloud.readyState === WebSocket.OPEN) {
    wsCloud.send(packet);
  }
}

function sendMqttSubscribe(topic) {
  const packetId = new Uint8Array([0x00, 0x01]);
  const topicBuf = encodeString(topic);
  const qos = new Uint8Array([0x01]);

  const remLen = packetId.length + topicBuf.length + qos.length;
  const remLenBytes = encodeRemainingLength(remLen);

  const packet = new Uint8Array(1 + remLenBytes.length + remLen);
  packet[0] = 0x82;
  packet.set(remLenBytes, 1);

  let offset = 1 + remLenBytes.length;
  packet.set(packetId, offset); offset += packetId.length;
  packet.set(topicBuf, offset); offset += topicBuf.length;
  packet.set(qos, offset);

  if (wsCloud && wsCloud.readyState === WebSocket.OPEN) {
    wsCloud.send(packet);
    console.log('[Background SW] Subscribed to topic:', topic);
  }
}

function sendMqttPublish(topic, payloadStr, retain = false) {
  if (!isCloudConnected || !wsCloud || wsCloud.readyState !== WebSocket.OPEN) {
    pendingCloudQueue.push({ topic, payloadStr, retain });
    return;
  }

  const topicBuf = encodeString(topic);
  const enc = new TextEncoder();
  const dataBuf = enc.encode(payloadStr);
  const remLen = topicBuf.length + dataBuf.length;
  const remLenBytes = encodeRemainingLength(remLen);

  const firstByte = retain ? 0x31 : 0x30;
  const packet = new Uint8Array(1 + remLenBytes.length + remLen);
  packet[0] = firstByte;
  packet.set(remLenBytes, 1);
  packet.set(topicBuf, 1 + remLenBytes.length);
  packet.set(dataBuf, 1 + remLenBytes.length + topicBuf.length);

  wsCloud.send(packet);
  console.log(`[Background SW] Direct Cloud Publish: ${topic} (Length: ${remLen})`);
}

function handleCloudMessage(data) {
  try {
    let buf = data;
    if (buf instanceof Blob) {
      buf.arrayBuffer().then(b => handleCloudMessage(b));
      return;
    }
    const bytes = new Uint8Array(buf);
    if (!bytes || bytes.length === 0) return;
    const packetType = bytes[0] >> 4;

    // PINGRESP
    if (packetType === 13) {
      return;
    }

    // CONNACK
    if (packetType === 2 && bytes[3] === 0) {
      isCloudConnected = true;
      console.log('%c[Background SW] EMQX Cloud Broker Authenticated! (Direct Bridge Active)', 'color: #10b981; font-weight: bold;');

      // Subscribe to print requests to forward locally
      sendMqttSubscribe(`kiosk/${EMQX_CONFIG.kiosk_id}/print/request`);
      sendMqttSubscribe(`vneid/${EMQX_CONFIG.kiosk_id}/print/request`);

      // Subscribe to print responses to trigger automatic navigation back to list
      sendMqttSubscribe(`kiosk/${EMQX_CONFIG.kiosk_id}/print/response`);
      sendMqttSubscribe(`vneid/${EMQX_CONFIG.kiosk_id}/print/response`);

      // Flush pending queue
      while (pendingCloudQueue.length > 0) {
        const item = pendingCloudQueue.shift();
        sendMqttPublish(item.topic, item.payloadStr, item.retain);
      }

      // If active dossier cached, broadcast immediately
      if (lastKnownDossier) {
        broadcastDossierToCloud(lastKnownDossier);
      }
    }

    // PUBLISH (Print request from citizen phone)
    if (packetType === 3) {
      let offset = 2;
      const topicLen = (bytes[offset] << 8) | bytes[offset + 1];
      offset += 2;
      const dec = new TextDecoder();
      const topic = dec.decode(bytes.subarray(offset, offset + topicLen));
      offset += topicLen;

      const qos = (bytes[0] & 0x06) >> 1;
      if (qos === 1) offset += 2;

      const payloadStr = dec.decode(bytes.subarray(offset));
      if (topic.includes('/print/request')) {
        console.log('[Background SW] Cloud Print Request Received -> Forwarding to Localhost Agent...');
        forwardPrintToLocalAgent(payloadStr).then(resData => {
          if (resData) {
            console.log('[Background SW] Local Agent Print Response via HTTP:', resData);
            // DUAL-CHANNEL REDUNDANCY: Publish print response back to Cloud MQTT immediately!
            sendMqttPublish(`kiosk/${EMQX_CONFIG.kiosk_id}/print/response`, JSON.stringify(resData), false);
            sendMqttPublish(`vneid/${EMQX_CONFIG.kiosk_id}/print/response`, JSON.stringify(resData), false);
          }
        });
      } else if (topic.includes('/print/response')) {
        console.log('[Background SW] Cloud Print Response Received:', payloadStr);
        try {
          const resp = JSON.parse(payloadStr);
          if (resp && (resp.status === 'SUCCESS' || resp.status === 'PRINTED')) {
            console.log('[Background SW] Print Success! Broadcasting PRINT_SUCCESS_NAVIGATE_BACK to active tabs...');
            chrome.tabs.query({}, (tabs) => {
              if (tabs && tabs.length > 0) {
                tabs.forEach(tab => {
                  chrome.tabs.sendMessage(tab.id, { type: 'PRINT_SUCCESS_NAVIGATE_BACK', payload: resp }, () => {
                    if (chrome.runtime.lastError) { /* ignore */ }
                  });
                });
              }
            });
          }
        } catch (e) { }
      }
    }
  } catch (e) {
    // ignore
  }
}

function broadcastDossierToCloud(dossier) {
  const str = JSON.stringify(dossier);
  sendMqttPublish(`kiosk/${EMQX_CONFIG.kiosk_id}/session/current`, str, true);
  sendMqttPublish(`vneid/${EMQX_CONFIG.kiosk_id}/session/current`, str, true);
}

// ========================================================
// 2. LOCAL AGENT BRIDGE (HTTP & WS)
// ========================================================
async function checkAgentHealth() {
  try {
    const res = await fetch(LOCAL_AGENT_HTTP, { method: 'GET', cache: 'no-store' });
    if (res.ok) {
      isAgentOnline = true;
      chrome.storage.local.set({ agentStatus: 'ONLINE', agentLastCheck: Date.now() });
      return true;
    }
  } catch (err) {
    isAgentOnline = false;
    chrome.storage.local.set({ agentStatus: 'OFFLINE', agentLastCheck: Date.now() });
  }
  return false;
}

async function forwardToLocalAgent(dossierPayload) {
  let ok = false;
  try {
    const resp = await fetch(LOCAL_AGENT_HTTP, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(dossierPayload)
    });
    if (resp.ok) ok = true;
  } catch (err) { }
  return ok;
}

async function forwardPrintToLocalAgent(printPayloadStr) {
  try {
    const res = await fetch(`${LOCAL_AGENT_HTTP}/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: printPayloadStr
    });
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (e) { }
  return null;
}

// ========================================================
// 3. RUNTIME MESSAGE ROUTING
// ========================================================
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'DOSSIER_DETECTED') {
    lastKnownDossier = message.payload;
    // 1. Broadcast directly to EMQX Cloud (Guarantees phone sync even without agent!)
    broadcastDossierToCloud(message.payload);

    // 2. Forward to Localhost Agent for hardware printing
    forwardToLocalAgent(message.payload).then(ok => {
      sendResponse({ status: 'DISPATCHED', directCloud: isCloudConnected, agent: ok });
    });
    return true;
  }

  if (message.type === 'CLEAR_SESSION') {
    lastKnownDossier = null;
    broadcastDossierToCloud({ status: 'SESSION_CLOSED', dossier_code: '' });
    sendResponse({ status: 'PURGED' });
    return true;
  }

  if (message.type === 'CHECK_AGENT') {
    checkAgentHealth().then(online => {
      sendResponse({ online, cloud: isCloudConnected, lastDossier: lastKnownDossier });
    });
    return true;
  }

  if (message.type === 'FORCE_SYNC') {
    if (lastKnownDossier) {
      broadcastDossierToCloud(lastKnownDossier);
      forwardToLocalAgent(lastKnownDossier);
      sendResponse({ success: true, dossier: lastKnownDossier });
    } else {
      sendResponse({ success: false, error: 'NO_DOSSIER' });
    }
    return true;
  }
});

// Periodic Health Ping & Auto Connect Cloud
setInterval(checkAgentHealth, 10000);
checkAgentHealth();
connectEmqxCloud();

// Periodic Working Hours Enforcement (Disconnects when outside office hours)
setInterval(() => {
  const working = isWorkingHours();
  if (working && (!wsCloud || wsCloud.readyState !== WebSocket.OPEN)) {
    connectEmqxCloud();
  } else if (!working && wsCloud) {
    try { wsCloud.close(); } catch (e) {}
    wsCloud = null;
    isCloudConnected = false;
    console.log('[Background SW] Ngoài giờ hành chính - Tự động ngắt Cloud MQTT để tiết kiệm session.');
  }
}, 10000);

// MQTT Keep-Alive Heartbeat (PINGREQ: 0xC0, 0x00) every 20s (Only during working hours)
setInterval(() => {
  if (!isWorkingHours()) {
    if (wsCloud) {
      try { wsCloud.close(); } catch (e) {}
      wsCloud = null;
    }
    isCloudConnected = false;
    return;
  }
  if (isCloudConnected && wsCloud && wsCloud.readyState === WebSocket.OPEN) {
    try {
      wsCloud.send(new Uint8Array([0xC0, 0x00]));
    } catch (e) { }
  }
}, 20000);
