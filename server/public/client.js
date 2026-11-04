/**
 * VNeID AutoTicket Enterprise v2 - Mobile Citizen WebClient
 * Handles: Signed URL verification, WSS MQTT connection to EMQX Cloud,
 * Real-time dossier binding, Idempotent print dispatching, and Haptic feedback.
 * Author: AGENT 5 (Front-End Core Developer) & AGENT 4 (Security Lead)
 */

(() => {
  'use strict';

  // --- Configuration & State ---
  const cfg = (window.VNEID_CONFIG && window.VNEID_CONFIG.EMQX) ? window.VNEID_CONFIG.EMQX : {};
  const EMQX_HOST = cfg.HOST || 'y79b12d1.ala.eu-central-1.emqxsl.com';
  const EMQX_WSS_PORT = cfg.PORT || 8084;
  const EMQX_PATH = cfg.PATH || '/mqtt';
  const EMQX_USER = (cfg.MOBILE_AUTH && cfg.MOBILE_AUTH.USERNAME) || 'mobile_web_user';
  const EMQX_PASS = (cfg.MOBILE_AUTH && cfg.MOBILE_AUTH.PASSWORD) || 'DFE595ADD90DF7B#kI';
  const SLIDING_WINDOW_SEC = 60; // Max allowed QR validity age

  const state = {
    kioskId: null,
    ts: null,
    nonce: null,
    sig: null,
    mqttClient: null,
    currentDossier: null,
    isPrinting: false,
    printStartTime: 0,
    currentReqId: null
  };

  // --- DOM Elements ---
  const el = {
    kioskBadge: document.getElementById('kioskBadge'),
    connStatusDot: document.getElementById('connStatusDot'),
    connStatusText: document.getElementById('connStatusText'),
    errorView: document.getElementById('errorView'),
    errorTitle: document.getElementById('errorTitle'),
    errorDesc: document.getElementById('errorDesc'),
    standbyView: document.getElementById('standbyView'),
    activeView: document.getElementById('activeView'),
    successView: document.getElementById('successView'),
    subscribedChannelText: document.getElementById('subscribedChannelText'),
    dossierCodeText: document.getElementById('dossierCodeText'),
    citizenNameText: document.getElementById('citizenNameText'),
    citizenCccdText: document.getElementById('citizenCccdText'),
    citizenPhoneText: document.getElementById('citizenPhoneText'),
    agencyNameText: document.getElementById('agencyNameText'),
    detectTimeText: document.getElementById('detectTimeText'),
    btnPrint: document.getElementById('btnPrint'),
    btnPrintLabel: document.getElementById('btnPrintLabel'),
    ackReqId: document.getElementById('ackReqId'),
    ackLatency: document.getElementById('ackLatency'),
    countdownTimer: document.getElementById('countdownTimer')
  };

  // --- Haptic Feedback ---
  function triggerHaptic(pattern = [30, 40, 30]) {
    if ('vibrate' in navigator) {
      try { navigator.vibrate(pattern); } catch (e) { /* ignore */ }
    }
  }

  // --- Parse & Validate URL Parameters ---
  function initSecurityCheck() {
    const params = new URLSearchParams(window.location.search);
    state.kioskId = params.get('kid');
    state.ts = params.get('ts');
    state.nonce = params.get('nonce');
    state.sig = params.get('sig');

    // Check parameter completeness
    if (!state.kioskId || !state.ts || !state.nonce || !state.sig) {
      showError(
        'Thiếu Tham Số Bảo Mật',
        'Đường dẫn không hợp lệ hoặc thiếu chữ ký bảo mật Kiosk. Vui lòng quét lại mã QR tại trạm.'
      );
      return false;
    }

    // Client-side Sliding Window Check
    const nowSec = Math.floor(Date.now() / 1000);
    const tokenSec = parseInt(state.ts, 10);
    if (isNaN(tokenSec) || Math.abs(nowSec - tokenSec) > SLIDING_WINDOW_SEC) {
      showError(
        'Mã QR Hết Hạn Hiệu Lực',
        `Mã QR chỉ có giá trị trong vòng ${SLIDING_WINDOW_SEC} giây để chống sao chép từ xa. Vui lòng quét lại mã QR mới tại trạm.`
      );
      return false;
    }

    el.kioskBadge.innerText = `Trạm: ${state.kioskId}`;
    el.subscribedChannelText.innerText = `vneid/${state.kioskId}/...`;
    return true;
  }

  function showError(title, message) {
    el.standbyView.classList.add('hidden');
    el.activeView.classList.add('hidden');
    el.successView.classList.add('hidden');
    el.errorView.classList.remove('hidden');
    el.errorView.classList.add('flex');
    el.errorTitle.innerText = title;
    el.errorDesc.innerText = message;
    setConnectionBadge('Lỗi', 'bg-red-500');
  }

  function setConnectionBadge(text, colorClass) {
    el.connStatusText.innerText = text;
    const dot = el.connStatusDot.querySelector('span:first-child');
    dot.className = `w-2 h-2 rounded-full ${colorClass}`;
  }

  // --- UUID v4 Generator for Idempotent req_id ---
  function generateUuidV4() {
    if (crypto && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  // --- MQTT Over WSS (Paho Client) ---
  function connectMqtt() {
    setConnectionBadge('Đang kết nối...', 'bg-amber-400 animate-pulse');

    const clientId = `mob_${state.kioskId}_${Math.random().toString(16).substring(2, 10)}`;
    const client = new Paho.MQTT.Client(EMQX_HOST, EMQX_WSS_PORT, EMQX_PATH, clientId);
    state.mqttClient = client;

    client.onConnectionLost = responseObject => {
      console.warn('[MQTT WSS] Connection Lost:', responseObject.errorMessage);
      setConnectionBadge('Mất kết nối', 'bg-red-500');
      setTimeout(connectMqtt, 3000);
    };

    client.onMessageArrived = message => {
      handleIncomingMessage(message.destinationName, message.payloadString);
    };

    const options = {
      useSSL: true,
      userName: EMQX_USER,
      password: EMQX_PASS,
      timeout: 10,
      keepAliveInterval: 30,
      cleanSession: true,
      onSuccess: () => {
        console.log('[MQTT WSS] Connected to EMQX Cloud successfully with user:', EMQX_USER);
        setConnectionBadge('Sẵn sàng', 'bg-emerald-400');

        // Subscribe to current dossier session & print ACK
        const sessionTopic = `vneid/${state.kioskId}/session/current`;
        const responseTopic = `vneid/${state.kioskId}/print/response`;

        client.subscribe(sessionTopic, { qos: 1 });
        client.subscribe(responseTopic, { qos: 1 });
        console.log(`[MQTT WSS] Subscribed to ${sessionTopic} & ${responseTopic}`);
      },
      onFailure: err => {
        console.error('[MQTT WSS] Connection Failed:', err.errorMessage);
        setConnectionBadge('Lỗi Cloud', 'bg-red-500');
        setTimeout(connectMqtt, 4000);
      }
    };

    try {
      client.connect(options);
    } catch (e) {
      console.error('[MQTT WSS] Connect Exception:', e);
      setConnectionBadge('Lỗi khởi tạo', 'bg-red-500');
    }
  }

  // --- Message Dispatcher ---
  function handleIncomingMessage(topic, payloadString) {
    try {
      const data = JSON.parse(payloadString);
      console.log(`[MQTT IN] ${topic}:`, data);

      // 1. Session current dossier payload
      if (topic.endsWith('/session/current')) {
        if (!data || !data.dossier_code) {
          // If empty payload received, return to standby
          renderStandby();
          return;
        }
        renderDossier(data);
      }

      // 2. Print response acknowledgment
      if (topic.endsWith('/print/response')) {
        handlePrintResponse(data);
      }
    } catch (err) {
      console.error('[MQTT IN] Payload parse error:', err);
    }
  }

  // --- UI State Transitions ---
  function renderStandby() {
    state.currentDossier = null;
    el.activeView.classList.add('hidden');
    el.successView.classList.add('hidden');
    el.standbyView.classList.remove('hidden');
  }

  function renderDossier(dossier) {
    state.currentDossier = dossier;

    el.dossierCodeText.innerText = dossier.dossier_code || 'Chưa xác định';
    el.citizenNameText.innerText = dossier.citizen_name || 'Người dân';
    
    // Mask CCCD: Keep first 6 and last 2 (e.g. 001099****34)
    const rawCccd = dossier.cccd || '';
    if (rawCccd.length >= 12) {
      el.citizenCccdText.innerText = `${rawCccd.slice(0, 6)}******${rawCccd.slice(-2)}`;
    } else {
      el.citizenCccdText.innerText = rawCccd || 'Không có';
    }

    // Mask Phone
    const rawPhone = dossier.phone || '';
    if (rawPhone.length >= 10) {
      el.citizenPhoneText.innerText = `${rawPhone.slice(0, 3)}****${rawPhone.slice(-3)}`;
    } else {
      el.citizenPhoneText.innerText = rawPhone || 'Không có';
    }

    el.agencyNameText.innerText = dossier.agency || 'Bộ phận Tiếp nhận & Trả kết quả';
    el.detectTimeText.innerText = new Date(dossier.timestamp || Date.now()).toLocaleTimeString('vi-VN');

    // Trigger haptic vibration upon discovery
    triggerHaptic([40, 60, 40]);

    // Show Active Dossier View
    el.standbyView.classList.add('hidden');
    el.errorView.classList.add('hidden');
    el.activeView.classList.remove('hidden');
  }

  // --- Trigger Print Action ---
  window.triggerPrintRequest = function () {
    if (state.isPrinting || !state.currentDossier) return;

    if (!state.mqttClient || !state.mqttClient.isConnected()) {
      alert('Kết nối máy chủ bị gián đoạn. Vui lòng chờ vài giây để hệ thống tự kết nối lại.');
      return;
    }

    state.isPrinting = true;
    state.printStartTime = Date.now();
    state.currentReqId = generateUuidV4();

    // Visual button loading state
    el.btnPrint.disabled = true;
    el.btnPrint.classList.add('opacity-70', 'cursor-not-allowed');
    el.btnPrintLabel.innerText = 'ĐANG TRUYỀN LỆNH IN...';
    triggerHaptic([50]);

    const printPayload = {
      req_id: state.currentReqId,
      kiosk_id: state.kioskId,
      dossier_code: state.currentDossier.dossier_code,
      client_timestamp: Math.floor(Date.now() / 1000),
      source: 'MOBILE_WEB',
      auth: {
        ts: state.ts,
        nonce: state.nonce,
        sig: state.sig
      }
    };

    const message = new Paho.MQTT.Message(JSON.stringify(printPayload));
    message.destinationName = `vneid/${state.kioskId}/print/request`;
    message.qos = 1;
    message.retained = false;

    state.mqttClient.send(message);
    console.log('[MQTT OUT] Dispatched Print Request:', printPayload);

    // Timeout fallback if Kiosk agent does not respond within 8 seconds
    setTimeout(() => {
      if (state.isPrinting) {
        state.isPrinting = false;
        el.btnPrint.disabled = false;
        el.btnPrint.classList.remove('opacity-70', 'cursor-not-allowed');
        el.btnPrintLabel.innerText = 'THỬ LẠI LỆNH IN';
        alert('Máy in tại trạm chưa phản hồi kịp thời. Vui lòng kiểm tra tình trạng máy in tại Kiosk.');
      }
    }, 8000);
  };

  // --- Handle Print Response ACK ---
  function handlePrintResponse(response) {
    if (!state.isPrinting && response.req_id !== state.currentReqId) {
      return;
    }

    state.isPrinting = false;
    const latency = Date.now() - state.printStartTime;

    if (response.status === 'SUCCESS') {
      triggerHaptic([60, 80, 100]);
      el.activeView.classList.add('hidden');
      el.successView.classList.remove('hidden');
      el.successView.classList.add('flex');
      el.ackReqId.innerText = response.req_id;
      el.ackLatency.innerText = `${response.latency_ms || latency}ms`;

      startAutoCloseCountdown(5);
    } else if (response.status === 'DUPLICATE_REJECTED') {
      alert('Yêu cầu in này đã được xử lý trước đó (Anti-Replay Idempotent Filter).');
      el.btnPrint.disabled = false;
      el.btnPrint.classList.remove('opacity-70', 'cursor-not-allowed');
      el.btnPrintLabel.innerText = 'IN PHIẾU TIẾP NHẬN';
    } else {
      alert(`In thất bại: ${response.error_msg || 'Lỗi không xác định tại máy in'}`);
      el.btnPrint.disabled = false;
      el.btnPrint.classList.remove('opacity-70', 'cursor-not-allowed');
      el.btnPrintLabel.innerText = 'THỬ LẠI LỆNH IN';
    }
  }

  // --- Auto-Close Session Countdown ---
  function startAutoCloseCountdown(seconds) {
    let remaining = seconds;
    el.countdownTimer.innerText = remaining;

    const interval = setInterval(() => {
      remaining -= 1;
      el.countdownTimer.innerText = remaining;
      if (remaining <= 0) {
        clearInterval(interval);
        // Attempt to close tab or redirect to blank
        try {
          window.close();
        } catch (e) { /* ignore */ }
        window.location.href = 'about:blank';
      }
    }, 1000);
  }

  // --- Execution Start ---
  window.addEventListener('DOMContentLoaded', () => {
    if (initSecurityCheck()) {
      connectMqtt();
    }
  });

})();
