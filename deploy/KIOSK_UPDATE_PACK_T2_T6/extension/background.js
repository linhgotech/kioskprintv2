/**
 * AutoTicket Enterprise v2 - Protected Extension Core
 * (C) Tan Hung Phat - All Rights Reserved.
 */
const _0x1b9f = ["VUpLMHsSEQ5ydhMOEXBvDAQHd3cI","Sk0Fb24MDAhucRMOEXF7BQkJdQ==","RAkGInAPWg5uIFFfESU0EF1aLjVPX1NtcBNbUjE5TlIRIy5Q","VldQMypiXF4jKlhQWx80TltN","eXgJA3UJBgwCAwoNDXcCDwYIAApU","fmoSAwBpbnwUbAR/","ZnxeIypaTFA1L1kebBccHX1QLi9YXUspL1oeSy9heHNuGGF+UlA1JR1pbBN7","UE9LNA==","XExNIThfS1kmJE8=","ZnxeIypaTFA1L1kebBccHX1QLi9YXUslJR1KUGAEcG9nYAJRUUokYWptbGFhfEtLKCRTSlYjIElXUSdvExA=","cG9rFA==","ZnxeIypaTFA1L1kebBccHW1KIjJeTFYiJFkeSy9hSVFPKSIH","GF1kAiBeVVgyLkhQW2ASamMfBQxsZh8DLVJLW2ADT1FUJTMdf0o0KVhQSykiXEpaJGAdFnspM1hdS2ADT1dbJyQdf1w0KEtbFg==","XlFTLzMHHhxxcV8HB3F6HVhQLjUQSVopJlVKBWAjUlJbew==","Ek5NKS9JEU0lMEhbTDQ=","ZnxeIypaTFA1L1kebBccHX1TLzRZHm8yKFNKHxIkTEtaMzUdbFojJFRIWiRhEAAfBi5PSV4yJVRQWGA1Uh5zLyJcUlcvMkkefickU0oRbm8=","ZnxeIypaTFA1L1kebBccHXJQIyBRHn4nJFNKHxAzVFBLYBNYTU8vL05bHzYoXB53FBVtBA==","Ek5NKS9JEU0lMk1RUTMk","ZnxeIypaTFA1L1kebBccHX1TLzRZHm8yKFNKHxIkTk5QLjJYHm0lIlhXSSUlBw==","bmt8AwRubQ==","bWx2DhV4eg==","ZnxeIypaTFA1L1kebBccHW5NKS9JHmw1Il5bTDNgHXxNLyBZXV4zNVRQWGARb3dxFB5ua3wDBG5tYA4Aa3d4ARV4YX0BAnYeSy9hXF1LKTdYHkshI04QEW4=","bWx2DhVibWoDAnhtbB8PfGh2BwBpe2ACAH51","entr","U1ESMzVSTFo=","cnBzCQ94","cnh5DAhzew==","bXFsFA==","flFRNCRTShIUOE1b","XE5PLCheX0spLlMRVTMuUw==","eXFsEwh4bGAEBGl7fBQEeQ==","eXdsEABpfXcFBQ==","fnJ6ARNibXoTEnRxcQ==","bntsEwhycGADDXJtegQ=","","bWttBwR5","fnZ6Awpif3gFD2k=","e3FtAwRibWYOAg==","c3FgBA5ubXYFEw==","ZnxeIypaTFA1L1kebBccHXBYL4KdVx8nKNyFomAp/p5RKGFeVvztL1UeEmAV3IWOYIWs34TZL1oeUSegh5FLYAJRUUokYXBvaxRh+a/e+8IdSlah+4JKHyso3IW4LWFOW0wzKFJQEQ=="];
const _0x4a12 = (function() {
  const _td = typeof TextDecoder === 'function' ? new TextDecoder('utf-8') : null;
  const _cache = {};
  return function(_idx) {
    if (_cache[_idx] !== undefined) return _cache[_idx];
    const _item = _0x1b9f[_idx];
    if (!_item) return '';
    const _raw = typeof atob === 'function' ? atob(_item) : Buffer.from(_item, 'base64').toString('binary');
    const _bytes = new Uint8Array(_raw.length);
    for (let _i = 0; _i < _raw.length; _i++) {
      _bytes[_i] = _raw.charCodeAt(_i) ^ (0x3d + (_i % 5));
    }
    const _out = _td ? _td.decode(_bytes) : Buffer.from(_bytes).toString('utf8');
    _cache[_idx] = _out;
    return _out;
  };
})();



const LOCAL_AGENT_HTTP = _0x4a12(0x0);
const LOCAL_AGENT_WS = _0x4a12(0x1);

