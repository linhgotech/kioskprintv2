/**
 * AutoTicket Enterprise v2 - Chrome/Edge Deep DOM Scraper & Cloud Sync Bridge
 * Specially optimized for dichvucong.dancuquocgia.gov.vn & dichvucong.gov.vn
 * 
 * Features:
 * 1. Deep Input/Label traversing (Extracts from text nodes, disabled inputs, Angular/Vue models)
 * 2. Multi-channel dispatch: Extension Service Worker + Direct Local Agent HTTP/WS
 * 3. Non-blocking retry: Won't permanently lock if agent was starting up
 * 4. On-screen Interactive Floating HUD (Instant visual confirmation for Kiosk officer/citizen)
 */

(() => {
  'use strict';

  // Prevent multiple injections
  if (window.__AUTOTICKET_SCRAPER_LOADED__) return;
  window.__AUTOTICKET_SCRAPER_LOADED__ = true;

  console.log('%c[AutoTicket Enterprise v2] DOM Scraper Activated', 'background: #059669; color: #fff; font-weight: bold; padding: 4px 8px; border-radius: 4px;');

  const LOCAL_AGENT_HTTP = 'http://127.0.0.1:8765';
  const REGEX_DOSSIER = /\b(G01\.[0-9]{3}\.[0-9]{3}-[0-9]{6}-[0-9]{6}|G01[\.\w\d\/-]+|[0-9]{3}\.[0-9]{2}\.[0-9]{2}\.[A-Z0-9\.-]+|[A-Z]{1,3}\.[0-9]{6}\.[0-9]{4})\b/i;
  const REGEX_CCCD = /\b0[0-9]{11}\b/;
  const REGEX_PHONE = /\b(0[35789][0-9]{8})\b/;

  let lastDispatchedCode = '';
  let lastDispatchedHash = '';
  let isAgentOnline = false;
  let scrapeTimer = null;
  let currentDossier = null;

  // ========================================================
  // 1. ADVANCED DOM FIELD EXTRACTOR
  // ========================================================
  function extractDossierFromPage() {
    try {
      const pageText = document.body ? document.body.innerText : '';
      if (!pageText || pageText.length < 50) return null;

      // ----------------------------------------------------
      // Step A: Find Dossier Code (Mã số hồ sơ)
      // ----------------------------------------------------
      let dossierCode = null;

      // Strategy A1: Big Headings & Title elements
      const headings = document.querySelectorAll('h1, h2, h3, h4, .title, .dossier-code, [class*="code"], [id*="code"], strong, b');
      for (const el of headings) {
        const text = (el.innerText || el.textContent || '').trim();
        // Specifically look for G01 format first (like G01.917.801-261103-890100)
        const matchG01 = text.match(/\b(G01\.[0-9]{3}\.[0-9]{3}-[0-9]{6}-[0-9]{6})\b/i);
        if (matchG01) {
          dossierCode = matchG01[1].toUpperCase();
          break;
        }
        const matchGen = text.match(REGEX_DOSSIER);
        if (matchGen && !matchGen[0].includes('@')) {
          dossierCode = matchGen[0].toUpperCase();
          break;
        }
      }

      // Strategy A2: Query in inputs
      if (!dossierCode) {
        const inputs = document.querySelectorAll('input, textarea');
        for (const input of inputs) {
          const val = (input.value || '').trim();
          const match = val.match(REGEX_DOSSIER);
          if (match) {
            dossierCode = match[0].toUpperCase();
            break;
          }
        }
      }

      // Strategy A3: Full text regex
      if (!dossierCode) {
        const bodyMatch = pageText.match(REGEX_DOSSIER);
        if (bodyMatch) {
          dossierCode = bodyMatch[0].toUpperCase();
        }
      }

      if (!dossierCode) {
        return null;
      }

      // ----------------------------------------------------
      // Step B: Crawl All Inputs & Correlate Context Labels
      // ----------------------------------------------------
      let citizenName = '';
      let cccd = '';
      let phone = '';
      let agency = '';
      let procedure = '';

      const allInputs = Array.from(document.querySelectorAll('input, select, textarea'));

      for (const el of allInputs) {
        const val = (el.value || '').trim();
        if (!val) continue;

        // Gather surrounding context labels
        let context = '';

        // 1. Linked <label for="id">
        if (el.id) {
          const lbl = document.querySelector(`label[for="${el.id}"]`);
          if (lbl) context += ' ' + lbl.innerText;
        }

        // 2. Parent container text
        let parent = el.parentElement;
        let depth = 0;
        while (parent && depth < 3) {
          const clone = parent.cloneNode(true);
          // remove inputs from clone to only keep label text
          clone.querySelectorAll('input, select, textarea').forEach(i => i.remove());
          context += ' ' + (clone.innerText || '');
          parent = parent.parentElement;
          depth++;
        }

        // 3. Attributes
        context += ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.name || '') + ' ' + (el.id || '');
        context = context.toLowerCase().replace(/\s+/g, ' ');

        // --- MATCH CITIZEN NAME ---
        if (!citizenName) {
          const isNameLabel = context.includes('họ và tên') || context.includes('họ tên') || context.includes('người nộp') || context.includes('người khai') || context.includes('chủ tài khoản');
          const isNotHouseholdHead = !context.includes('chủ hộ') && !context.includes('cha') && !context.includes('mẹ') && !context.includes('vợ') && !context.includes('chồng');
          
          if (isNameLabel && isNotHouseholdHead) {
            // Must not be a number or date
            if (!val.match(/^[0-9\/\-\.]+$/) && val.length >= 4 && val.length <= 50) {
              citizenName = val.toUpperCase();
            }
          }
        }

        // --- MATCH CCCD (12 digits starting with 0) ---
        if (!cccd && val.match(/^0[0-9]{11}$/)) {
          const isCccdLabel = context.includes('định danh') || context.includes('cccd') || context.includes('đdcn') || context.includes('cmnd');
          const isNotHouseholdHead = !context.includes('chủ hộ');
          if (isCccdLabel && isNotHouseholdHead) {
            cccd = val;
          }
        }

        // --- MATCH PHONE (10 digits starting with 03,05,07,08,09) ---
        if (!phone && val.match(/^0[35789][0-9]{8}$/)) {
          const isPhoneLabel = context.includes('điện thoại') || context.includes('sđt') || context.includes('liên hệ') || context.includes('mobile');
          if (isPhoneLabel) {
            phone = val;
          }
        }

        // --- MATCH AGENCY ---
        if (!agency) {
          const isAgencyLabel = context.includes('cơ quan thực hiện') || context.includes('đơn vị tiếp nhận') || context.includes('nơi tiếp nhận');
          if (isAgencyLabel && val.length > 3) {
            agency = val;
          }
        }
      }

      // ----------------------------------------------------
      // Step C: Fallback Scanners (if inputs didn't yield)
      // ----------------------------------------------------
      if (!citizenName) {
        // Look for plain text labels "Họ và tên: NGUYEN VAN A"
        const nameMatches = pageText.match(/(?:Họ và tên|Họ tên|Người nộp|Chủ hồ sơ)\s*[:\*\-]?\s*([A-ZÀ-Ỹ\s]{4,35})/i);
        if (nameMatches && nameMatches[1]) {
          const cand = nameMatches[1].trim().split('\n')[0].trim();
          if (cand.length >= 4 && !cand.toLowerCase().includes('ngày')) {
            citizenName = cand.toUpperCase();
          }
        }
      }

      if (!cccd) {
        const cccdMatch = pageText.match(REGEX_CCCD);
        if (cccdMatch) cccd = cccdMatch[0];
      }

      if (!phone) {
        const phoneMatch = pageText.match(REGEX_PHONE);
        if (phoneMatch) phone = phoneMatch[0];
      }

      if (!agency) {
        // Look for headings with Công an / UBND / Bộ phận tiếp nhận
        const agencyEls = document.querySelectorAll('h1, h2, h3, select, .agency-name, [class*="agency"]');
        for (const el of agencyEls) {
          const t = (el.value || el.innerText || '').trim();
          const low = t.toLowerCase();
          if ((low.includes('công an') || low.includes('ubnd') || low.includes('bộ phận tiếp nhận') || low.includes('phường')) && t.length < 80) {
            agency = t;
            break;
          }
        }
      }

      // Find Procedure Name
      const titleEls = document.querySelectorAll('h1, h2, .page-title, [class*="title"]');
      for (const el of titleEls) {
        const t = (el.innerText || '').trim();
        if (t.toLowerCase().includes('hồ sơ') || t.toLowerCase().includes('đăng ký') || t.toLowerCase().includes('thủ tục')) {
          procedure = t.replace(/\n.*$/, '').trim();
          break;
        }
      }

      return {
        type: 'DOSSIER_DETECTED',
        dossier_code: dossierCode,
        citizen_name: citizenName || 'NGƯỜI NỘP HỒ SƠ',
        cccd: cccd || '',
        phone: phone || '',
        agency: agency || 'Công an Phường Ninh Kiều',
        procedure: procedure || 'Thủ tục Dịch vụ công',
        url: window.location.href,
        timestamp: Date.now()
      };

    } catch (err) {
      console.error('[AutoTicket Scraper] Extraction error:', err);
      return null;
    }
  }

  // ========================================================
  // 2. DISPATCH PIPELINE (Service Worker + Local Agent HTTP)
  // ========================================================
  async function dispatchDossier(dossier, isManual = false) {
    if (!dossier || !dossier.dossier_code) return;

    const hash = `${dossier.dossier_code}_${dossier.citizen_name}_${dossier.cccd}`;
    // If auto-scraping and already successfully dispatched this exact data, skip
    if (!isManual && hash === lastDispatchedHash) {
      return;
    }

    console.log('[AutoTicket Scraper] Dispatched Payload:', dossier);
    currentDossier = dossier;
    updateHudDisplay(dossier, 'DISPATCHING');

    let dispatchSuccess = false;

    // Pathway 1: Extension Background Service Worker
    try {
      if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: 'DOSSIER_DETECTED', payload: dossier }, (resp) => {
          if (resp && resp.status === 'DISPATCHED') {
            console.log('[AutoTicket Scraper] Background SW confirmed dispatch to Agent!');
            dispatchSuccess = true;
            isAgentOnline = true;
            lastDispatchedCode = dossier.dossier_code;
            lastDispatchedHash = hash;
            updateHudDisplay(dossier, 'SUCCESS');
          }
        });
      }
    } catch (e) {
      console.warn('[AutoTicket Scraper] SW message error:', e.message);
    }

    // Pathway 2: Direct HTTP POST to Local Agent (:8765)
    try {
      const res = await fetch(LOCAL_AGENT_HTTP, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dossier)
      });
      if (res.ok) {
        console.log('[AutoTicket Scraper] Direct HTTP to Local Agent succeeded!');
        dispatchSuccess = true;
        isAgentOnline = true;
        lastDispatchedCode = dossier.dossier_code;
        lastDispatchedHash = hash;
        updateHudDisplay(dossier, 'SUCCESS');
      }
    } catch (e) {
      // Direct HTTP may be blocked by mixed-content in some browsers, SW handles it
    }

    // Pathway 3: Direct WebSocket fallback
    try {
      const ws = new WebSocket('ws://127.0.0.1:8765');
      ws.onopen = () => {
        ws.send(JSON.stringify(dossier));
        isAgentOnline = true;
        dispatchSuccess = true;
        lastDispatchedCode = dossier.dossier_code;
        lastDispatchedHash = hash;
        updateHudDisplay(dossier, 'SUCCESS');
        setTimeout(() => ws.close(), 500);
      };
    } catch (e) {
      // ignore
    }

    // Set fallback status after 1.5s
    setTimeout(() => {
      if (!dispatchSuccess && (!lastDispatchedHash || lastDispatchedHash !== hash)) {
        updateHudDisplay(dossier, 'PENDING');
      }
    }, 1500);
  }

  // ========================================================
  // 3. INTERACTIVE ON-SCREEN FLOATING HUD WIDGET
  // ========================================================
  let hudContainer = null;

  function injectFloatingHud() {
    if (document.getElementById('autoticket-floating-hud')) return;

    hudContainer = document.createElement('div');
    hudContainer.id = 'autoticket-floating-hud';
    hudContainer.style.cssText = `
      position: fixed;
      bottom: 20px;
      right: 20px;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      line-height: 1.4;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5), 0 8px 10px -6px rgba(0, 0, 0, 0.4);
      border-radius: 12px;
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #1e293b;
      min-width: 320px;
      max-width: 380px;
      overflow: hidden;
      transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
    `;

    hudContainer.innerHTML = `
      <div id="at-hud-header" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; background: #1e293b; cursor: pointer; border-bottom: 1px solid #334155;">
        <div style="display: flex; align-items: center; gap: 8px;">
          <span id="at-hud-dot" style="width: 10px; height: 10px; border-radius: 50%; background: #10b981; display: inline-block; box-shadow: 0 0 8px #10b981;"></span>
          <span style="font-weight: 700; color: #f8fafc; letter-spacing: 0.3px;">AutoTicket Kiosk v2</span>
        </div>
        <div style="display: flex; align-items: center; gap: 8px;">
          <span id="at-hud-badge" style="font-size: 11px; padding: 2px 6px; border-radius: 4px; background: rgba(16, 185, 129, 0.2); color: #34d399; font-weight: 600;">Đang quét...</span>
          <button id="at-hud-toggle" style="background: none; border: none; color: #94a3b8; font-size: 14px; cursor: pointer; padding: 0;">✕</button>
        </div>
      </div>
      <div id="at-hud-body" style="padding: 12px 14px;">
        <div id="at-hud-info" style="margin-bottom: 10px;">
          <div style="color: #94a3b8; font-size: 11px;">MÃ SỐ HỒ SƠ PHÁT HIỆN:</div>
          <div id="at-hud-code" style="font-size: 15px; font-weight: 800; color: #38bdf8; word-break: break-all; margin: 2px 0 6px 0;">Đang quét màn hình...</div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; font-size: 12px; background: #1e293b; padding: 8px; border-radius: 6px;">
            <div><span style="color: #94a3b8;">Họ tên:</span> <strong id="at-hud-name" style="color: #f1f5f9;">--</strong></div>
            <div><span style="color: #94a3b8;">CCCD:</span> <strong id="at-hud-cccd" style="color: #f1f5f9;">--</strong></div>
            <div style="grid-column: span 2;"><span style="color: #94a3b8;">Cơ quan:</span> <span id="at-hud-agency" style="color: #cbd5e1;">--</span></div>
          </div>
        </div>
        <div style="display: flex; gap: 8px;">
          <button id="at-hud-btn-sync" style="flex: 1; background: #059669; hover: background: #047857; color: white; border: none; padding: 8px 12px; border-radius: 6px; font-weight: 700; font-size: 12px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; box-shadow: 0 4px 6px -1px rgba(5, 150, 105, 0.4);">
            <span>📲</span> <span>ĐỒNG BỘ LÊN ĐIỆN THOẠI</span>
          </button>
        </div>
        <div id="at-hud-status" style="font-size: 10px; color: #64748b; text-align: center; margin-top: 6px;">Tự động đẩy dữ liệu khi phát hiện hồ sơ mới</div>
      </div>
    `;

    document.body.appendChild(hudContainer);

    // Event Listeners
    document.getElementById('at-hud-btn-sync').onclick = () => {
      const d = extractDossierFromPage();
      if (d) {
        dispatchDossier(d, true);
      } else {
        alert('Chưa nhận diện được mã hồ sơ trên trang hiện tại. Vui lòng mở chi tiết hồ sơ dịch vụ công.');
      }
    };

    let isCollapsed = false;
    document.getElementById('at-hud-toggle').onclick = (e) => {
      e.stopPropagation();
      const body = document.getElementById('at-hud-body');
      isCollapsed = !isCollapsed;
      body.style.display = isCollapsed ? 'none' : 'block';
      document.getElementById('at-hud-toggle').innerText = isCollapsed ? '▲' : '✕';
    };

    document.getElementById('at-hud-header').onclick = () => {
      if (isCollapsed) {
        document.getElementById('at-hud-body').style.display = 'block';
        isCollapsed = false;
        document.getElementById('at-hud-toggle').innerText = '✕';
      }
    };
  }

  function updateHudDisplay(dossier, state) {
    if (!hudContainer) injectFloatingHud();

    const codeEl = document.getElementById('at-hud-code');
    const nameEl = document.getElementById('at-hud-name');
    const cccdEl = document.getElementById('at-hud-cccd');
    const agencyEl = document.getElementById('at-hud-agency');
    const badgeEl = document.getElementById('at-hud-badge');
    const dotEl = document.getElementById('at-hud-dot');
    const statusEl = document.getElementById('at-hud-status');

    if (dossier) {
      if (codeEl) codeEl.innerText = dossier.dossier_code || '--';
      if (nameEl) nameEl.innerText = dossier.citizen_name || '--';
      if (cccdEl) cccdEl.innerText = dossier.cccd ? `${dossier.cccd.slice(0, 4)}***${dossier.cccd.slice(-2)}` : '--';
      if (agencyEl) agencyEl.innerText = dossier.agency || '--';
    }

    if (state === 'SUCCESS') {
      if (dotEl) { dotEl.style.background = '#10b981'; dotEl.style.boxShadow = '0 0 8px #10b981'; }
      if (badgeEl) {
        badgeEl.style.background = 'rgba(16, 185, 129, 0.25)';
        badgeEl.style.color = '#34d399';
        badgeEl.innerText = 'ĐÃ ĐỒNG BỘ';
      }
      if (statusEl) statusEl.innerText = `Đã gửi Cloud lúc ${new Date().toLocaleTimeString('vi-VN')} - Sẵn sàng in!`;
    } else if (state === 'DISPATCHING') {
      if (dotEl) { dotEl.style.background = '#38bdf8'; dotEl.style.boxShadow = '0 0 8px #38bdf8'; }
      if (badgeEl) {
        badgeEl.style.background = 'rgba(56, 189, 248, 0.25)';
        badgeEl.style.color = '#38bdf8';
        badgeEl.innerText = 'Đang đồng bộ...';
      }
      if (statusEl) statusEl.innerText = 'Đang đẩy dữ liệu qua Agent & Cloud IoT...';
    } else if (state === 'PENDING') {
      if (dotEl) { dotEl.style.background = '#f59e0b'; dotEl.style.boxShadow = '0 0 8px #f59e0b'; }
      if (badgeEl) {
        badgeEl.style.background = 'rgba(245, 158, 11, 0.25)';
        badgeEl.style.color = '#fbbf24';
        badgeEl.innerText = 'Đang kết nối lại Agent';
      }
      if (statusEl) statusEl.innerText = 'Đang kiểm tra tiến trình nền Kiosk Agent...';
    }
  }

  // ========================================================
  // 4. CONTINUOUS MONITORING & MUTATION OBSERVER
  // ========================================================
  let consecutiveMisses = 0;

  // Lớp 3: Auto-Purge on Exit (Khi công dân rời trang hoặc đóng trang)
  function notifySessionPurge() {
    try {
      if (lastDispatchedCode) {
        lastDispatchedCode = '';
        lastDispatchedHash = '';
        const purgePayload = { action: 'CLEAR_SESSION', status: 'SESSION_CLOSED', dossier_code: '' };
        if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({ type: 'CLEAR_SESSION', payload: purgePayload });
        }
        fetch('http://127.0.0.1:8765/clear', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(purgePayload),
          keepalive: true
        }).catch(() => {});
      }
    } catch (e) {}
  }

  window.addEventListener('beforeunload', notifySessionPurge);
  window.addEventListener('popstate', notifySessionPurge);

  function runScrapeCycle() {
    const dossier = extractDossierFromPage();
    if (dossier && dossier.dossier_code) {
      consecutiveMisses = 0;
      dispatchDossier(dossier, false);
    } else {
      consecutiveMisses++;
      if (consecutiveMisses >= 2 && lastDispatchedCode) {
        notifySessionPurge();
      }
    }
  }

  function scheduleScrape(delay = 400) {
    if (scrapeTimer) clearTimeout(scrapeTimer);
    scrapeTimer = setTimeout(runScrapeCycle, delay);
  }

  // Listen to DOM additions for SPA
  const observer = new MutationObserver((mutations) => {
    scheduleScrape(500);
  });

  // Start observation
  if (document.body) {
    injectFloatingHud();
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    // First immediate run
    setTimeout(runScrapeCycle, 300);
  } else {
    window.addEventListener('DOMContentLoaded', () => {
      injectFloatingHud();
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      setTimeout(runScrapeCycle, 300);
    });
  }

  // Fallback Polling every 3s
  setInterval(runScrapeCycle, 3000);

})();
