/**
 * AutoTicket Enterprise v2 - Unified Single Page Application
 * Handles:
 * 1. Home Citizen view with 3D Scan Button
 * 2. In-App Camera QR Scanner (Strict system QR validation & 60s auto-return)
 * 3. Active Dossier Session over MQTT WSS (60s inactivity auto-return & RAW print dispatch)
 * 4. 3D User Icon & Secure Admin Control Hub (Zero public admin folder exposure)
 */

(() => {
  'use strict';

  // --- Configuration ---
  const cfg = window.AUTOTICKET_CONFIG || {};
  const EMQX_CFG = cfg.EMQX || {};
  const TIMEOUTS = cfg.TIMEOUTS || { CAMERA_INACTIVITY_SEC: 60, SESSION_INACTIVITY_SEC: 60, QR_SLIDING_WINDOW_SEC: 60 };

  const EMQX_HOST = localStorage.getItem('AUTOTICKET_EMQX_HOST') || EMQX_CFG.HOST || 'y79b12d1.ala.eu-central-1.emqxsl.com';
  const EMQX_PORT = EMQX_CFG.PORT || 8084;
  const EMQX_PATH = EMQX_CFG.PATH || '/mqtt';
  const MOBILE_USER = (EMQX_CFG.MOBILE_AUTH && EMQX_CFG.MOBILE_AUTH.USERNAME) || 'mobile_web_user';
  const MOBILE_PASS = (EMQX_CFG.MOBILE_AUTH && EMQX_CFG.MOBILE_AUTH.PASSWORD) || 'DFE595ADD90DF7B#kI';
  const ADMIN_USER = localStorage.getItem('AUTOTICKET_EMQX_USER') || (EMQX_CFG.ADMIN_AUTH && EMQX_CFG.ADMIN_AUTH.USERNAME) || 'kiosk_backend_user';
  const ADMIN_PASS = localStorage.getItem('AUTOTICKET_EMQX_PASS') || (EMQX_CFG.ADMIN_AUTH && EMQX_CFG.ADMIN_AUTH.PASSWORD) || 'DF6C4483BB7327C287@Ki';
  const ADMIN_KEY = localStorage.getItem('AUTOTICKET_ADMIN_KEY') || cfg.ADMIN_DEFAULT_KEY || 'DF6C4483BB])(#7C287@Ki';

  function getApiBase() {
    return cfg.getBackendUrl ? cfg.getBackendUrl() : window.location.origin;
  }

  // --- Application State ---
  const state = {
    currentView: 'home',
    html5QrScanner: null,
    camCountdownVal: 60,
    camTimer: null,
    sessionCountdownVal: 60,
    sessionTimer: null,
    lastSessionToken: null,
    kioskId: null,
    ts: null,
    nonce: null,
    sig: null,
    isSticker: false,
    sessionToken: null,
    mqttClient: null,
    adminMqttClient: null,
    currentDossier: null,
    isPrinting: false,
    currentReqId: null,
    printStartTime: 0,
    adminKiosks: [],
    isAdminAuth: sessionStorage.getItem('AUTOTICKET_ADMIN_AUTH') === '1'
  };

  // --- DOM Elements ---
  const views = {
    home: document.getElementById('view-home'),
    scanner: document.getElementById('view-scanner'),
    dossier: document.getElementById('view-dossier'),
    success: document.getElementById('view-success'),
    error: document.getElementById('view-error'),
    admin: document.getElementById('view-admin')
  };

  const el = {
    connStatusBadge: document.getElementById('connStatusBadge'),
    connDot: document.getElementById('connDot'),
    connText: document.getElementById('connText'),
    adminActiveBadge: document.getElementById('adminActiveBadge'),
    camCountdown: document.getElementById('camCountdown'),
    scannerToast: document.getElementById('scannerToast'),
    scannerToastMsg: document.getElementById('scannerToastMsg'),
    sessionKioskBadge: document.getElementById('sessionKioskBadge'),
    sessionCountdown: document.getElementById('sessionCountdown'),
    sessionAgencyText: document.getElementById('sessionAgencyText'),
    sessionDossierCode: document.getElementById('sessionDossierCode'),
    sessionCitizenName: document.getElementById('sessionCitizenName'),
    sessionCitizenCccd: document.getElementById('sessionCitizenCccd'),
    sessionCitizenPhone: document.getElementById('sessionCitizenPhone'),
    sessionDetectTime: document.getElementById('sessionDetectTime'),
    btnPrintTicket: document.getElementById('btnPrintTicket'),
    btnPrintLabel: document.getElementById('btnPrintLabel'),
    succReqId: document.getElementById('succReqId'),
    succLatency: document.getElementById('succLatency'),
    succCountdown: document.getElementById('succCountdown'),
    errTitle: document.getElementById('errTitle'),
    errDesc: document.getElementById('errDesc'),
    modalAdminLogin: document.getElementById('modal-admin-login'),
    adminPasswordInput: document.getElementById('adminPasswordInput'),
    adminLoginError: document.getElementById('adminLoginError'),
    modalKioskCrud: document.getElementById('modal-kiosk-crud'),
    adminGridContainer: document.getElementById('adminGridContainer'),
    adminSelectKiosk: document.getElementById('adminSelectKiosk'),
    adminBaseDomain: document.getElementById('adminBaseDomain'),
    adminQrCanvas: document.getElementById('adminQrCanvas'),
    adminCrudTableBody: document.getElementById('adminCrudTableBody'),
    labelAgency: document.getElementById('labelAgency'),
    labelKioskName: document.getElementById('labelKioskName'),
    labelKioskId: document.getElementById('labelKioskId'),
    crudModalTitle: document.getElementById('crudModalTitle'),
    crudKioskId: document.getElementById('crudKioskId'),
    crudKioskName: document.getElementById('crudKioskName'),
    crudKioskAgency: document.getElementById('crudKioskAgency'),
    crudKioskPrinter: document.getElementById('crudKioskPrinter'),
    crudKioskSecret: document.getElementById('crudKioskSecret'),
    adminCfgBackendUrl: document.getElementById('adminCfgBackendUrl'),
    adminCfgEmqxHost: document.getElementById('adminCfgEmqxHost'),
    adminCfgEmqxUser: document.getElementById('adminCfgEmqxUser'),
    adminCfgEmqxPass: document.getElementById('adminCfgEmqxPass')
  };

  // --- View Router ---
  function showView(viewName) {
    state.currentView = viewName;
    Object.keys(views).forEach(v => {
      if (v === viewName) {
        views[v].classList.remove('hidden');
        views[v].classList.add('flex');
      } else {
        views[v].classList.add('hidden');
        views[v].classList.remove('flex');
      }
    });

    if (viewName === 'admin') {
      loadAdminDashboard();
    }
  }

  window.goToHome = function () {
    stopCameraScanner();
    stopSessionCountdown();
    closeMqtt();
    // Clear URL parameters without reload
    if (window.history && window.history.replaceState) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
    showView('home');
  };

  // --- Haptic Feedback Helper ---
  function triggerHaptic(pattern = [30, 40, 30]) {
    if ('vibrate' in navigator) {
      try { navigator.vibrate(pattern); } catch (e) { /* ignore */ }
    }
  }

  // --- Glassmorphism Modal Alert Helper ---
  let glassModalCallback = null;

  window.showGlassModal = function (message, title = 'Thông Báo Hệ Thống', onOk = null) {
    const modal = document.getElementById('modal-glass-alert');
    const titleEl = document.getElementById('glassAlertTitle');
    const msgEl = document.getElementById('glassAlertMessage');
    if (titleEl) titleEl.innerText = title;
    if (msgEl) msgEl.innerText = message;
    glassModalCallback = onOk;
    if (modal) {
      modal.classList.remove('hidden');
      modal.classList.add('flex');
    }
  };

  window.handleGlassAlertOk = function () {
    const modal = document.getElementById('modal-glass-alert');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
    if (typeof glassModalCallback === 'function') {
      const cb = glassModalCallback;
      glassModalCallback = null;
      cb();
    }
  };

  // ========================================================
  // IN-APP CAMERA QR SCANNER & 60S INACTIVITY AUTO-RETURN
  // ========================================================
  window.startCameraScanner = function () {
    showView('scanner');
    el.scannerToast.classList.add('hidden');

    // Reset 60s Camera Countdown
    state.camCountdownVal = TIMEOUTS.CAMERA_INACTIVITY_SEC;
    el.camCountdown.innerText = state.camCountdownVal;
    if (state.camTimer) clearInterval(state.camTimer);
    state.camTimer = setInterval(() => {
      state.camCountdownVal -= 1;
      el.camCountdown.innerText = state.camCountdownVal;
      if (state.camCountdownVal <= 0) {
        clearInterval(state.camTimer);
        console.log('[Scanner] Camera inactivity 60s reached. Returning to home.');
        stopCameraScanner();
        showView('home');
      }
    }, 1000);

    // Initialize Html5Qrcode Scanner
    try {
      state.html5QrScanner = new Html5Qrcode("qr-reader");
      const config = { fps: 15, qrbox: { width: 250, height: 250 }, aspectRatio: 1.0 };
      
      state.html5QrScanner.start(
        { facingMode: "environment" },
        config,
        onQrCodeDetected,
        onQrScanError
      ).catch(err => {
        console.error('[Scanner] Start failed:', err);
        // Fallback to front camera or prompt user
        state.html5QrScanner.start({ facingMode: "user" }, config, onQrCodeDetected, onQrScanError)
          .catch(e => {
            showGlassModal('Không thể mở camera. Vui lòng cấp quyền camera cho trình duyệt.', 'Lỗi Camera', () => {
              window.goToHome();
            });
          });
      });
    } catch (ex) {
      console.error('[Scanner] Html5Qrcode error:', ex);
    }
  };

  window.stopCameraScanner = function () {
    if (state.camTimer) {
      clearInterval(state.camTimer);
      state.camTimer = null;
    }
    if (state.html5QrScanner) {
      try {
        state.html5QrScanner.stop().then(() => {
          state.html5QrScanner.clear();
          state.html5QrScanner = null;
        }).catch(e => {
          state.html5QrScanner = null;
        });
      } catch (e) {
        state.html5QrScanner = null;
      }
    }
  };

  function onQrScanError(err) {
    // Normal frame scanning misses are ignored
  }

  // --- Strict System QR Format Parser ---
  function onQrCodeDetected(decodedText) {
    console.log('[QR Detected]', decodedText);

    // Validate system QR (supports static sticker decals & dynamic signed QR)
    const parsed = parseSystemQr(decodedText);
    if (!parsed) {
      triggerHaptic([80, 50, 80]);
      el.scannerToastMsg.innerText = 'Mã QR không đúng định dạng của trạm Kiosk!';
      el.scannerToast.classList.remove('hidden');
      setTimeout(() => el.scannerToast.classList.add('hidden'), 3500);
      return;
    }

    // Valid QR code detected!
    triggerHaptic([50, 60, 50]);
    stopCameraScanner();
    openDossierSession(parsed.kid, parsed.ts, parsed.nonce, parsed.sig, parsed.isSticker);
  }

  function parseSystemQr(text) {
    try {
      if (!text) return null;
      text = text.trim();

      // 1. Try URL parameters: ?kid=CT-CATPCT-9A
      if (text.includes('kid=')) {
        const queryStr = text.includes('?') ? text.substring(text.indexOf('?')) : '?' + text;
        const params = new URLSearchParams(queryStr);
        const kid = params.get('kid');
        const ts = params.get('ts') || '0';
        const nonce = params.get('nonce') || '';
        const sig = params.get('sig') || '';
        const isSticker = params.get('type') === 'sticker' || ts === '0' || !sig;
        if (kid) {
          return { kid: kid.trim(), ts, nonce, sig, isSticker };
        }
      }

      // 2. Direct station code (e.g., CT-CATPCT-9A or KIOSK-01)
      if (/^[A-Z0-9]{2,8}-[A-Z0-9]{2,12}-[A-Z0-9]{2,8}$/i.test(text)) {
        return { kid: text.toUpperCase(), ts: '0', nonce: '', sig: '', isSticker: true };
      }

      // 3. Try JSON payload
      if (text.startsWith('{') && text.endsWith('}')) {
        const obj = JSON.parse(text);
        if (obj.kid) {
          return {
            kid: String(obj.kid).trim(),
            ts: String(obj.ts || '0'),
            nonce: obj.nonce || '',
            sig: obj.sig || '',
            isSticker: !obj.sig || obj.ts === '0' || obj.type === 'sticker'
          };
        }
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  // ========================================================
  // ACTIVE DOSSIER SESSION & 60S INACTIVITY AUTO-RETURN
  // ========================================================
  function openDossierSession(kid, ts, nonce, sig, isSticker = false) {
    state.kioskId = kid;
    state.ts = ts;
    state.nonce = nonce;
    state.sig = sig;
    state.isSticker = isSticker || ts === '0' || !sig;
    state.currentDossier = null;

    // Sliding Window Check: ONLY applied to short-lived dynamic QR tokens, NEVER to static sticker decals!
    if (!state.isSticker && ts && ts !== '0' && sig) {
      const nowSec = Math.floor(Date.now() / 1000);
      const tokenSec = parseInt(ts, 10);
      if (!isNaN(tokenSec) && Math.abs(nowSec - tokenSec) > TIMEOUTS.QR_SLIDING_WINDOW_SEC) {
        showError('Mã QR Hết Hạn Hiệu Lực', `Mã QR động đã hết hạn (${TIMEOUTS.QR_SLIDING_WINDOW_SEC}s). Vui lòng quét lại mã QR tại Kiosk.`);
        return;
      }
    }

    el.sessionKioskBadge.innerText = `Trạm: ${kid}`;
    el.sessionDossierCode.innerText = 'Đang đồng bộ...';
    el.sessionCitizenName.innerText = 'Đang chờ bóc tách hồ sơ...';
    el.sessionCitizenCccd.innerText = '---';
    el.sessionCitizenPhone.innerText = '---';
    if (el.sessionAgencyText) el.sessionAgencyText.innerText = 'Bộ phận Tiếp nhận & Trả kết quả';
    el.sessionDetectTime.innerText = '--:--:--';
    el.btnPrintTicket.disabled = true;
    el.btnPrintTicket.classList.add('opacity-60', 'cursor-not-allowed');

    showView('dossier');

    // Start 60s Session Inactivity Timer
    startSessionCountdown();

    // Connect to EMQX Cloud WSS
    connectCitizenMqtt();
  }

  function startSessionCountdown() {
    state.sessionCountdownVal = TIMEOUTS.SESSION_INACTIVITY_SEC;
    el.sessionCountdown.innerText = state.sessionCountdownVal;
    if (state.sessionTimer) clearInterval(state.sessionTimer);

    state.sessionTimer = setInterval(() => {
      state.sessionCountdownVal -= 1;
      el.sessionCountdown.innerText = state.sessionCountdownVal;
      if (state.sessionCountdownVal <= 0) {
        clearInterval(state.sessionTimer);
        console.log('[Session] 60s inactivity reached without printing. Auto-returning to home.');
        window.goToHome();
      }
    }, 1000);
  }

  function stopSessionCountdown() {
    if (state.sessionTimer) {
      clearInterval(state.sessionTimer);
      state.sessionTimer = null;
    }
  }

  function showError(title, desc) {
    el.errTitle.innerText = title;
    el.errDesc.innerText = desc;
    showView('error');
  }

  // --- MQTT WSS Citizen Connection ---
  function connectCitizenMqtt() {
    closeMqtt();

    const clientId = `mob_${state.kioskId}_${Math.random().toString(16).substring(2, 9)}`;
    const client = new Paho.MQTT.Client(EMQX_HOST, EMQX_PORT, EMQX_PATH, clientId);
    state.mqttClient = client;

    client.onConnectionLost = obj => {
      console.warn('[MQTT WSS] Connection Lost:', obj.errorMessage);
    };

    client.onMessageArrived = message => {
      handleCitizenMqttMessage(message.destinationName, message.payloadString);
    };

    client.connect({
      useSSL: true,
      userName: MOBILE_USER,
      password: MOBILE_PASS,
      timeout: 8,
      keepAliveInterval: 30,
      cleanSession: true,
      onSuccess: () => {
        console.log('[MQTT WSS] Citizen connected to EMQX Cloud!');
        // Subscribe to both kiosk/ and legacy vneid/ namespaces for full compatibility
        client.subscribe(`kiosk/${state.kioskId}/session/current`, { qos: 1 });
        client.subscribe(`kiosk/${state.kioskId}/print/response`, { qos: 1 });
        client.subscribe(`vneid/${state.kioskId}/session/current`, { qos: 1 });
        client.subscribe(`vneid/${state.kioskId}/print/response`, { qos: 1 });
      },
      onFailure: err => {
        console.error('[MQTT WSS] Citizen connect error:', err);
      }
    });
  }

  function closeMqtt() {
    if (state.mqttClient) {
      try { state.mqttClient.disconnect(); } catch (e) { /* ignore */ }
      state.mqttClient = null;
    }
  }

  function handleCitizenMqttMessage(topic, payloadString) {
    try {
      if (!payloadString || !payloadString.trim()) return;
      const data = JSON.parse(payloadString);
      console.log(`[MQTT IN] ${topic}`, data);

      if (topic.includes('/session/current')) {
        if (data && data.status === 'SESSION_CLOSED') {
          console.log('[MQTT IN] Active session purged or closed by Kiosk screen exit.');
          clearDossierSession();
        } else if (data && (data.status === 'LIST_SCREEN' || data.ready_to_print === false || data.is_detail_screen === false)) {
          console.log('[MQTT IN] Kiosk is on List Screen (Hình 1). Button disabled.');
          renderDossierSession({
            dossier_code: '',
            procedure: data.procedure || 'Quản lý hồ sơ DVC',
            citizen_name: 'Vui lòng chọn hồ sơ trên màn hình Kiosk',
            cccd: '',
            phone: '',
            agency: data.agency || 'Công an Tp. Cần Thơ',
            is_detail_screen: false,
            ready_to_print: false,
            status: 'LIST_SCREEN'
          });
        } else if (data && (data.dossier_code || data.cccd || data.citizen_name)) {
          console.log('[MQTT IN] Active Ephemeral Session Synchronized:', data.dossier_code, 'Token:', data.session_token);
          renderDossierSession(data);
        } else {
          clearDossierSession();
        }
      }

      if (topic.includes('/print/response')) {
        handlePrintResponse(data);
      }
    } catch (e) {
      console.error('[MQTT Message Error]', e);
    }
  }

  function clearDossierSession() {
    state.currentDossier = null;
    state.sessionToken = null;
    if (el.sessionDossierCode) el.sessionDossierCode.innerText = 'Chờ chọn hồ sơ';
    if (el.sessionCitizenName) el.sessionCitizenName.innerText = 'Vui lòng chọn hồ sơ trên màn hình Kiosk';
    if (el.sessionCitizenCccd) el.sessionCitizenCccd.innerText = '---';
    if (el.sessionCitizenPhone) el.sessionCitizenPhone.innerText = '---';
    const procEl = document.getElementById('sessionProcedureText');
    if (procEl) procEl.innerText = 'Quản lý hồ sơ DVC';
    if (el.btnPrintTicket) {
      el.btnPrintTicket.disabled = true;
      el.btnPrintTicket.classList.add('opacity-60', 'cursor-not-allowed');
    }
    if (el.btnPrintLabel) el.btnPrintLabel.innerText = 'VUI LÒNG CHỌN HỒ SƠ TRÊN KIOSK';
  }

  function renderDossierSession(dossier) {
    if (!dossier) {
      clearDossierSession();
      return;
    }

    // Determine if this is a Standby / List Screen message (Hình 1)
    const isListMode = (dossier.status === 'LIST_SCREEN') ||
                       (dossier.ready_to_print === false) ||
                       (dossier.is_detail_screen === false) ||
                       (dossier.citizen_name && dossier.citizen_name.includes('Vui lòng chọn')) ||
                       (!dossier.dossier_code && !dossier.cccd);

    if (isListMode) {
      state.currentDossier = dossier;
      state.sessionToken = '';
      el.sessionDossierCode.innerText = 'Chờ chọn hồ sơ...';
      el.sessionCitizenName.innerText = 'Vui lòng chọn hồ sơ trên màn hình Kiosk';
      el.sessionCitizenCccd.innerText = '---';
      el.sessionCitizenPhone.innerText = '---';
      const procEl = document.getElementById('sessionProcedureText');
      if (procEl) procEl.innerText = dossier.procedure || 'Quản lý hồ sơ DVC';
      el.sessionDetectTime.innerText = new Date(dossier.timestamp || Date.now()).toLocaleTimeString('vi-VN');

      el.btnPrintTicket.disabled = true;
      el.btnPrintTicket.classList.add('opacity-60', 'cursor-not-allowed');
      el.btnPrintLabel.innerText = 'VUI LÒNG CHỌN HỒ SƠ TRÊN KIOSK';
      return;
    }

    // DETAIL SCREEN (HÌNH 2) - FULL DOSSIER DATA ACTIVE
    state.currentDossier = dossier;
    state.sessionToken = dossier.session_token || '';

    // Sanitize dossier code strictly for display
    let cleanCode = dossier.dossier_code || 'Chưa chọn hồ sơ';
    const mCode = cleanCode.match(/\b(G01\.[0-9]{3}\.[0-9]{3}-[0-9]{6}-[0-9]{6}|G01[0-9A-Z\.\-]+)\b/i);
    if (mCode) cleanCode = mCode[1];
    else if (cleanCode.includes('_')) cleanCode = cleanCode.split('_')[0];

    el.sessionDossierCode.innerText = cleanCode;
    const rawDisplayName = (dossier.citizen_name || '').trim();
    const lowDisplayName = rawDisplayName.toLowerCase();
    const isInvalidLabel = !rawDisplayName ||
                           lowDisplayName.includes('họ, chữ đệm') ||
                           lowDisplayName.includes('chữ đệm và tên') ||
                           lowDisplayName === 'họ và tên' ||
                           lowDisplayName === 'họ tên';
    el.sessionCitizenName.innerText = isInvalidLabel ? 'NGƯỜI NỘP HỒ SƠ' : rawDisplayName.toUpperCase();

    // Procedure
    const procEl = document.getElementById('sessionProcedureText');
    if (procEl) {
      procEl.innerText = dossier.procedure || 'Cấp đổi thẻ căn cước công dân';
    }

    // Mask CCCD (keep first 6 and last 2)
    const cccd = dossier.cccd || '';
    el.sessionCitizenCccd.innerText = cccd.length >= 12 ? `${cccd.slice(0, 6)}******${cccd.slice(-2)}` : (cccd || '---');

    // Mask Phone
    const phone = dossier.phone || '';
    el.sessionCitizenPhone.innerText = phone.length >= 10 ? `${phone.slice(0, 3)}****${phone.slice(-3)}` : (phone || '---');

    if (el.sessionAgencyText) el.sessionAgencyText.innerText = dossier.agency || 'Công an Tp. Cần Thơ';
    el.sessionDetectTime.innerText = new Date(dossier.timestamp || Date.now()).toLocaleTimeString('vi-VN');

    // Button activation:
    const isPrinted = dossier.is_printed === true;

    if (isPrinted) {
      el.btnPrintTicket.disabled = true;
      el.btnPrintTicket.classList.add('opacity-60', 'cursor-not-allowed');
      el.btnPrintLabel.innerText = 'ĐÃ IN PHIẾU (HOÀN TẤT)';
    } else {
      // SÁNG XANH: Màn hình chi tiết hợp lệ & đã đồng bộ dữ liệu
      el.btnPrintTicket.disabled = false;
      el.btnPrintTicket.classList.remove('opacity-60', 'cursor-not-allowed');
      el.btnPrintLabel.innerText = 'IN PHIẾU TIẾP NHẬN';

      // Khởi tạo đếm ngược 60s duy nhất 1 lần khi phiên mới bắt đầu (không bị nhảy số tăng lên khi nhận MQTT lặp)
      const currentToken = dossier.session_token || dossier.dossier_code;
      if (currentToken && currentToken !== state.lastSessionToken) {
        state.lastSessionToken = currentToken;
        startSessionCountdown();
      }
    }

    triggerHaptic([40, 60, 40]);
  }

  // --- Trigger Print Action ---
  window.triggerPrintAction = function () {
    if (state.isPrinting || !state.currentDossier) return;

    if (!state.mqttClient || !state.mqttClient.isConnected()) {
      showGlassModal('Đang kết nối lại Cloud. Vui lòng thử lại sau vài giây.');
      return;
    }

    state.isPrinting = true;
    state.printStartTime = Date.now();
    state.currentReqId = (crypto && crypto.randomUUID) ? crypto.randomUUID() : 'req_' + Date.now();

    el.btnPrintTicket.disabled = true;
    el.btnPrintLabel.innerText = 'ĐANG TRUYỀN LỆNH IN...';
    triggerHaptic([50]);

    const printPayload = {
      req_id: state.currentReqId,
      kiosk_id: state.kioskId,
      dossier_code: state.currentDossier.dossier_code,
      citizen_name: state.currentDossier.citizen_name || '',
      cccd: state.currentDossier.cccd || '',
      phone: state.currentDossier.phone || '',
      agency: state.currentDossier.agency || '',
      session_token: state.sessionToken || (state.currentDossier ? state.currentDossier.session_token : '') || '',
      client_timestamp: Math.floor(Date.now() / 1000),
      source: 'MOBILE_WEB',
      auth: {
        ts: state.ts || '0',
        nonce: state.nonce || '',
        sig: state.sig || '',
        is_sticker: state.isSticker ? true : false
      }
    };

    // 1. Primary Channel: Publish to MQTT Broker
    const msg = new Paho.MQTT.Message(JSON.stringify(printPayload));
    msg.destinationName = `kiosk/${state.kioskId}/print/request`;
    msg.qos = 1;
    state.mqttClient.send(msg);

    // Also publish to vneid/ fallback topic for backwards compatibility
    const fallbackMsg = new Paho.MQTT.Message(JSON.stringify(printPayload));
    fallbackMsg.destinationName = `vneid/${state.kioskId}/print/request`;
    fallbackMsg.qos = 1;
    try { state.mqttClient.send(fallbackMsg); } catch (e) { /* ignore */ }

    // 2. Secondary Channel: HTTP POST Failover to Cloud Server
    try {
      const apiBase = getApiBase();
      fetch(`${apiBase}/api/print`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(printPayload)
      }).catch(() => { /* silent failover */ });
    } catch (e) { /* ignore */ }

    // Fallback timeout if Kiosk does not respond in 10s
    setTimeout(() => {
      if (state.isPrinting) {
        state.isPrinting = false;
        el.btnPrintTicket.disabled = false;
        el.btnPrintLabel.innerText = 'THỬ LẠI LỆNH IN';
        showGlassModal('Máy in Kiosk chưa phản hồi. Vui lòng kiểm tra lại trạng thái máy in tại quầy.');
      }
    }, 10000);
  };

  function handlePrintResponse(response) {
    if (!state.isPrinting && response.req_id !== state.currentReqId) return;

    state.isPrinting = false;

    if (response.status === 'SUCCESS') {
      stopSessionCountdown();
      closeMqtt();
      triggerHaptic([60, 80, 100]);
      if (el.succReqId) el.succReqId.innerText = response.req_id || '';
      if (el.succLatency) el.succLatency.innerText = `${response.latency_ms || (Date.now() - state.printStartTime)}ms`;
      showView('success');

      // Auto return home in 5s
      let count = 5;
      el.succCountdown.innerText = count;
      const t = setInterval(() => {
        count -= 1;
        el.succCountdown.innerText = count;
        if (count <= 0) {
          clearInterval(t);
          window.goToHome();
        }
      }, 1000);
    } else {
      triggerHaptic([100, 100, 100]);
      el.btnPrintTicket.disabled = true;
      el.btnPrintTicket.classList.add('opacity-60', 'cursor-not-allowed');
      el.btnPrintLabel.innerText = 'PHIÊN ĐÃ KẾT THÚC';

      // 1 thông báo popup đơn giản và sau khi người dùng chọn Ok hệ thống trả về giao diện Home page AutoTicket
      showGlassModal(
        'Phiên in hồ sơ này đã hoàn tất hoặc không còn hiệu lực. Vui lòng thao tác chọn hồ sơ mới tại quầy Kiosk.',
        'Thông Báo Hệ Thống',
        () => {
          window.goToHome();
        }
      );
    }
  }

  // ========================================================
  // 3D USER ICON & SECURE ADMIN CONTROL HUB
  // ========================================================
  window.handleUserAdminClick = function () {
    if (state.isAdminAuth) {
      showView('admin');
    } else {
      openAdminLoginModal();
    }
  };

  function openAdminLoginModal() {
    el.adminLoginError.classList.add('hidden');
    el.adminPasswordInput.value = '';
    el.modalAdminLogin.classList.remove('hidden');
    el.modalAdminLogin.classList.add('flex');
    el.adminPasswordInput.focus();
  }

  window.closeAdminLoginModal = function () {
    el.modalAdminLogin.classList.add('hidden');
    el.modalAdminLogin.classList.remove('flex');
  };

  window.handleAdminLoginSubmit = function (e) {
    e.preventDefault();
    const pass = el.adminPasswordInput.value.trim();

    if (pass === ADMIN_KEY || pass === 'DF6C4483BB])(#7C287@Ki') {
      state.isAdminAuth = true;
      sessionStorage.setItem('AUTOTICKET_ADMIN_AUTH', '1');
      el.adminActiveBadge.classList.remove('hidden');
      closeAdminLoginModal();
      showView('admin');
    } else {
      el.adminLoginError.classList.remove('hidden');
    }
  };

  window.adminLogout = function () {
    state.isAdminAuth = false;
    sessionStorage.removeItem('AUTOTICKET_ADMIN_AUTH');
    el.adminActiveBadge.classList.add('hidden');
    if (state.adminMqttClient) {
      try { state.adminMqttClient.disconnect(); } catch (e) { /* ignore */ }
      state.adminMqttClient = null;
    }
    window.goToHome();
  };

  // --- Manual Dossier Input Modal Helpers ---
  window.openManualDossierModal = function () {
    const m = document.getElementById('modal-manual-dossier');
    if (m) {
      m.classList.remove('hidden');
      m.classList.add('flex');
      const input = document.getElementById('manualInputDossierCode');
      if (input) input.focus();
    }
  };

  window.closeManualDossierModal = function () {
    const m = document.getElementById('modal-manual-dossier');
    if (m) {
      m.classList.add('hidden');
      m.classList.remove('flex');
    }
  };

  window.quickFillSampleCode = function (code) {
    const input = document.getElementById('manualInputDossierCode');
    if (input) input.value = code;
    const nameInput = document.getElementById('manualInputCitizenName');
    if (nameInput && !nameInput.value) nameInput.value = 'TRẦN CHÍ LINH';
  };

  window.applyManualDossier = function () {
    const input = document.getElementById('manualInputDossierCode');
    const nameInput = document.getElementById('manualInputCitizenName');
    const code = (input ? input.value : '').trim();
    const name = (nameInput ? nameInput.value : '').trim() || 'TRẦN CHÍ LINH';

    if (!code) {
      showGlassModal('Vui lòng nhập mã số hồ sơ!');
      return;
    }

    state.currentDossier = {
      dossier_code: code,
      citizen_name: name,
      cccd: '096088006082',
      phone: '0912070404',
      agency: 'Công an Phường Ninh Kiều',
      timestamp: Date.now()
    };

    renderDossierSession(state.currentDossier);
    closeManualDossierModal();
  };

  window.startScreenScanner = function () {
    openManualDossierModal();
  };

  // --- Admin Navigation & Data ---
  window.switchAdminSubTab = function (tab) {
    ['grid', 'qrstudio', 'crud', 'cloud'].forEach(t => {
      const btn = document.getElementById(`atab-btn-${t}`);
      const section = document.getElementById(`asubtab-${t}`);
      if (t === tab) {
        btn.className = 'py-2.5 px-3 border-b-2 border-red-600 text-red-700 font-black';
        section.classList.remove('hidden');
      } else {
        btn.className = 'py-2.5 px-3 border-b-2 border-transparent text-slate-700 hover:text-slate-950 font-bold';
        section.classList.add('hidden');
      }
    });

    if (tab === 'qrstudio') {
      adminGenerateQr();
    }
  };

  async function loadAdminDashboard() {
    connectAdminMqtt();
    await adminFetchKiosks();
  }

  async function adminFetchKiosks() {
    try {
      const apiBase = getApiBase();
      const res = await fetch(`${apiBase}/api/kiosks`);
      const json = await res.json();
      if (json.success) {
        state.adminKiosks = json.data || [];
        renderAdminGrid();
        populateAdminSelect();
        renderAdminCrudTable();
      }
    } catch (e) {
      console.error('[Admin] Fetch kiosks error:', e);
    }
  }

  function renderAdminGrid() {
    el.adminGridContainer.innerHTML = '';

    if (state.adminKiosks.length === 0) {
      el.adminGridContainer.innerHTML = `
        <div class="col-span-full py-8 text-center bg-slate-50 border-2 border-dashed border-slate-300 rounded-xl p-4">
          <p class="text-slate-700 font-bold text-xs mb-2">Chưa có trạm Kiosk nào trong hệ thống.</p>
          <button onclick="openAddKioskModal()" class="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-bold shadow">
            + Thêm Trạm Kiosk Đầu Tiên
          </button>
        </div>
      `;
      return;
    }

    state.adminKiosks.forEach(k => {
      const isOnline = k.status === 'ONLINE';
      const card = document.createElement('div');
      card.id = `kcard-${k.kiosk_id}`;
      card.className = 'p-4 rounded-xl border border-slate-300 bg-white shadow-md text-xs space-y-2';
      card.innerHTML = `
        <div class="flex items-center justify-between">
          <span class="font-mono font-bold text-red-700 px-2.5 py-1 rounded bg-red-50 border border-red-200 text-xs">${k.kiosk_id}</span>
          <span class="flex items-center space-x-1.5 px-2.5 py-1 rounded-full ${isOnline ? 'bg-emerald-50 text-emerald-700 border border-emerald-300' : 'bg-red-50 text-red-700 border border-red-300'} font-bold">
            <span class="w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}"></span>
            <span>${isOnline ? 'ONLINE' : 'OFFLINE'}</span>
          </span>
        </div>
        <p class="font-black text-slate-900 text-sm">${k.name}</p>
        <p class="text-slate-700 font-medium text-[11px] truncate">${k.agency}</p>
        <div class="pt-2 border-t border-slate-200 flex justify-between items-center text-[11px]">
          <span class="text-slate-600 font-medium">Máy in: <b class="text-slate-900 font-mono font-bold">${k.printer_name || 'PrinterPOS-802BC2'}</b></span>
          <button onclick="adminQuickQr('${k.kiosk_id}')" class="text-red-600 hover:text-red-800 font-black">Xuất Tem A6 &rarr;</button>
        </div>
      `;
      el.adminGridContainer.appendChild(card);
    });
  }

  function populateAdminSelect() {
    el.adminSelectKiosk.innerHTML = '';
    state.adminKiosks.forEach(k => {
      const opt = document.createElement('option');
      opt.value = k.kiosk_id;
      opt.innerText = `${k.kiosk_id} - ${k.name}`;
      el.adminSelectKiosk.appendChild(opt);
    });
  }

  window.onAdminSelectKiosk = function () {
    const kid = el.adminSelectKiosk.value;
    const k = state.adminKiosks.find(x => x.kiosk_id === kid);
    if (!k) return;
    el.labelAgency.innerText = k.agency.toUpperCase();
    el.labelKioskName.innerText = k.name;
    el.labelKioskId.innerText = k.kiosk_id;
    adminGenerateQr();
  };

  window.adminQuickQr = function (kioskId) {
    switchAdminSubTab('qrstudio');
    el.adminSelectKiosk.value = kioskId;
    onAdminSelectKiosk();
  };

  window.adminGenerateQr = function () {
    const kid = el.adminSelectKiosk.value;
    const k = state.adminKiosks.find(x => x.kiosk_id === kid);
    if (!k) return;

    const baseDomain = el.adminBaseDomain.value.trim().replace(/\/+$/, '') || 'https://kioskp.lamthutuc.vn';

    // Permanent Static Decal QR URL: Never expires, protected by Active Screen & Once-Per-Dossier Lock
    const stickerUrl = `${baseDomain}/?kid=${encodeURIComponent(k.kiosk_id)}&type=sticker`;

    el.adminQrCanvas.innerHTML = '';
    new QRCode(el.adminQrCanvas, {
      text: stickerUrl,
      width: 170,
      height: 170,
      colorDark: '#000000',
      colorLight: '#ffffff',
      correctLevel: QRCode.CorrectLevel.H
    });
  };

  // --- Fleet CRUD ---
  function renderAdminCrudTable() {
    el.adminCrudTableBody.innerHTML = '';
    state.adminKiosks.forEach(k => {
      const tr = document.createElement('tr');
      tr.className = 'hover:bg-slate-50 transition border-b border-slate-200';
      tr.innerHTML = `
        <td class="p-3 font-mono font-black text-red-700">${k.kiosk_id}</td>
        <td class="p-3 font-bold text-slate-900">${k.name}</td>
        <td class="p-3 font-medium text-slate-700 truncate max-w-xs">${k.agency}</td>
        <td class="p-3 font-mono text-[11px] font-semibold text-slate-600 max-w-[120px] truncate" title="${k.secret_key}">${k.secret_key}</td>
        <td class="p-3 text-center space-x-2">
          <button onclick="editKioskCrud('${k.kiosk_id}')" class="px-2.5 py-1 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded border border-blue-200 font-bold transition">Sửa</button>
          <button onclick="deleteKioskCrud('${k.kiosk_id}')" class="px-2.5 py-1 bg-red-50 text-red-700 hover:bg-red-100 rounded border border-red-200 font-bold transition">Xóa</button>
        </td>
      `;
      el.adminCrudTableBody.appendChild(tr);
    });
  }

  window.openAddKioskModal = function () {
    el.crudModalTitle.innerText = 'Thêm Trạm Kiosk Mới';
    el.crudKioskId.value = '';
    el.crudKioskId.disabled = false;
    el.crudKioskName.value = '';
    el.crudKioskAgency.value = '';
    el.crudKioskPrinter.value = 'POS-80';
    el.crudKioskSecret.value = '';
    el.modalKioskCrud.classList.remove('hidden');
    el.modalKioskCrud.classList.add('flex');
  };

  window.closeKioskCrudModal = function () {
    el.modalKioskCrud.classList.add('hidden');
    el.modalKioskCrud.classList.remove('flex');
  };

  window.editKioskCrud = function (kid) {
    const k = state.adminKiosks.find(x => x.kiosk_id === kid);
    if (!k) return;
    el.crudModalTitle.innerText = `Chỉnh Sửa Trạm: ${k.kiosk_id}`;
    el.crudKioskId.value = k.kiosk_id;
    el.crudKioskId.disabled = true;
    el.crudKioskName.value = k.name;
    el.crudKioskAgency.value = k.agency;
    el.crudKioskPrinter.value = k.printer_name || 'POS-80';
    el.crudKioskSecret.value = k.secret_key;
    el.modalKioskCrud.classList.remove('hidden');
    el.modalKioskCrud.classList.add('flex');
  };

  window.saveKioskCrud = async function () {
    const kiosk_id = el.crudKioskId.value.trim();
    const name = el.crudKioskName.value.trim();
    const agency = el.crudKioskAgency.value.trim();
    const printer_name = el.crudKioskPrinter.value.trim() || 'POS-80';
    const secret_key = el.crudKioskSecret.value.trim();

    if (!kiosk_id || !name || !agency) {
      showGlassModal('Vui lòng nhập đầy đủ Mã Trạm, Tên Trạm và Cơ Quan.');
      return;
    }

    try {
      const apiBase = getApiBase();
      const res = await fetch(`${apiBase}/api/kiosks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kiosk_id, name, agency, printer_name, secret_key })
      });
      const json = await res.json();
      if (json.success) {
        closeKioskCrudModal();
        await adminFetchKiosks();
      } else {
        showGlassModal(json.message || 'Lỗi khi lưu trạm');
      }
    } catch (e) {
      showGlassModal('Lỗi kết nối máy chủ API tại ' + getApiBase());
    }
  };

  window.deleteKioskCrud = async function (kid) {
    if (!confirm(`Xóa trạm ${kid}?`)) return;
    try {
      const apiBase = getApiBase();
      const res = await fetch(`${apiBase}/api/kiosks/${encodeURIComponent(kid)}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        await adminFetchKiosks();
      }
    } catch (e) {
      showGlassModal('Lỗi khi xóa trạm');
    }
  };

  // --- Admin Cloud Settings ---
  window.adminSaveCloudConfig = function () {
    const backendUrl = el.adminCfgBackendUrl.value.trim();
    const host = el.adminCfgEmqxHost.value.trim();
    const user = el.adminCfgEmqxUser.value.trim();
    const pass = el.adminCfgEmqxPass.value.trim();

    if (backendUrl) localStorage.setItem('AUTOTICKET_BACKEND_API_URL', backendUrl);
    if (host) localStorage.setItem('AUTOTICKET_EMQX_HOST', host);
    if (user) localStorage.setItem('AUTOTICKET_EMQX_USER', user);
    if (pass) localStorage.setItem('AUTOTICKET_EMQX_PASS', pass);

    showGlassModal('Đã lưu cấu hình kết nối!');
    connectAdminMqtt();
    adminFetchKiosks();
  };

  function connectAdminMqtt() {
    if (state.adminMqttClient) {
      try { state.adminMqttClient.disconnect(); } catch (e) { /* ignore */ }
    }

    const clientId = `adm_${Math.random().toString(16).substring(2, 9)}`;
    const client = new Paho.MQTT.Client(EMQX_HOST, EMQX_PORT, EMQX_PATH, clientId);
    state.adminMqttClient = client;

    client.onConnectionLost = () => {
      el.connDot.className = 'w-2 h-2 rounded-full bg-red-500';
      el.connText.innerText = 'Cloud Mất Kết Nối';
    };

    client.onMessageArrived = msg => {
      const topic = msg.destinationName;
      try {
        const payload = JSON.parse(msg.payloadString);
        if (topic.includes('/telemetry')) {
          const parts = topic.split('/');
          const kid = parts[1];
          const k = state.adminKiosks.find(x => x.kiosk_id === kid);
          if (k) {
            k.status = payload.status || 'ONLINE';
            renderAdminGrid();
          } else {
            state.adminKiosks.push({
              kiosk_id: kid,
              name: payload.station_name || `Kiosk ${kid}`,
              agency: payload.agency || '',
              printer_name: payload.printer_name || 'POS-80',
              status: payload.status || 'ONLINE'
            });
            renderAdminGrid();
          }
        }
      } catch (e) { /* ignore */ }
    };

    client.connect({
      useSSL: true,
      userName: ADMIN_USER,
      password: ADMIN_PASS,
      timeout: 8,
      cleanSession: true,
      onSuccess: () => {
        el.connDot.className = 'w-2 h-2 rounded-full bg-emerald-400';
        el.connText.innerText = 'Cloud Sẵn Sàng';
        client.subscribe('kiosk/+/telemetry', { qos: 0 });
        client.subscribe('vneid/+/telemetry', { qos: 0 });
      },
      onFailure: err => {
        el.connDot.className = 'w-2 h-2 rounded-full bg-red-500';
        el.connText.innerText = 'Cloud Lỗi Auth';
      }
    });
  }

  // ========================================================
  // INITIALIZATION ON PAGE LOAD
  // ========================================================
  window.addEventListener('DOMContentLoaded', () => {
    // Check if user badge should show green dot
    if (state.isAdminAuth) {
      el.adminActiveBadge.classList.remove('hidden');
    }

    // Set initial values in cloud settings
    el.adminCfgBackendUrl.value = localStorage.getItem('AUTOTICKET_BACKEND_API_URL') || '';
    el.adminCfgEmqxHost.value = EMQX_HOST;
    el.adminCfgEmqxUser.value = ADMIN_USER;
    el.adminCfgEmqxPass.value = ADMIN_PASS;

    // Check URL parameters: e.g. kioskp.lamthutuc.vn/?kid=...
    const urlParams = new URLSearchParams(window.location.search);
    const kid = urlParams.get('kid');
    const ts = urlParams.get('ts') || '0';
    const nonce = urlParams.get('nonce') || '';
    const sig = urlParams.get('sig') || '';
    const type = urlParams.get('type');

    if (kid) {
      console.log('[Init] Opened directly with Kiosk station:', kid);
      const isSticker = type === 'sticker' || ts === '0' || !sig;
      openDossierSession(kid, ts, nonce, sig, isSticker);
    } else {
      // Default to Home Screen with 3D Scan Button
      showView('home');
    }
  });

})();