const EMQX_CONFIG = {
  host: _0x4a12(0x2),
  port: 8084,
  user: _0x4a12(0x3),
  pass: _0x4a12(0x4),
  kiosk_id: _0x4a12(0x5)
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







function isWorkingHours() {
  const now = new Date();
  const day = now.getDay(); 

  if (day === 0 || day === 6) return false;
  const minutes = now.getHours() * 60 + now.getMinutes();
  const morningStart = 7 * 60; 

  const morningEnd = 11 * 60;  

  const afternoonStart = 13 * 60; 

  const afternoonEnd = 17 * 60;   

  return (minutes >= morningStart && minutes < morningEnd) || (minutes >= afternoonStart && minutes < afternoonEnd);
}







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
  console.log(_0x4a12(0x6), wssUrl);

  try {
    wsCloud = new WebSocket(wssUrl, [_0x4a12(0x7)]);
    wsCloud.binaryType = _0x4a12(0x8);

    wsCloud.onopen = () => {
      console.log(_0x4a12(0x9));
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
  const protoName = encodeString(_0x4a12(0xa));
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
    console.log(_0x4a12(0xb), topic);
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

    

    if (packetType === 13) {
      return;
    }

    

    if (packetType === 2 && bytes[3] === 0) {
      isCloudConnected = true;
      console.log(_0x4a12(0xc), _0x4a12(0xd));

      

      sendMqttSubscribe(`kiosk/${EMQX_CONFIG.kiosk_id}/print/request`);
      sendMqttSubscribe(`vneid/${EMQX_CONFIG.kiosk_id}/print/request`);

      

      sendMqttSubscribe(`kiosk/${EMQX_CONFIG.kiosk_id}/print/response`);
      sendMqttSubscribe(`vneid/${EMQX_CONFIG.kiosk_id}/print/response`);

      

      while (pendingCloudQueue.length > 0) {
        const item = pendingCloudQueue.shift();
        sendMqttPublish(item.topic, item.payloadStr, item.retain);
      }

      

      if (lastKnownDossier) {
        broadcastDossierToCloud(lastKnownDossier);
      }
    }

    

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
      if (topic.includes(_0x4a12(0xe))) {
        console.log(_0x4a12(0xf));
        forwardPrintToLocalAgent(payloadStr).then(resData => {
          if (resData) {
            console.log(_0x4a12(0x10), resData);
            

            sendMqttPublish(`kiosk/${EMQX_CONFIG.kiosk_id}/print/response`, JSON.stringify(resData), false);
            sendMqttPublish(`vneid/${EMQX_CONFIG.kiosk_id}/print/response`, JSON.stringify(resData), false);
          }
        });
      } else if (topic.includes(_0x4a12(0x11))) {
        console.log(_0x4a12(0x12), payloadStr);
        try {
          const resp = JSON.parse(payloadStr);
          if (resp && (resp.status === _0x4a12(0x13) || resp.status === _0x4a12(0x14))) {
            console.log(_0x4a12(0x15));
            chrome.tabs.query({}, (tabs) => {
              if (tabs && tabs.length > 0) {
                tabs.forEach(tab => {
                  chrome.tabs.sendMessage(tab.id, { type: _0x4a12(0x16), payload: resp }, () => {
                    if (chrome.runtime.lastError) { 
 }
                  });
                });
              }
            });
          }
        } catch (e) { }
      }
    }
  } catch (e) {
    

  }
}

function broadcastDossierToCloud(dossier) {
  const str = JSON.stringify(dossier);
  sendMqttPublish(`kiosk/${EMQX_CONFIG.kiosk_id}/session/current`, str, true);
  sendMqttPublish(`vneid/${EMQX_CONFIG.kiosk_id}/session/current`, str, true);
}







async function checkAgentHealth() {
  try {
    const res = await fetch(LOCAL_AGENT_HTTP, { method: _0x4a12(0x17), cache: _0x4a12(0x18) });
    if (res.ok) {
      isAgentOnline = true;
      chrome.storage.local.set({ agentStatus: _0x4a12(0x19), agentLastCheck: Date.now() });
      return true;
    }
  } catch (err) {
    isAgentOnline = false;
    chrome.storage.local.set({ agentStatus: _0x4a12(0x1a), agentLastCheck: Date.now() });
  }
  return false;
}

async function forwardToLocalAgent(dossierPayload) {
  let ok = false;
  try {
    const resp = await fetch(LOCAL_AGENT_HTTP, {
      method: _0x4a12(0x1b),
      headers: { [_0x4a12(0x1c)]: _0x4a12(0x1d) },
      body: JSON.stringify(dossierPayload)
    });
    if (resp.ok) ok = true;
  } catch (err) { }
  return ok;
}

async function forwardPrintToLocalAgent(printPayloadStr) {
  try {
    const res = await fetch(`${LOCAL_AGENT_HTTP}/print`, {
      method: _0x4a12(0x1b),
      headers: { [_0x4a12(0x1c)]: _0x4a12(0x1d) },
      body: printPayloadStr
    });
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (e) { }
  return null;
}







chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === _0x4a12(0x1e)) {
    lastKnownDossier = message.payload;
    

    broadcastDossierToCloud(message.payload);

    

    forwardToLocalAgent(message.payload).then(ok => {
      sendResponse({ status: _0x4a12(0x1f), directCloud: isCloudConnected, agent: ok });
    });
    return true;
  }

  if (message.type === _0x4a12(0x20)) {
    lastKnownDossier = null;
    broadcastDossierToCloud({ status: _0x4a12(0x21), dossier_code: _0x4a12(0x22) });
    sendResponse({ status: _0x4a12(0x23) });
    return true;
  }

  if (message.type === _0x4a12(0x24)) {
    checkAgentHealth().then(online => {
      sendResponse({ online, cloud: isCloudConnected, lastDossier: lastKnownDossier });
    });
    return true;
  }

  if (message.type === _0x4a12(0x25)) {
    if (lastKnownDossier) {
      broadcastDossierToCloud(lastKnownDossier);
      forwardToLocalAgent(lastKnownDossier);
      sendResponse({ success: true, dossier: lastKnownDossier });
    } else {
      sendResponse({ success: false, error: _0x4a12(0x26) });
    }
    return true;
  }
});



setInterval(checkAgentHealth, 10000);
checkAgentHealth();
connectEmqxCloud();



setInterval(() => {
  const working = isWorkingHours();
  if (working && (!wsCloud || wsCloud.readyState !== WebSocket.OPEN)) {
    connectEmqxCloud();
  } else if (!working && wsCloud) {
    try { wsCloud.close(); } catch (e) {}
    wsCloud = null;
    isCloudConnected = false;
    console.log(_0x4a12(0x27));
  }
}, 10000);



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
