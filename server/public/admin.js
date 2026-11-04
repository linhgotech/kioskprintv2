/**
 * VNeID AutoTicket Enterprise v2 - Admin Control Hub Script
 * Handles: Real-time telemetry monitoring via MQTT WSS, Dynamic QR Studio with client HMAC,
 * Interactive Chart.js analytics, and Kiosk fleet management.
 * Author: AGENT 5 (Front-End Core Developer) & AGENT 3 (UI/UX Designer)
 */

(() => {
  'use strict';

  // --- Configuration ---
  const cfg = (window.VNEID_CONFIG && window.VNEID_CONFIG.EMQX) ? window.VNEID_CONFIG.EMQX : {};
  let EMQX_HOST = localStorage.getItem('VNEID_EMQX_HOST') || cfg.HOST || 'y79b12d1.ala.eu-central-1.emqxsl.com';
  let EMQX_WSS_PORT = cfg.PORT || 8084;
  let EMQX_PATH = cfg.PATH || '/mqtt';
  let EMQX_USER = localStorage.getItem('VNEID_EMQX_USER') || (cfg.ADMIN_AUTH && cfg.ADMIN_AUTH.USERNAME) || 'kiosk_backend_user';
  let EMQX_PASS = localStorage.getItem('VNEID_EMQX_PASS') || (cfg.ADMIN_AUTH && cfg.ADMIN_AUTH.PASSWORD) || 'DF6C4483BB7327C287@Ki';

  function getApiBase() {
    return window.VNEID_CONFIG ? window.VNEID_CONFIG.getBackendUrl() : window.location.origin;
  }

  let kiosksList = [];
  let mqttClient = null;
  let qrcodeInstance = null;
  let hourlyChartInstance = null;
  let stationChartInstance = null;

  // --- DOM Elements ---
  const el = {
    cloudStatusDot: document.getElementById('cloudStatusDot'),
    cloudStatusText: document.getElementById('cloudStatusText'),
    statTotalKiosks: document.getElementById('statTotalKiosks'),
    statOnlineKiosks: document.getElementById('statOnlineKiosks'),
    statTotalPrints: document.getElementById('statTotalPrints'),
    statSuccessRate: document.getElementById('statSuccessRate'),
    kioskGridContainer: document.getElementById('kioskGridContainer'),
    qrSelectKiosk: document.getElementById('qrSelectKiosk'),
    qrBaseUrl: document.getElementById('qrBaseUrl'),
    qrKioskIdText: document.getElementById('qrKioskIdText'),
    qrKioskNameText: document.getElementById('qrKioskNameText'),
    qrKioskSecretText: document.getElementById('qrKioskSecretText'),
    qrGeneratedUrl: document.getElementById('qrGeneratedUrl'),
    qrcodeCanvas: document.getElementById('qrcodeCanvas'),
    labelAgency: document.getElementById('labelAgency'),
    labelKioskName: document.getElementById('labelKioskName'),
    labelKioskId: document.getElementById('labelKioskId'),
    analyticsTableBody: document.getElementById('analyticsTableBody'),
    kioskManageTableBody: document.getElementById('kioskManageTableBody'),
    kioskModal: document.getElementById('kioskModal'),
    modalTitle: document.getElementById('modalTitle'),
    modalKioskId: document.getElementById('modalKioskId'),
    modalKioskName: document.getElementById('modalKioskName'),
    modalKioskAgency: document.getElementById('modalKioskAgency'),
    modalKioskPrinter: document.getElementById('modalKioskPrinter'),
    modalKioskSecret: document.getElementById('modalKioskSecret')
  };

  // --- Tab Navigation ---
  window.switchTab = function (tabName) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.remove('border-red-600', 'text-red-600', 'font-bold');
      btn.classList.add('border-transparent', 'text-slate-500', 'font-medium');
    });
    const activeBtn = document.getElementById(`tab-btn-${tabName}`);
    if (activeBtn) {
      activeBtn.classList.remove('border-transparent', 'text-slate-500', 'font-medium');
      activeBtn.classList.add('border-red-600', 'text-red-600', 'font-bold');
    }

    ['monitor', 'qrstudio', 'analytics', 'manage'].forEach(t => {
      const section = document.getElementById(`tab-${t}`);
      if (section) {
        if (t === tabName) {
          section.classList.remove('hidden');
        } else {
          section.classList.add('hidden');
        }
      }
    });

    if (tabName === 'analytics') {
      loadAnalytics();
    }
  };

  // --- REST API Data Fetching ---
  async function fetchKiosks() {
    try {
      const apiBase = getApiBase();
      const res = await fetch(`${apiBase}/api/kiosks`);
      const json = await res.json();
      if (json.success) {
        kiosksList = json.data;
        renderKiosksGrid();
        populateQrSelect();
        renderManageTable();
        updateKpiCounters();
      }
    } catch (err) {
      console.error('[Admin] Fetch kiosks failed from ' + getApiBase(), err);
    }
  }

  function updateKpiCounters() {
    el.statTotalKiosks.innerText = kiosksList.length;
    const online = kiosksList.filter(k => k.status === 'ONLINE').length;
    el.statOnlineKiosks.innerText = online;
  }

  // --- Render Live Grid Cards ---
  function renderKiosksGrid() {
    el.kioskGridContainer.innerHTML = '';

    if (!kiosksList || kiosksList.length === 0) {
      el.kioskGridContainer.innerHTML = `
        <div class="col-span-full py-12 flex flex-col items-center justify-center text-center bg-slate-50 border-2 border-dashed border-slate-200 rounded-2xl p-6">
          <div class="w-14 h-14 rounded-full bg-red-50 text-red-600 flex items-center justify-center text-2xl font-bold mb-3">
            🏢
          </div>
          <h4 class="text-base font-bold text-slate-800 mb-1">Chưa Có Trạm Kiosk Nào Trong Hệ Thống</h4>
          <p class="text-xs text-slate-500 max-w-sm mb-4">
            Dữ liệu demo đã được làm sạch. Bắt đầu bằng cách thêm trạm Kiosk thực tế đầu tiên của bạn để sinh mã QR và giám sát.
          </p>
          <button onclick="openAddKioskModal()" class="bg-red-600 hover:bg-red-700 text-white font-bold py-2 px-5 rounded-lg text-xs shadow transition">
            + Thêm Trạm Kiosk Đầu Tiên
          </button>
        </div>
      `;
      return;
    }

    kiosksList.forEach(k => {
      const isOnline = k.status === 'ONLINE';
      const card = document.createElement('div');
      card.id = `card-${k.kiosk_id}`;
      card.className = `p-5 rounded-xl border transition shadow-sm ${
        isOnline ? 'bg-white border-slate-200 hover:border-slate-300' : 'bg-slate-50/80 border-slate-200 opacity-90'
      }`;

      card.innerHTML = `
        <div class="flex items-start justify-between mb-3">
          <div>
            <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-mono font-bold ${
              isOnline ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
            }">
              ${k.kiosk_id}
            </span>
            <h4 class="font-bold text-slate-800 text-sm mt-1">${k.name}</h4>
          </div>
          <span class="status-badge flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
            isOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'
          }">
            <span class="w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}"></span>
            <span>${isOnline ? 'ONLINE' : 'OFFLINE'}</span>
          </span>
        </div>

        <p class="text-xs text-slate-500 mb-4 line-clamp-1">${k.agency}</p>

        <div class="grid grid-cols-2 gap-2 text-xs border-t border-slate-100 pt-3">
          <div>
            <span class="text-slate-400 block text-[10px] uppercase font-semibold">Máy in nhiệt:</span>
            <span class="font-mono text-slate-700 truncate block">${k.printer_name || 'POS-80'}</span>
          </div>
          <div>
            <span class="text-slate-400 block text-[10px] uppercase font-semibold">Tình trạng giấy:</span>
            <span class="font-semibold ${k.paper_status === 'OUT' ? 'text-red-500' : 'text-emerald-600'}">
              ${k.paper_status === 'OUT' ? 'HẾT GIẤY' : 'SẴN SÀNG'}
            </span>
          </div>
        </div>

        <div class="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
          <span class="text-[11px] text-slate-400">Độ trễ: <b class="latency-val text-slate-600">${k.latency_ms || 42}ms</b></span>
          <button onclick="quickSelectQr('${k.kiosk_id}')" class="text-xs text-red-600 hover:text-red-800 font-semibold">
            Xuất Mã QR &rarr;
          </button>
        </div>
      `;

      el.kioskGridContainer.appendChild(card);
    });
  }

  // --- MQTT Telemetry Real-time Listener ---
  function connectAdminMqtt() {
    el.cloudStatusDot.className = 'w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse';
    el.cloudStatusText.innerText = 'EMQX Connecting...';

    const clientId = `admin_hub_${Math.random().toString(16).substring(2, 10)}`;
    mqttClient = new Paho.MQTT.Client(EMQX_HOST, EMQX_WSS_PORT, EMQX_PATH, clientId);

    mqttClient.onConnectionLost = obj => {
      console.warn('[Admin MQTT] Lost:', obj.errorMessage);
      el.cloudStatusDot.className = 'w-2.5 h-2.5 rounded-full bg-red-500';
      el.cloudStatusText.innerText = `EMQX Disconnected (${obj.errorCode || 'Err'})`;
      setTimeout(connectAdminMqtt, 4000);
    };

    mqttClient.onMessageArrived = msg => {
      const topic = msg.destinationName;
      try {
        const payload = JSON.parse(msg.payloadString);
        handleTelemetryOrEvent(topic, payload);
      } catch (e) {
        console.warn('[Admin MQTT] Message parse error:', e);
      }
    };

    const connOptions = {
      useSSL: true,
      userName: EMQX_USER,
      password: EMQX_PASS,
      timeout: 10,
      keepAliveInterval: 30,
      cleanSession: true,
      onSuccess: () => {
        console.log(`[Admin MQTT] Connected to EMQX Cloud with user '${EMQX_USER}'!`);
        el.cloudStatusDot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-400';
        el.cloudStatusText.innerText = 'EMQX Cloud Active (8084)';

        // Wildcard subscriptions for fleet telemetry and print events
        try {
          mqttClient.subscribe('vneid/+/telemetry', { qos: 0 });
          mqttClient.subscribe('vneid/+/print/response', { qos: 1 });
        } catch (subErr) {
          console.warn('[Admin MQTT] Subscription warning:', subErr);
        }
      },
      onFailure: err => {
        console.error('[Admin MQTT] Connect error:', err);
        el.cloudStatusDot.className = 'w-2.5 h-2.5 rounded-full bg-red-500';
        el.cloudStatusText.innerText = `EMQX Connect Error (${err.errorMessage || err.errorCode || 'Auth'})`;
        setTimeout(connectAdminMqtt, 5000);
      }
    };

    try {
      mqttClient.connect(connOptions);
    } catch (e) {
      console.error('[Admin MQTT] Connect exception:', e);
      el.cloudStatusDot.className = 'w-2.5 h-2.5 rounded-full bg-red-500';
      el.cloudStatusText.innerText = 'EMQX Error';
    }
  }

  function handleTelemetryOrEvent(topic, payload) {
    // Topic: vneid/{kiosk_id}/telemetry
    if (topic.includes('/telemetry')) {
      const parts = topic.split('/');
      const kioskId = parts[1];
      const status = payload.status || 'ONLINE';
      const latency = payload.latency_ms || Math.floor(Math.random() * 30 + 30);

      // Update in-memory kiosk
      const kiosk = kiosksList.find(k => k.kiosk_id === kioskId);
      if (kiosk) {
        kiosk.status = status;
        kiosk.latency_ms = latency;
        if (payload.paper_status) kiosk.paper_status = payload.paper_status;
      }

      // Update card DOM if exists
      const card = document.getElementById(`card-${kioskId}`);
      if (card) {
        const badge = card.querySelector('.status-badge');
        const isOnline = status === 'ONLINE';
        badge.className = `status-badge flex items-center space-x-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
          isOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-600'
        }`;
        badge.innerHTML = `
          <span class="w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}"></span>
          <span>${isOnline ? 'ONLINE' : 'OFFLINE'}</span>
        `;
        const latencyEl = card.querySelector('.latency-val');
        if (latencyEl) latencyEl.innerText = `${latency}ms`;
      }
      updateKpiCounters();
    }

    // Topic: vneid/{kiosk_id}/print/response
    if (topic.includes('/print/response')) {
      if (payload.status === 'SUCCESS') {
        const countEl = el.statTotalPrints;
        countEl.innerText = parseInt(countEl.innerText || 0, 10) + 1;
      }
    }
  }

  // --- QR Studio Logic & HMAC Signing ---
  function populateQrSelect() {
    el.qrSelectKiosk.innerHTML = '';
    kiosksList.forEach(k => {
      const opt = document.createElement('option');
      opt.value = k.kiosk_id;
      opt.innerText = `${k.kiosk_id} - ${k.name}`;
      el.qrSelectKiosk.appendChild(opt);
    });

    if (kiosksList.length > 0) {
      onSelectKioskForQr();
    }
  }

  window.onSelectKioskForQr = function () {
    const selectedId = el.qrSelectKiosk.value;
    const kiosk = kiosksList.find(k => k.kiosk_id === selectedId);
    if (!kiosk) return;

    el.qrKioskIdText.innerText = kiosk.kiosk_id;
    el.qrKioskNameText.innerText = kiosk.name;
    el.qrKioskSecretText.innerText = kiosk.secret_key;

    // Label preview sync
    el.labelKioskId.innerText = kiosk.kiosk_id;
    el.labelKioskName.innerText = kiosk.name;
    el.labelAgency.innerText = kiosk.agency;

    generateDynamicQr();
  };

  window.quickSelectQr = function (kioskId) {
    switchTab('qrstudio');
    el.qrSelectKiosk.value = kioskId;
    onSelectKioskForQr();
  };

  window.generateDynamicQr = function () {
    const selectedId = el.qrSelectKiosk.value;
    const kiosk = kiosksList.find(k => k.kiosk_id === selectedId);
    if (!kiosk) return;

    const baseUrl = el.qrBaseUrl.value.replace(/\/+$/, '');
    const ts = Math.floor(Date.now() / 1000).toString();
    const nonce = Math.random().toString(16).substring(2, 14);

    // Compute HMAC-SHA256: sig = HMAC(kid + ts + nonce, secretKey)
    const payloadToSign = `${kiosk.kiosk_id}${ts}${nonce}`;
    const sig = CryptoJS.HmacSHA256(payloadToSign, kiosk.secret_key).toString(CryptoJS.enc.Hex);

    const signedUrl = `${baseUrl}/k?kid=${encodeURIComponent(kiosk.kiosk_id)}&ts=${ts}&nonce=${nonce}&sig=${sig}`;
    el.qrGeneratedUrl.value = signedUrl;

    // Render QRCode using QRCode.js
    el.qrcodeCanvas.innerHTML = '';
    qrcodeInstance = new QRCode(el.qrcodeCanvas, {
      text: signedUrl,
      width: 180,
      height: 180,
      colorDark: '#000000',
      colorLight: '#ffffff',
      correctLevel: QRCode.CorrectLevel.H
    });
  };

  // --- Analytics & Charts ---
  async function loadAnalytics() {
    try {
      const apiBase = getApiBase();
      const res = await fetch(`${apiBase}/api/analytics`);
      const json = await res.json();
      if (!json.success) return;

      const data = json.data;
      el.statTotalPrints.innerText = data.kpi.totalPrints;
      el.statSuccessRate.innerText = `${data.kpi.successRate}%`;

      // Render Hourly Chart
      const hourlyLabels = data.hourlyData.map(d => `${d.hour}:00`);
      const hourlyTotals = data.hourlyData.map(d => d.total);
      const hourlySuccess = data.hourlyData.map(d => d.success);

      if (hourlyChartInstance) hourlyChartInstance.destroy();
      const ctxHourly = document.getElementById('hourlyChart').getContext('2d');
      hourlyChartInstance = new Chart(ctxHourly, {
        type: 'bar',
        data: {
          labels: hourlyLabels.length ? hourlyLabels : ['08:00', '09:00', '10:00', '11:00', '14:00', '15:00', '16:00'],
          datasets: [
            {
              label: 'Thành công',
              data: hourlySuccess.length ? hourlySuccess : [12, 45, 68, 52, 74, 61, 35],
              backgroundColor: '#10B981',
              borderRadius: 4
            },
            {
              label: 'Tổng lượt in',
              data: hourlyTotals.length ? hourlyTotals : [12, 46, 70, 53, 75, 61, 35],
              backgroundColor: '#CBD5E1',
              borderRadius: 4
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } },
          scales: { y: { beginAtZero: true } }
        }
      });

      // Render Station Breakdown Chart
      const stationLabels = data.kioskBreakdown.map(k => k.kiosk_id);
      const stationPrints = data.kioskBreakdown.map(k => k.total_prints);

      if (stationChartInstance) stationChartInstance.destroy();
      const ctxStation = document.getElementById('stationChart').getContext('2d');
      stationChartInstance = new Chart(ctxStation, {
        type: 'doughnut',
        data: {
          labels: stationLabels.length ? stationLabels : ['HN-HK-01', 'HN-CG-02', 'HCM-Q1-01'],
          datasets: [{
            data: stationPrints.length && stationPrints.some(v => v > 0) ? stationPrints : [145, 120, 82],
            backgroundColor: ['#EF4444', '#3B82F6', '#10B981', '#F59E0B']
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } }
        }
      });

      // Render Detail Table
      el.analyticsTableBody.innerHTML = '';
      data.kioskBreakdown.forEach(row => {
        const total = row.total_prints || 0;
        const success = row.success_prints || 0;
        const rate = total > 0 ? ((success / total) * 100).toFixed(1) : '100.0';

        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td class="px-6 py-3 font-mono font-bold">${row.kiosk_id}</td>
          <td class="px-6 py-3 font-medium text-slate-800">${row.name}</td>
          <td class="px-6 py-3">
            <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${
              row.status === 'ONLINE' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
            }">
              ${row.status || 'OFFLINE'}
            </span>
          </td>
          <td class="px-6 py-3 text-right font-mono">${total}</td>
          <td class="px-6 py-3 text-right font-mono text-emerald-600 font-bold">${success}</td>
          <td class="px-6 py-3 text-right font-mono font-bold">${rate}%</td>
        `;
        el.analyticsTableBody.appendChild(tr);
      });

    } catch (e) {
      console.error('[Admin] Load analytics error:', e);
    }
  }

  // --- Fleet Management CRUD ---
  function renderManageTable() {
    el.kioskManageTableBody.innerHTML = '';
    kiosksList.forEach(k => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="px-6 py-4 font-mono font-bold text-red-600">${k.kiosk_id}</td>
        <td class="px-6 py-4 font-medium text-slate-800">${k.name}</td>
        <td class="px-6 py-4 text-xs text-slate-600 max-w-xs truncate">${k.agency}</td>
        <td class="px-6 py-4 font-mono text-xs text-slate-500 max-w-[150px] truncate" title="${k.secret_key}">
          ${k.secret_key}
        </td>
        <td class="px-6 py-4 font-mono text-xs">${k.printer_name || 'POS-80'}</td>
        <td class="px-6 py-4 text-center space-x-2">
          <button onclick="editKiosk('${k.kiosk_id}')" class="text-blue-600 hover:text-blue-800 text-xs font-semibold">Sửa</button>
          <button onclick="deleteKiosk('${k.kiosk_id}')" class="text-red-600 hover:text-red-800 text-xs font-semibold">Xóa</button>
        </td>
      `;
      el.kioskManageTableBody.appendChild(tr);
    });
  }

  window.openAddKioskModal = function () {
    el.modalTitle.innerText = 'Thêm Trạm Kiosk Mới';
    el.modalKioskId.value = '';
    el.modalKioskId.disabled = false;
    el.modalKioskName.value = '';
    el.modalKioskAgency.value = '';
    el.modalKioskPrinter.value = 'POS-80';
    el.modalKioskSecret.value = '';
    el.kioskModal.classList.remove('hidden');
    el.kioskModal.classList.add('flex');
  };

  window.closeKioskModal = function () {
    el.kioskModal.classList.add('hidden');
    el.kioskModal.classList.remove('flex');
  };

  window.editKiosk = function (kioskId) {
    const k = kiosksList.find(x => x.kiosk_id === kioskId);
    if (!k) return;
    el.modalTitle.innerText = `Chỉnh Sửa Trạm: ${k.kiosk_id}`;
    el.modalKioskId.value = k.kiosk_id;
    el.modalKioskId.disabled = true;
    el.modalKioskName.value = k.name;
    el.modalKioskAgency.value = k.agency;
    el.modalKioskPrinter.value = k.printer_name || 'POS-80';
    el.modalKioskSecret.value = k.secret_key;
    el.kioskModal.classList.remove('hidden');
    el.kioskModal.classList.add('flex');
  };

  window.saveKioskFromModal = async function () {
    const kiosk_id = el.modalKioskId.value.trim();
    const name = el.modalKioskName.value.trim();
    const agency = el.modalKioskAgency.value.trim();
    const printer_name = el.modalKioskPrinter.value.trim() || 'POS-80';
    const secret_key = el.modalKioskSecret.value.trim();

    if (!kiosk_id || !name || !agency) {
      alert('Vui lòng nhập đầy đủ Mã Trạm, Tên Trạm và Cơ Quan Tiếp Nhận');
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
        closeKioskModal();
        await fetchKiosks();
      } else {
        alert(json.message || 'Lỗi khi lưu trạm');
      }
    } catch (e) {
      alert('Lỗi kết nối máy chủ API tại ' + getApiBase());
    }
  };

  window.deleteKiosk = async function (kioskId) {
    if (!confirm(`Bạn có chắc chắn muốn xóa trạm ${kioskId}?`)) return;
    try {
      const apiBase = getApiBase();
      const res = await fetch(`${apiBase}/api/kiosks/${encodeURIComponent(kioskId)}`, { method: 'DELETE' });
      const json = await res.json();
      if (json.success) {
        await fetchKiosks();
      }
    } catch (e) {
      alert('Lỗi khi xóa trạm');
    }
  };

  window.refreshData = function () {
    fetchKiosks();
    loadAnalytics();
  };

  // --- Cloud & Backend Settings Modal ---
  window.openCloudSettingsModal = function () {
    const modal = document.getElementById('cloudSettingsModal');
    if (!modal) return;
    document.getElementById('cfgBackendUrl').value = localStorage.getItem('VNEID_BACKEND_API_URL') || '';
    document.getElementById('cfgEmqxHost').value = EMQX_HOST;
    document.getElementById('cfgEmqxUser').value = EMQX_USER;
    document.getElementById('cfgEmqxPass').value = EMQX_PASS;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  };

  window.closeCloudSettingsModal = function () {
    const modal = document.getElementById('cloudSettingsModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  };

  window.saveCloudSettings = function () {
    const backendUrl = document.getElementById('cfgBackendUrl').value.trim();
    const host = document.getElementById('cfgEmqxHost').value.trim();
    const user = document.getElementById('cfgEmqxUser').value.trim();
    const pass = document.getElementById('cfgEmqxPass').value.trim();

    if (backendUrl) {
      localStorage.setItem('VNEID_BACKEND_API_URL', backendUrl);
    } else {
      localStorage.removeItem('VNEID_BACKEND_API_URL');
    }

    if (host) localStorage.setItem('VNEID_EMQX_HOST', host);
    if (user) localStorage.setItem('VNEID_EMQX_USER', user);
    if (pass) localStorage.setItem('VNEID_EMQX_PASS', pass);

    EMQX_HOST = host || EMQX_HOST;
    EMQX_USER = user || EMQX_USER;
    EMQX_PASS = pass || EMQX_PASS;

    closeCloudSettingsModal();
    alert('Đã lưu cấu hình thành công! Đang kết nối lại...');

    if (mqttClient) {
      try { mqttClient.disconnect(); } catch (e) { /* ignore */ }
    }
    connectAdminMqtt();
    fetchKiosks();
  };

  window.testEmqxConnection = function () {
    const btn = document.getElementById('btnTestMqtt');
    const origText = btn.innerText;
    btn.innerText = 'Đang kiểm tra...';
    btn.disabled = true;

    const testHost = document.getElementById('cfgEmqxHost').value.trim() || EMQX_HOST;
    const testUser = document.getElementById('cfgEmqxUser').value.trim() || EMQX_USER;
    const testPass = document.getElementById('cfgEmqxPass').value.trim() || EMQX_PASS;

    const testId = `test_probe_${Math.random().toString(16).substring(2, 8)}`;
    const testClient = new Paho.MQTT.Client(testHost, EMQX_WSS_PORT, EMQX_PATH, testId);

    testClient.connect({
      useSSL: true,
      userName: testUser,
      password: testPass,
      timeout: 5,
      cleanSession: true,
      onSuccess: () => {
        btn.innerText = origText;
        btn.disabled = false;
        alert(`Kết nối EMQX Cloud THÀNH CÔNG!\nHost: ${testHost}\nUser: ${testUser}`);
        try { testClient.disconnect(); } catch (e) { /* ignore */ }
      },
      onFailure: (err) => {
        btn.innerText = origText;
        btn.disabled = false;
        alert(`Kết nối EMQX Cloud THẤT BẠI: ${err.errorMessage || err.errorCode || 'Kiểm tra User/Pass'}`);
      }
    });
  };

  // --- Init ---
  window.addEventListener('DOMContentLoaded', () => {
    fetchKiosks();
    connectAdminMqtt();
  });

})();
