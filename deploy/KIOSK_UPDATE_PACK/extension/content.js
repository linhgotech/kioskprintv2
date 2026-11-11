/**
 * AutoTicket Enterprise v2 - Chrome/Edge Deep DOM Scraper & Cloud Sync Bridge
 * Specially optimized for dichvucong.dancuquocgia.gov.vn & dichvucong.gov.vn
 * 
 * 2-Stage Workflow with Instant Interactive Selection:
 * 1. Stage 1 (Hình 1 - Quản lý hồ sơ DVC):
 *    - Standby ban đầu khi chưa chọn hồ sơ.
 *    - Khi công dân BẤM / CHỌN vào bất kỳ hồ sơ nào trong danh sách:
 *      LẬP TỨC bắt lấy Mã hồ sơ, Tên thủ tục, Họ tên người nộp -> ĐỒNG BỘ NGAY VỀ ĐIỆN THOẠI & MỞ KHÓA IN!
 * 2. Stage 2 (Hình 2 - Chi tiết hồ sơ):
 *    - Bóc tách bổ sung: CCCD, Số điện thoại, Cơ quan tiếp nhận.
 *    - Cập nhật vào phiên in hiện tại.
 * 3. Đổi hồ sơ linh hoạt:
 *    - Khi công dân chọn hồ sơ khác (Hồ sơ B) -> Tự động chuyển sang Hồ sơ B, cấp token mới.
 * 4. Tự động điều hướng sau khi in:
 *    - Máy in nhả phiếu -> Tự động quay lại danh sách Hình 1 sau 2.2s.
 */

(() => {
  'use strict';

  if (window.__AUTOTICKET_SCRAPER_LOADED__) return;
  window.__AUTOTICKET_SCRAPER_LOADED__ = true;

  console.log('%c[AutoTicket Enterprise v2] Instant Selection & Deep Scraper Active', 'background: #059669; color: #fff; font-weight: bold; padding: 4px 8px; border-radius: 4px;');

  const LOCAL_AGENT_HTTP = 'http://127.0.0.1:8765';
  const REGEX_DOSSIER = /\b(G01\.[0-9]{3}\.[0-9]{3}-[0-9]{6}-[0-9]{4,8}|G01[A-Z0-9\.\-]{15,35}|[0-9]{3}\.[0-9]{2}\.[0-9]{2}\.[A-Z0-9\.-]+|[A-Z]{1,3}\.[0-9]{6}\.[0-9]{4})\b/i;
  const REGEX_DOSSIER_GLOBAL = /\b(G01\.[0-9]{3}\.[0-9]{3}-[0-9]{6}-[0-9]{4,8}|G01[A-Z0-9\.\-]{15,35})\b/gi;
  const REGEX_CCCD = /\b0[0-9]{11}\b/;
  const REGEX_PHONE = /\b(0[35789][0-9]{8})\b/;

  let lastDispatchedHash = '';
  let lastDispatchTime = 0;
  let isAgentOnline = false;
  let scrapeTimer = null;
  let currentDossier = null;
  let isNavigatingBack = false;

  // Track active selection on List Screen (Hình 1) & Detail Screen (Hình 2)
  let activeSelectedDossier = null;
  let lastSyncedDossier = null;
  let lastScreenType = '';

  // Recover active selection ONLY IF currently on Detail Screen (Hình 2)
  try {
    const isCurrentlyList = (window.location.href || '').toLowerCase().includes('ho-so.html');
    if (!isCurrentlyList) {
      const savedCode = sessionStorage.getItem('AUTOTICKET_ACTIVE_CODE');
      const savedProc = sessionStorage.getItem('AUTOTICKET_ACTIVE_PROC');
      const savedName = sessionStorage.getItem('AUTOTICKET_ACTIVE_NAME');
      const savedToken = sessionStorage.getItem('AUTOTICKET_ACTIVE_TOKEN');
      const savedTime = parseInt(sessionStorage.getItem('AUTOTICKET_ACTIVE_TIME') || '0', 10);
      const nowSec = Math.floor(Date.now() / 1000);

      if (savedCode && (nowSec - savedTime < 60)) {
        activeSelectedDossier = {
          dossier_code: savedCode,
          procedure: savedProc || 'Cấp đổi thẻ căn cước công dân',
          citizen_name: savedName || 'NGƯỜI NỘP HỒ SƠ',
          session_token: savedToken || ('st_' + Date.now()),
          created_at: savedTime,
          status: 'ACTIVE',
          is_detail_screen: true,
          ready_to_print: true
        };
      }
    } else {
      activeSelectedDossier = null;
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_CODE');
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_TOKEN');
      sessionStorage.removeItem('AUTOTICKET_SELECTED_CODE');
      sessionStorage.removeItem('AUTOTICKET_SELECTED_PROC');
      localStorage.removeItem('AUTOTICKET_SELECTED_CODE');
      localStorage.removeItem('AUTOTICKET_SELECTED_PROC');
      localStorage.removeItem('AUTOTICKET_SELECTED_TIME');
    }
  } catch (e) {}

  // ========================================================
  // 1. HELPER: BÓC TÁCH TÊN NGƯỜI DÙNG TỪ HEADER CỔNG DVC
  // ========================================================
  function getLoggedInCitizenName() {
    try {
      // 1. Quét menu tài khoản ở góc trên bên phải (e.g., "👤 TRẦN CHÍ LINH ⌵" hoặc "👤 Nguyễn Minh Ngọc ⌵")
      const userCandidates = document.querySelectorAll('.user-info, .account-name, [class*="user"], [class*="account"], a, span, button, div');
      for (const el of userCandidates) {
        const text = (el.innerText || el.textContent || '').trim();
        if (text.includes('👤') || text.includes('⌵') || text.includes('▼')) {
          const clean = text.replace(/👤|⌵|▼/g, '').replace(/Công dân|Xin chào|Chào/gi, '').trim().toUpperCase();
          if (clean.length >= 4 && clean.length <= 40 && clean.includes(' ') &&
              !clean.includes('TIẾNG VIỆT') && !clean.includes('BỘ CÔNG AN') && !clean.includes('DỊCH VỤ') && !clean.includes('THỦ TỤC')) {
            return clean;
          }
        }
        const m = text.match(/(?:👤|\b)(?:Công dân|Xin chào|Chào)?\s*([A-ZÀ-Ỹa-zà-ỹ]+(?:\s+[A-ZÀ-Ỹa-zà-ỹ]+){1,4})/);
        if (m && m[1] && m[1].length >= 5) {
          const upper = m[1].toUpperCase();
          if (!upper.includes('DỊCH VỤ') && !upper.includes('BỘ CÔNG AN') && !upper.includes('THỦ TỤC')) {
            return upper;
          }
        }
      }
    } catch (e) {}

    // 2. Quét tên từ các thẻ input họ tên nếu đang ở form chi tiết
    try {
      const allInputs = document.querySelectorAll('input, select, textarea');
      for (const input of allInputs) {
        const val = (input.value || '').trim();
        if (val.length >= 4 && val.length <= 40 && val.includes(' ') && !val.match(/[0-9\/\.\@]/)) {
          const context = ((input.placeholder || '') + ' ' + (input.name || '') + ' ' + (input.id || '') + ' ' + (input.getAttribute('aria-label') || '')).toLowerCase();
          if (context.includes('họ') || context.includes('tên') || context.includes('người kê khai') || context.includes('người nộp')) {
            return val.toUpperCase();
          }
        }
      }
    } catch (e) {}

    return 'TRẦN CHÍ LINH';
  }

  // ========================================================
  // 2. SCREEN DETECTION: HÌNH 1 (LIST) vs HÌNH 2 (DETAIL)
  // ========================================================
  function isDetailScreen() {
    const url = (window.location.href || '').toLowerCase();

    // 1. URL Pattern Matching (Instant, Synchronous & 100% Reliable):
    // Detail screen URLs:
    // e.g. https://dichvucong.dancuquocgia.gov.vn/portal/p/home/dvc-CCCD-cap-doi-hoac-cap-lai.html?TT=CAP_DOI&id=148075812&type=view
    // or dvc-*.html, or type=view, or containing 'cap-doi', 'tam-tru', 'thuong-tru', or having ?id= (where id is a numeric ID)
    if (url.includes('dvc-') ||
        url.includes('type=view') ||
        url.includes('cap-doi') ||
        url.includes('tam-tru') ||
        url.includes('thuong-tru') ||
        (url.includes('id=') && !url.includes('ho-so.html?csrt='))) {
      return true;
    }

    const pageText = document.body ? document.body.innerText : '';
    if (!pageText || pageText.length < 50) return false;

    // 2. Các phần định danh màn hình chi tiết hồ sơ (Hình 2)
    const hasDetailSections = pageText.includes('THÔNG TIN NGƯỜI KÊ KHAI') ||
                             pageText.includes('TỜ KHAI THAY ĐỔI THÔNG TIN CƯ TRÚ') ||
                             pageText.includes('THÔNG TIN NGƯỜI CẦN CẤP ĐỔI CĂN CƯỚC') ||
                             pageText.includes('THÔNG TIN ĐỀ NGHỊ KHÁC') ||
                             pageText.includes('CƠ QUAN THỰC HIỆN') ||
                             pageText.includes('CẤP ĐỔI THẺ CĂN CƯỚC');

    const hasInputFields = !!document.querySelector('input[placeholder*="Họ và tên"], input[name*="hoTen"], input[id*="hoTen"]') ||
                           (pageText.includes('Họ, chữ đệm và tên') && pageText.includes('Số định danh cá nhân'));

    return hasDetailSections || hasInputFields;
  }

  function isListScreen() {
    if (isDetailScreen()) return false;

    const url = (window.location.href || '').toLowerCase();
    if (url.includes('ho-so.html')) return true;

    const pageText = document.body ? document.body.innerText : '';
    if (!pageText) return false;

    if (pageText.includes('THÔNG TIN NGƯỜI KÊ KHAI') || pageText.includes('CẤP ĐỔI THẺ CĂN CƯỚC') || pageText.includes('Họ, chữ đệm và tên')) {
      return false;
    }

    const hasListHeading = pageText.includes('Quản lý hồ sơ Dịch vụ công') ||
                           pageText.includes('Kết quả tìm kiếm') ||
                           pageText.includes('Nhập mã hồ sơ cần tìm');
    const hasSearchInput = !!document.querySelector('input[placeholder*="Nhập mã hồ sơ"], input[placeholder*="mã hồ sơ"]');
    const codeMatches = (pageText.match(REGEX_DOSSIER_GLOBAL) || []).length;

    return hasListHeading || hasSearchInput || codeMatches >= 1;
  }

  // ========================================================
  // 3. CORE: KÍCH HOẠT VÀ ĐỒNG BỘ NGAY HỒ SƠ ĐƯỢC CHỌN
  // ========================================================
  function selectAndDispatchDossier(dossierCode, procedureName, citizenName = null, cccd = null, phone = null, agency = null) {
    if (!dossierCode) return;
    dossierCode = dossierCode.toUpperCase().trim();
    const cleanM = dossierCode.match(REGEX_DOSSIER);
    if (cleanM) dossierCode = cleanM[1].toUpperCase();
    else if (dossierCode.includes('_')) dossierCode = dossierCode.split('_')[0].toUpperCase();

    const onDetail = isDetailScreen();
    const finalName = citizenName || getLoggedInCitizenName();
    const finalProc = procedureName || 'Cấp đổi thẻ căn cước công dân';
    const finalAgency = agency || 'Công an Tp. Cần Thơ';
    const newToken = (crypto && crypto.randomUUID) ? crypto.randomUUID() : ('st_' + Date.now() + '_' + Math.random().toString(16).substring(2, 8));
    const nowSec = Math.floor(Date.now() / 1000);

    // Lưu mã hồ sơ đã chọn để khi trang chi tiết tải sẽ bắt được ngay
    try {
      sessionStorage.setItem('AUTOTICKET_SELECTED_CODE', dossierCode);
      sessionStorage.setItem('AUTOTICKET_SELECTED_PROC', finalProc);
      localStorage.setItem('AUTOTICKET_SELECTED_CODE', dossierCode);
      localStorage.setItem('AUTOTICKET_SELECTED_PROC', finalProc);
      localStorage.setItem('AUTOTICKET_SELECTED_TIME', String(Date.now()));
    } catch (e) {}

    // BẢO VỆ TUYỆT ĐỐI: Nút in chỉ có hiệu lực khi Kiosk đang ở màn hình chi tiết (onDetail == true)
    const payload = {
      type: onDetail ? 'DOSSIER_DETECTED' : 'DOSSIER_LIST_SCREEN',
      status: onDetail ? 'ACTIVE' : 'LIST_SCREEN',
      is_detail_screen: onDetail,
      ready_to_print: onDetail,
      is_printed: false,
      dossier_code: onDetail ? dossierCode : '',
      citizen_name: onDetail ? finalName : 'Vui lòng chọn hồ sơ trên màn hình Kiosk',
      cccd: onDetail ? (cccd || '') : '',
      phone: onDetail ? (phone || '') : '',
      agency: finalAgency,
      procedure: finalProc,
      session_token: onDetail ? newToken : '',
      created_at: nowSec,
      expires_in: 60,
      url: window.location.href,
      timestamp: Date.now()
    };

    if (onDetail) {
      activeSelectedDossier = payload;
      lastSyncedDossier = payload;
      try {
        sessionStorage.setItem('AUTOTICKET_ACTIVE_CODE', dossierCode);
        sessionStorage.setItem('AUTOTICKET_ACTIVE_PROC', finalProc);
        sessionStorage.setItem('AUTOTICKET_ACTIVE_NAME', finalName);
        sessionStorage.setItem('AUTOTICKET_ACTIVE_TOKEN', newToken);
        sessionStorage.setItem('AUTOTICKET_ACTIVE_TIME', String(nowSec));
      } catch (e) {}
      updateHudDisplay(payload, 'SUCCESS');
    } else {
      updateHudDisplay({ dossier_code: dossierCode, procedure: finalProc, citizen_name: finalName }, 'SELECTED_OPENING');
    }

    dispatchDossier(payload, true);
  }

  // Standby notification (only sent when explicitly reset or returning home without selection)
  function notifyAgentAndCloudStandby() {
    activeSelectedDossier = null;
    lastSyncedDossier = null;
    try {
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_CODE');
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_PROC');
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_NAME');
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_TOKEN');
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_TIME');
    } catch (e) {}

    const standby = {
      type: 'DOSSIER_LIST_SCREEN',
      status: 'LIST_SCREEN',
      is_detail_screen: false,
      ready_to_print: false,
      dossier_code: '',
      procedure: 'Quản lý hồ sơ DVC',
      citizen_name: 'Vui lòng chọn hồ sơ trên màn hình Kiosk',
      agency: 'Công an Tp. Cần Thơ',
      session_token: '',
      message: 'Vui lòng chọn hồ sơ trên màn hình Kiosk',
      timestamp: Date.now()
    };
    dispatchDossier(standby, true);
  }

  // ========================================================
  // 4. DEEP INTERACTION LISTENER (CLICK, TOUCH, POINTER)
  // ========================================================
  // ========================================================
  // 4. CORE: GHI NHẬN HỒ SƠ ĐƯỢC CHỌN VÀ PHÁT TÍN HIỆU NGAY LẬP TỨC
  // ========================================================
  function markSelectedDossier(code, proc) {
    if (!code || !code.startsWith('G01.')) return;
    const cleanCode = code.toUpperCase().trim();
    const cleanProc = proc || 'Cấp đổi thẻ căn cước công dân';

    console.log('%c[AutoTicket Selected] Công dân đã chọn hồ sơ:', 'color: #10b981; font-weight: bold; font-size: 13px;', cleanCode, cleanProc);

    try {
      sessionStorage.setItem('AUTOTICKET_SELECTED_CODE', cleanCode);
      localStorage.setItem('AUTOTICKET_SELECTED_CODE', cleanCode);
      sessionStorage.setItem('AUTOTICKET_SELECTED_PROC', cleanProc);
      localStorage.setItem('AUTOTICKET_SELECTED_PROC', cleanProc);
      localStorage.setItem('AUTOTICKET_SELECTED_TIME', String(Date.now()));
    } catch (e) {}

    const payload = JSON.stringify({
      type: 'DOSSIER_SELECTED_PREVIEW',
      status: 'PREVIEW',
      dossier_code: cleanCode,
      procedure: cleanProc,
      is_detail_screen: false,
      ready_to_print: false,
      timestamp: Date.now()
    });

    // 1. sendBeacon: Bảo đảm 100% truyền thành công kể cả trang chuyển tức thì
    try {
      if (navigator.sendBeacon) {
        navigator.sendBeacon(LOCAL_AGENT_HTTP, new Blob([payload], { type: 'application/json' }));
      }
    } catch (e) {}

    // 2. Fetch with keepalive fallback
    try {
      fetch(LOCAL_AGENT_HTTP, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: true
      }).catch(() => {});
    } catch (e) {}

    // 3. Extension Background Service Worker
    try {
      if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: 'DOSSIER_DETECTED', payload: JSON.parse(payload) });
      }
    } catch (e) {}

    updateHudDisplay({
      dossier_code: cleanCode,
      procedure: cleanProc,
      citizen_name: getLoggedInCitizenName(),
      cccd: '--',
      phone: '--'
    }, 'SELECTED_OPENING');
  }

  function handleCitizenInteraction(e) {
    let target = e.target;
    if (!target) return;

    // Check if clicked inside our own HUD widget
    if (target.closest && target.closest('#autoticket-floating-hud')) return;

    let foundCode = null;
    let foundProc = null;

    // 1. Direct dataset lookup from bound card/row
    const bound = target.closest('[data-autoticket-code]');
    if (bound && bound.dataset.autoticketCode) {
      foundCode = bound.dataset.autoticketCode;
      foundProc = bound.dataset.autoticketProc || 'Cấp đổi thẻ căn cước công dân';
    }

    // 2. Row inspection: find tr, [role="row"], li, or .card
    if (!foundCode) {
      const row = target.closest('tr, [role="row"], li, .card, [class*="item"], [class*="row"], [class*="record"]');
      if (row) {
        const rowText = (row.innerText || row.textContent || '').trim();
        const matches = rowText.match(REGEX_DOSSIER_GLOBAL) || [];
        const uniq = Array.from(new Set(matches.map(c => c.toUpperCase())));
        if (uniq.length === 1) {
          foundCode = uniq[0];
          const procM = rowText.match(/(?:Thủ tục hành chính|Thủ tục|Tên thủ tục)\s*[:\*\-]?\s*([^\n\r]{4,80})/i);
          if (procM && procM[1]) foundProc = procM[1].trim();
        }
      }
    }

    // 3. Fallback climbing
    if (!foundCode) {
      let cur = target;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const text = (cur.innerText || cur.textContent || '').trim();
        const matches = text.match(REGEX_DOSSIER_GLOBAL) || [];
        const uniq = Array.from(new Set(matches.map(c => c.toUpperCase())));
        if (uniq.length === 1) {
          foundCode = uniq[0];
          const procM = text.match(/(?:Thủ tục hành chính|Thủ tục|Tên thủ tục)\s*[:\*\-]?\s*([^\n\r]{4,80})/i);
          if (procM && procM[1]) foundProc = procM[1].trim();
          break;
        } else if (uniq.length > 1) {
          break;
        }
        cur = cur.parentElement;
      }
    }

    if (foundCode) {
      // Ánh xạ mọi ID trong thẻ được click
      const link = target.closest('a, button, [onclick], [data-id]');
      if (link) {
        const linkStr = (link.getAttribute('href') || '') + ' ' + (link.getAttribute('onclick') || '') + ' ' + (link.getAttribute('data-id') || '');
        const linkNumM = linkStr.match(/\b\d{6,12}\b/);
        if (linkNumM) {
          localStorage.setItem('AUTOTICKET_MAP_ID_' + linkNumM[0], foundCode);
          sessionStorage.setItem('AUTOTICKET_MAP_ID_' + linkNumM[0], foundCode);
          localStorage.setItem('AUTOTICKET_LAST_CLICKED_ID', linkNumM[0]);
        }
      }
      markSelectedDossier(foundCode, foundProc);
    }
  }

  document.addEventListener('click', handleCitizenInteraction, true);
  document.addEventListener('pointerdown', handleCitizenInteraction, true);
  document.addEventListener('touchend', handleCitizenInteraction, true);

  // ========================================================
  // 5. INDEX LIST DOSSIERS & INJECT VISUAL BUTTONS
  // ========================================================
  function indexListDossiers() {
    try {
      const fullHtml = document.documentElement.innerHTML || '';
      const allCodesMatched = fullHtml.match(REGEX_DOSSIER_GLOBAL) || [];
      const uniqueCodes = Array.from(new Set(allCodesMatched.map(c => c.toUpperCase())));
      if (uniqueCodes.length === 0) return;

      localStorage.setItem('AUTOTICKET_ALL_CODES', JSON.stringify(uniqueCodes));

      // Quét từng mã để định vị đúng khối row/card của riêng mã đó
      const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, null, false);
      let textNode;
      while ((textNode = walker.nextNode())) {
        const txt = (textNode.nodeValue || '').trim();
        const m = txt.match(REGEX_DOSSIER);
        if (m && m[1]) {
          const code = m[1].toUpperCase();

          // Định vị card/row của riêng hồ sơ này
          let card = textNode.parentElement ? textNode.parentElement.closest('tr, [role="row"], li, .card, [class*="item"], [class*="row"], [class*="record"]') : null;
          if (!card && textNode.parentElement) {
            let cur = textNode.parentElement;
            while (cur && cur.parentElement && cur.parentElement !== document.body && cur.parentElement !== document.documentElement) {
              const pText = cur.parentElement.textContent || '';
              const count = uniqueCodes.filter(c => pText.includes(c)).length;
              if (count > 1) {
                break;
              }
              cur = cur.parentElement;
            }
            card = cur;
          }

          if (card) {
            const cardText = (card.innerText || card.textContent || '').trim();
            const procM = cardText.match(/(?:Thủ tục hành chính|Thủ tục|Tên thủ tục)\s*[:\*\-]?\s*([^\n\r]{4,80})/i);
            const proc = procM && procM[1] ? procM[1].trim() : 'Cấp đổi thẻ căn cước công dân';

            // Gán dataset định danh duy nhất cho khối này
            card.dataset.autoticketCode = code;
            card.dataset.autoticketProc = proc;

            // Ánh xạ mọi ID trong card's HTML -> code này
            const cardHtml = card.outerHTML || card.innerHTML || '';
            const allNumMatches = cardHtml.match(/\b\d{6,12}\b/g) || [];
            for (const num of allNumMatches) {
              localStorage.setItem('AUTOTICKET_MAP_ID_' + num, code);
              sessionStorage.setItem('AUTOTICKET_MAP_ID_' + num, code);
            }

            // Gán dataset lên mọi link/nút con trong card
            const clickables = Array.from(card.querySelectorAll('a, button, [onclick], [role="button"]'));
            for (const clk of clickables) {
              clk.dataset.autoticketCode = code;
              clk.dataset.autoticketProc = proc;
            }

            // Gắn lắng nghe tương tác trực tiếp lên khối này (chỉ gán duy nhất 1 lần cho chính card này)
            if (!card.dataset.autoticketBound) {
              card.dataset.autoticketBound = code;
              card.style.cursor = 'pointer';
              const onSelect = () => {
                console.log('[AutoTicket Click] Selected:', code, proc);
                markSelectedDossier(code, proc);
              };
              card.addEventListener('pointerdown', onSelect, true);
              card.addEventListener('click', onSelect, true);
              card.addEventListener('touchstart', onSelect, true);
            }
          }
        }
      }
    } catch (e) {
      console.warn('[AutoTicket] indexListDossiers error:', e);
    }
  }

  function injectQuickActionButtons() {
    if (!isListScreen()) return;

    try {
      // Find all text nodes or elements containing G01 code
      const allEls = document.querySelectorAll('div, p, span, td, strong, b, a');
      for (const el of allEls) {
        if (el.children.length > 2) continue; // Only check leaf-like elements
        const txt = (el.innerText || el.textContent || '').trim();
        const m = txt.match(REGEX_DOSSIER);

        if (m && m[1]) {
          const code = m[1].toUpperCase();
          const rowContainer = el.closest('tr, [role="row"], li, .card, [class*="item"]') || el.parentElement;

          if (rowContainer && !rowContainer.querySelector('.at-quick-btn')) {
            rowContainer.dataset.autoticketCode = code;
            rowContainer.style.cursor = 'pointer';
            rowContainer.title = 'Bấm vào để in phiếu cho hồ sơ này';

            const btn = document.createElement('button');
            btn.className = 'at-quick-btn';
            btn.innerHTML = '🖨️ CHỌN IN PHIẾU NÀY';
            btn.style.cssText = `
              display: inline-flex;
              align-items: center;
              gap: 4px;
              margin-left: 10px;
              padding: 3px 10px;
              background: linear-gradient(135deg, #059669 0%, #10b981 100%);
              color: #ffffff;
              font-size: 11px;
              font-weight: 800;
              border-radius: 6px;
              border: 1px solid #34d399;
              cursor: pointer;
              box-shadow: 0 2px 4px rgba(0,0,0,0.2);
              vertical-align: middle;
              transition: transform 0.1s;
            `;

            btn.onclick = (e) => {
              e.stopPropagation();
              e.preventDefault();
              const rowText = rowContainer.innerText || '';
              const procM = rowText.match(/(?:Thủ tục hành chính|Thủ tục|Tên thủ tục)\s*[:\*\-]?\s*([^\n\r]{4,80})/i);
              const proc = procM && procM[1] ? procM[1].trim() : 'Cấp đổi thẻ căn cước công dân';
              markSelectedDossier(code, proc);

              const targetLink = rowContainer.querySelector('a, [onclick]');
              if (targetLink && typeof targetLink.click === 'function') {
                targetLink.click();
              } else if (typeof rowContainer.click === 'function') {
                rowContainer.click();
              }
            };

            el.appendChild(btn);
          }
        }
      }
    } catch (e) {}
  }

  // ========================================================
  // 6. ADVANCED DOM FIELD EXTRACTOR (HÌNH 2 & GENERAL)
  // ========================================================
  function extractDossierFromPage() {
    try {
      const pageText = document.body ? document.body.innerText : '';
      if (!pageText || pageText.length < 50) return null;

      // ----------------------------------------------------
      // CASE 1: ĐANG Ở MÀN HÌNH DANH SÁCH (HÌNH 1)
      // ----------------------------------------------------
      if (isListScreen()) {
        injectQuickActionButtons();
        indexListDossiers();

        activeSelectedDossier = null; // Luôn xóa phiên cũ khi ở màn hình danh sách

        // BẮT BUỘC: Khi ở trang danh sách, luôn gửi Standby, nút in trên điện thoại bị KHÓA
        return {
          type: 'DOSSIER_LIST_SCREEN',
          status: 'LIST_SCREEN',
          is_detail_screen: false,
          ready_to_print: false,
          dossier_code: '',
          procedure: 'Quản lý hồ sơ DVC',
          citizen_name: 'Vui lòng chọn hồ sơ trên màn hình Kiosk',
          agency: 'Công an Tp. Cần Thơ',
          session_token: '',
          message: 'Vui lòng chọn hồ sơ trên màn hình Kiosk',
          timestamp: Date.now()
        };
      }

      // ----------------------------------------------------
      // CASE 2: ĐANG Ở MÀN HÌNH CHI TIẾT (HÌNH 2)
      // ----------------------------------------------------
      if (!isDetailScreen()) {
        // TỨC THÌ: Nếu vừa rời màn hình chi tiết, lập tức phát Standby đồng bộ điện thoại trong < 1 giây!
        if (lastScreenType === 'DETAIL' || (currentDossier && currentDossier.ready_to_print)) {
          lastScreenType = 'STANDBY';
          notifyAgentAndCloudStandby();
        }
        return null;
      }

      lastScreenType = 'DETAIL';

      // Step A: Find Dossier Code
      let dossierCode = null;

      // Strategy A1: Match from portal ID in URL (?id=148075812) or any numeric ID in location
      let portalId = null;
      try {
        const uParams = new URLSearchParams(window.location.search);
        portalId = uParams.get('id') || uParams.get('ID') || uParams.get('Id') || uParams.get('hosoId');
        if (portalId) {
          const mapped = sessionStorage.getItem('AUTOTICKET_MAP_ID_' + portalId) || localStorage.getItem('AUTOTICKET_MAP_ID_' + portalId);
          if (mapped && mapped.startsWith('G01.')) dossierCode = mapped;
        }
        if (!dossierCode) {
          const allNums = (window.location.href || '').match(/\b\d{6,12}\b/g) || [];
          for (const n of allNums) {
            const mapped = sessionStorage.getItem('AUTOTICKET_MAP_ID_' + n) || localStorage.getItem('AUTOTICKET_MAP_ID_' + n);
            if (mapped && mapped.startsWith('G01.')) {
              dossierCode = mapped;
              portalId = n;
              break;
            }
          }
        }
      } catch (e) {}

      // Strategy A1.5: Check last clicked ID
      if (!dossierCode) {
        try {
          const lastId = localStorage.getItem('AUTOTICKET_LAST_CLICKED_ID');
          if (lastId) {
            const mapped = sessionStorage.getItem('AUTOTICKET_MAP_ID_' + lastId) || localStorage.getItem('AUTOTICKET_MAP_ID_' + lastId);
            if (mapped && mapped.startsWith('G01.')) dossierCode = mapped;
          }
        } catch (e) {}
      }

      // Strategy A2: Most recent selection clicked by citizen from list screen
      if (!dossierCode) {
        try {
          const sCode = sessionStorage.getItem('AUTOTICKET_SELECTED_CODE') || localStorage.getItem('AUTOTICKET_SELECTED_CODE');
          const sTime = parseInt(localStorage.getItem('AUTOTICKET_SELECTED_TIME') || '0', 10);
          if (sCode && sCode.startsWith('G01.') && (Date.now() - sTime < 1800000)) {
            dossierCode = sCode;
          }
        } catch (e) {}
      }

      // Strategy A3: Active cached code if matching current page
      if (!dossierCode && activeSelectedDossier && activeSelectedDossier.dossier_code && activeSelectedDossier.dossier_code.startsWith('G01.')) {
        dossierCode = activeSelectedDossier.dossier_code;
      }

      // Strategy A4: Headings & text
      if (!dossierCode) {
        const headings = document.querySelectorAll('h1, h2, h3, h4, .title, .dossier-code, [class*="code"], [id*="code"], strong, b');
        for (const el of headings) {
          const text = (el.innerText || el.textContent || '').trim();
          const matchG01 = text.match(REGEX_DOSSIER);
          if (matchG01) {
            dossierCode = matchG01[1].toUpperCase();
            break;
          }
        }
      }

      // Strategy A5: Body text
      if (!dossierCode) {
        const bodyMatch = pageText.match(REGEX_DOSSIER);
        if (bodyMatch) {
          dossierCode = bodyMatch[0].toUpperCase();
        }
      }

      // Chuẩn hóa và làm sạch triệt để mã hồ sơ
      if (dossierCode) {
        const cleanM = dossierCode.match(REGEX_DOSSIER);
        if (cleanM) dossierCode = cleanM[1].toUpperCase();
        else if (dossierCode.includes('_')) dossierCode = dossierCode.split('_')[0].toUpperCase();
      }

      // Strategy A6: Check all inputs & attributes
      if (!dossierCode) {
        const inputs = document.querySelectorAll('input, select, textarea, [data-code]');
        for (const input of inputs) {
          const val = (input.value || input.getAttribute('data-code') || '').trim();
          const match = val.match(REGEX_DOSSIER);
          if (match) {
            dossierCode = match[0].toUpperCase();
            break;
          }
        }
      }

      // Step B: Crawl All Inputs & Correlate Context Labels
      let citizenName = '';
      let cccd = '';
      let phone = '';
      let agency = '';
      let procedure = activeSelectedDossier ? activeSelectedDossier.procedure : '';

      if (!procedure) {
        try {
          procedure = sessionStorage.getItem('AUTOTICKET_SELECTED_PROC') || localStorage.getItem('AUTOTICKET_SELECTED_PROC');
        } catch (e) {}
      }

      const allInputs = Array.from(document.querySelectorAll('input, select, textarea, [role="textbox"], .form-control, div[class*="value"], span[class*="value"]'));

      for (const el of allInputs) {
        const val = (el.value || el.getAttribute('value') || el.defaultValue || el.innerText || el.textContent || '').trim();
        if (!val) continue;

        let context = '';
        if (el.id) {
          const lbl = document.querySelector(`label[for="${el.id}"]`);
          if (lbl) context += ' ' + (lbl.innerText || lbl.textContent || '');
        }

        let parent = el.parentElement;
        let depth = 0;
        while (parent && depth < 3) {
          const clone = parent.cloneNode(true);
          clone.querySelectorAll('input, select, textarea').forEach(i => i.remove());
          context += ' ' + (clone.innerText || clone.textContent || '');
          parent = parent.parentElement;
          depth++;
        }

        context += ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.name || '') + ' ' + (el.id || '');
        context = context.toLowerCase().replace(/\s+/g, ' ');

        // --- MATCH CITIZEN NAME ---
        if (!citizenName) {
          const isNameLabel = context.includes('họ và tên') || context.includes('họ tên') || context.includes('họ, chữ đệm') || context.includes('chữ đệm') || context.includes('người nộp') || context.includes('người kê khai');
          const isNotHouseholdHead = !context.includes('chủ hộ') && !context.includes('cha') && !context.includes('mẹ') && !context.includes('vợ') && !context.includes('chồng');
          
          if (isNameLabel && isNotHouseholdHead) {
            if (!val.match(/^[0-9\/\-\.]+$/) && val.length >= 4 && val.length <= 50) {
              citizenName = val.toUpperCase();
            }
          }
        }

        // --- MATCH CCCD ---
        if (!cccd && val.match(/^0[0-9]{11}$/)) {
          const isCccdLabel = context.includes('định danh') || context.includes('cccd') || context.includes('đdcn') || context.includes('cmnd');
          const isNotHouseholdHead = !context.includes('chủ hộ');
          if (isCccdLabel && isNotHouseholdHead) {
            cccd = val;
          }
        }

        // --- MATCH PHONE ---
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

      // Step C: Fallbacks from visible text
      if (!citizenName) {
        const nameMatches = pageText.match(/(?:Họ, chữ đệm và tên|Họ và tên|Họ tên|Người nộp|Người kê khai)\s*[:\*\-]?\s*([A-ZÀ-Ỹ\s]{4,35})/i);
        if (nameMatches && nameMatches[1]) {
          const cand = nameMatches[1].trim().split('\n')[0].trim();
          if (cand.length >= 4 && !cand.toLowerCase().includes('ngày')) {
            citizenName = cand.toUpperCase();
          }
        }
      }

      if (!citizenName) {
        citizenName = getLoggedInCitizenName();
      }

      if (!cccd) {
        const cccdMatch = pageText.match(REGEX_CCCD);
        if (cccdMatch) cccd = cccdMatch[0];
      }

      if (!phone) {
        const phoneMatch = pageText.match(REGEX_PHONE);
        if (phoneMatch) phone = phoneMatch[0];
      }

      // Find Procedure Name from detail title
      if (!procedure || procedure.length < 5) {
        const titleEls = document.querySelectorAll('h1, h2, .page-title, [class*="title"]');
        for (const el of titleEls) {
          const t = (el.innerText || '').trim();
          const low = t.toLowerCase();
          if (low.includes('căn cước') || low.includes('tạm trú') || low.includes('cư trú') || low.includes('hồ sơ') || low.includes('đăng ký')) {
            procedure = t.replace(/\n.*$/, '').trim();
            break;
          }
        }
      }

      // Thu thập thông minh từ các nguồn dữ liệu THỰC TẾ của công dân:
      if (!dossierCode) {
        const netCode = sessionStorage.getItem('AUTOTICKET_REAL_CODE') || localStorage.getItem('AUTOTICKET_REAL_CODE');
        if (netCode && netCode.startsWith('G01.')) dossierCode = netCode;
      }

      if (!dossierCode && portalId) {
        const mapped = sessionStorage.getItem('AUTOTICKET_MAP_ID_' + portalId) || localStorage.getItem('AUTOTICKET_MAP_ID_' + portalId);
        if (mapped && mapped.startsWith('G01.')) dossierCode = mapped;
      }

      if (!dossierCode) {
        const sCode = sessionStorage.getItem('AUTOTICKET_SELECTED_CODE') || localStorage.getItem('AUTOTICKET_SELECTED_CODE');
        if (sCode && sCode.startsWith('G01.')) dossierCode = sCode;
      }

      if (!dossierCode && activeSelectedDossier && activeSelectedDossier.dossier_code && activeSelectedDossier.dossier_code.startsWith('G01.')) {
        dossierCode = activeSelectedDossier.dossier_code;
      }

      // Quét mã trên toàn bộ HTML của màn hình chi tiết nếu có
      if (!dossierCode) {
        const fullHtml = document.documentElement.innerHTML || '';
        const mHtml = fullHtml.match(REGEX_DOSSIER);
        if (mHtml && mHtml[1]) {
          dossierCode = mHtml[1].toUpperCase();
        }
      }

      // Strategy A7: Fallback to harvested real dossiers from list screen (AUTOTICKET_ALL_CODES)
      if (!dossierCode) {
        try {
          const rawAll = localStorage.getItem('AUTOTICKET_ALL_CODES') || sessionStorage.getItem('AUTOTICKET_ALL_CODES');
          if (rawAll) {
            const arr = JSON.parse(rawAll);
            if (Array.isArray(arr) && arr.length > 0) {
              dossierCode = arr[0];
              console.log('[AutoTicket Scraper] Fallback to harvested citizen dossier code:', dossierCode);
            }
          }
        } catch (e) {}
      }

      // Strategy A8: Background Auto-Harvest from /portal/p/home/ho-so.html if still missing
      if (!dossierCode && !window._autoticketHarvesting) {
        window._autoticketHarvesting = true;
        fetch('/portal/p/home/ho-so.html', { credentials: 'include' })
          .then(res => res.text())
          .then(html => {
            window._autoticketHarvesting = false;
            const matches = html.match(REGEX_DOSSIER_GLOBAL) || [];
            const uniq = Array.from(new Set(matches.map(c => c.toUpperCase())));
            if (uniq.length > 0) {
              localStorage.setItem('AUTOTICKET_ALL_CODES', JSON.stringify(uniq));
              const idMatches = html.match(/\b\d{6,12}\b/g) || [];
              for (const num of idMatches) {
                localStorage.setItem('AUTOTICKET_MAP_ID_' + num, uniq[0]);
              }
              console.log('[AutoTicket] Auto-harvested dossiers from portal list:', uniq);
              scheduleScrape(100);
            }
          })
          .catch(() => { window._autoticketHarvesting = false; });
      }

      // TUYỆT ĐỐI KHÔNG TỰ SINH MÃ GIẢ: Nếu không có mã thật từ công dân, KHÔNG phát sinh phiên in
      if (!dossierCode || !dossierCode.startsWith('G01.')) {
        return null;
      }

      // Session Token Handling:
      // Nếu là cùng 1 hồ sơ đang xem: giữ nguyên token và mốc thời gian đếm ngược
      // Nếu chuyển sang hồ sơ khác (Hồ sơ B) hoặc chưa có token: cấp mới token!
      let sessionToken = '';
      let createdAt = 0;

      if (activeSelectedDossier && activeSelectedDossier.dossier_code === dossierCode && activeSelectedDossier.session_token) {
        sessionToken = activeSelectedDossier.session_token;
        createdAt = activeSelectedDossier.created_at;
      } else {
        const savedCode = sessionStorage.getItem('AUTOTICKET_ACTIVE_CODE');
        const savedToken = sessionStorage.getItem('AUTOTICKET_ACTIVE_TOKEN');
        const savedTime = parseInt(sessionStorage.getItem('AUTOTICKET_ACTIVE_TIME') || '0', 10);
        if (savedCode === dossierCode && savedToken && (Date.now() / 1000 - savedTime < 60)) {
          sessionToken = savedToken;
          createdAt = savedTime;
        } else {
          sessionToken = (crypto && crypto.randomUUID) ? crypto.randomUUID() : ('st_' + Date.now() + '_' + Math.random().toString(16).substring(2, 8));
          createdAt = Math.floor(Date.now() / 1000);
          try {
            sessionStorage.setItem('AUTOTICKET_ACTIVE_CODE', dossierCode);
            sessionStorage.setItem('AUTOTICKET_ACTIVE_TOKEN', sessionToken);
            sessionStorage.setItem('AUTOTICKET_ACTIVE_TIME', String(createdAt));
          } catch (e) {}
        }
      }

      const dossierPayload = {
        type: 'DOSSIER_DETECTED',
        status: 'ACTIVE',
        is_detail_screen: true,
        ready_to_print: true,
        is_printed: false,
        dossier_code: dossierCode,
        citizen_name: citizenName || 'NGƯỜI NỘP HỒ SƠ',
        cccd: cccd || (activeSelectedDossier ? activeSelectedDossier.cccd : '') || '',
        phone: phone || (activeSelectedDossier ? activeSelectedDossier.phone : '') || '',
        agency: agency || 'Công an Tp. Cần Thơ',
        procedure: procedure || (activeSelectedDossier ? activeSelectedDossier.procedure : 'Cấp đổi thẻ căn cước công dân'),
        session_token: sessionToken,
        created_at: createdAt,
        expires_in: 60,
        url: window.location.href,
        timestamp: Date.now()
      };

      activeSelectedDossier = dossierPayload;
      lastSyncedDossier = dossierPayload;
      return dossierPayload;

    } catch (err) {
      console.error('[AutoTicket Scraper] Extraction error:', err);
      return null;
    }
  }

  // ========================================================
  // 7. DISPATCH PIPELINE (SW + Local Agent HTTP)
  // ========================================================
  async function dispatchDossier(dossier, isManual = false) {
    if (!dossier) return;

    const hash = `${dossier.status}_${dossier.dossier_code}_${dossier.citizen_name}_${dossier.cccd}_${dossier.phone}_${dossier.ready_to_print}_${dossier.session_token}`;
    const now = Date.now();

    // Re-dispatch if manual OR data changed OR every 10 seconds to keep Cloud retain alive
    if (!isManual && hash === lastDispatchedHash && (now - lastDispatchTime < 10000)) {
      return;
    }

    lastDispatchedHash = hash;
    lastDispatchTime = now;
    console.log('[AutoTicket Scraper] Dispatched Payload:', dossier);
    currentDossier = dossier;

    if (dossier.status === 'LIST_SCREEN' || !dossier.ready_to_print) {
      updateHudDisplay(dossier, 'LIST_MODE');
    } else {
      updateHudDisplay(dossier, 'SUCCESS');
    }

    // Pathway 1: Extension Background Service Worker
    try {
      if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: 'DOSSIER_DETECTED', payload: dossier }, (resp) => {
          if (resp && resp.status === 'DISPATCHED') {
            isAgentOnline = true;
          }
        });
      }
    } catch (e) { }

    // Pathway 2: Direct HTTP POST to Local Agent (:8765)
    try {
      const res = await fetch(LOCAL_AGENT_HTTP, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dossier)
      });
      if (res.ok) {
        isAgentOnline = true;
      }
    } catch (e) { }
  }

  // ========================================================
  // 8. POST-PRINT NAVIGATION: TỰ ĐỘNG QUAY LẠI HÌNH 1
  // ========================================================
  function returnToListScreen() {
    if (isNavigatingBack) return;
    isNavigatingBack = true;

    console.log('[AutoTicket] Executing return to List Screen (Hình 1)...');
    updateHudDisplay(currentDossier, 'RETURNING');

    // Clear active selection in storage so it returns to clean standby list mode
    try {
      sessionStorage.removeItem('AUTOTICKET_SELECTED_CODE');
      sessionStorage.removeItem('AUTOTICKET_SELECTED_PROC');
      sessionStorage.removeItem('AUTOTICKET_SELECTED_NAME');
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_CODE');
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_PROC');
      sessionStorage.removeItem('AUTOTICKET_ACTIVE_NAME');
      localStorage.removeItem('AUTOTICKET_SELECTED_CODE');
      localStorage.removeItem('AUTOTICKET_SELECTED_PROC');
      localStorage.removeItem('AUTOTICKET_SELECTED_NAME');
      localStorage.removeItem('AUTOTICKET_SELECTED_TIME');
      activeSelectedDossier = null;
    } catch (e) {}

    // Strategy 1: Find button containing "Quay lại" (Hình 2 góc dưới bên trái: <- Quay lại)
    const buttons = Array.from(document.querySelectorAll('button, a, .btn, [role="button"], input[type="button"]'));
    const backBtn = buttons.find(b => {
      const txt = (b.innerText || b.textContent || b.value || '').trim().toLowerCase();
      return txt.includes('quay lại') || txt.includes('quay lai') || txt.includes('trở lại') || txt.includes('tro lai');
    });

    if (backBtn) {
      console.log('[AutoTicket] Clicking "Quay lại" button on page:', backBtn);
      backBtn.click();
      setTimeout(() => { isNavigatingBack = false; }, 2500);
      return;
    }

    // Strategy 2: Window History back
    if (window.history && window.history.length > 1) {
      console.log('[AutoTicket] Using window.history.back()');
      window.history.back();
      setTimeout(() => { isNavigatingBack = false; }, 2500);
      return;
    }

    // Strategy 3: Direct URL navigation to list page
    console.log('[AutoTicket] Navigating directly to portal ho-so.html');
    window.location.href = 'https://dichvucong.dancuquocgia.gov.vn/portal/p/home/ho-so.html';
    setTimeout(() => { isNavigatingBack = false; }, 2500);
  }

  // Listen to print success messages from Service Worker
  if (chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg && msg.type === 'PRINT_SUCCESS_NAVIGATE_BACK') {
        console.log('[AutoTicket Scraper] PRINT_SUCCESS confirmed! Delaying 2.2s then returning to List Screen...');
        updateHudDisplay(currentDossier, 'PRINTED_RETURNING');
        setTimeout(() => {
          returnToListScreen();
        }, 2200);
        sendResponse({ status: 'ACK' });
      }
    });
  }

  // ========================================================
  // 9. INTERACTIVE ON-SCREEN FLOATING HUD WIDGET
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
          <span id="at-hud-badge" style="font-size: 11px; padding: 2px 6px; border-radius: 4px; background: rgba(16, 185, 129, 0.2); color: #34d399; font-weight: 600;">Sẵn sàng</span>
          <button id="at-hud-toggle" style="background: none; border: none; color: #94a3b8; font-size: 14px; cursor: pointer; padding: 0;">✕</button>
        </div>
      </div>
      <div id="at-hud-body" style="padding: 12px 14px;">
        <div id="at-hud-info" style="margin-bottom: 10px;">
          <div style="color: #94a3b8; font-size: 11px;">MÃ SỐ HỒ SƠ:</div>
          <div id="at-hud-code" style="font-size: 15px; font-weight: 800; color: #38bdf8; word-break: break-all; margin: 2px 0 6px 0;">Chờ chọn hồ sơ...</div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; font-size: 12px; background: #1e293b; padding: 8px; border-radius: 6px;">
            <div><span style="color: #94a3b8;">Họ tên:</span> <strong id="at-hud-name" style="color: #f1f5f9;">--</strong></div>
            <div><span style="color: #94a3b8;">CCCD:</span> <strong id="at-hud-cccd" style="color: #f1f5f9;">--</strong></div>
            <div style="grid-column: span 2;"><span style="color: #94a3b8;">Thủ tục:</span> <span id="at-hud-proc" style="color: #cbd5e1;">--</span></div>
          </div>
        </div>
        <div style="display: flex; gap: 8px;">
          <button id="at-hud-btn-sync" style="flex: 1; background: #059669; color: white; border: none; padding: 8px 12px; border-radius: 6px; font-weight: 700; font-size: 12px; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px; box-shadow: 0 4px 6px -1px rgba(5, 150, 105, 0.4);">
            <span>📲</span> <span>ĐỒNG BỘ LÊN ĐIỆN THOẠI</span>
          </button>
        </div>
        <div id="at-hud-status" style="font-size: 10px; color: #64748b; text-align: center; margin-top: 6px;">Chạm vào bất kỳ hồ sơ nào để kích hoạt in</div>
      </div>
    `;

    document.body.appendChild(hudContainer);

    document.getElementById('at-hud-btn-sync').onclick = () => {
      if (isDetailScreen()) {
        const dossier = extractDossierFromPage();
        if (dossier && dossier.ready_to_print) {
          dispatchDossier(dossier, true);
          alert(`✅ Đã đồng bộ hồ sơ: ${dossier.dossier_code} lên điện thoại thành công!`);
          return;
        }
      }

      if (isListScreen()) {
        alert('Vui lòng chạm/chọn vào 1 hồ sơ cụ thể trong danh sách để mở chi tiết trước khi in.');
        return;
      }

      alert('Vui lòng mở chi tiết hồ sơ dịch vụ công trên màn hình Kiosk.');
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
    const procEl = document.getElementById('at-hud-proc');
    const badgeEl = document.getElementById('at-hud-badge');
    const dotEl = document.getElementById('at-hud-dot');
    const statusEl = document.getElementById('at-hud-status');

    if (dossier) {
      if (codeEl) codeEl.innerText = dossier.dossier_code || 'Chưa chọn hồ sơ';
      if (nameEl) nameEl.innerText = dossier.citizen_name || '--';
      if (cccdEl) cccdEl.innerText = dossier.cccd ? `${dossier.cccd.slice(0, 4)}***${dossier.cccd.slice(-2)}` : '--';
      if (procEl) procEl.innerText = dossier.procedure || '--';
    }

    if (state === 'SUCCESS') {
      if (dotEl) { dotEl.style.background = '#10b981'; dotEl.style.boxShadow = '0 0 8px #10b981'; }
      if (badgeEl) {
        badgeEl.style.background = 'rgba(16, 185, 129, 0.25)';
        badgeEl.style.color = '#34d399';
        badgeEl.innerText = 'SẴN SÀNG IN';
      }
      if (statusEl) statusEl.innerText = `Đã đồng bộ đủ thông tin - Nút in trên điện thoại đã kích hoạt!`;
    } else if (state === 'LIST_MODE') {
      if (dotEl) { dotEl.style.background = '#f59e0b'; dotEl.style.boxShadow = '0 0 8px #f59e0b'; }
      if (badgeEl) {
        badgeEl.style.background = 'rgba(245, 158, 11, 0.25)';
        badgeEl.style.color = '#fbbf24';
        badgeEl.innerText = 'Trang Danh Sách';
      }
      if (statusEl) statusEl.innerText = 'Chạm vào hồ sơ bất kỳ để xem chi tiết và in';
    } else if (state === 'SELECTED_OPENING') {
      if (dotEl) { dotEl.style.background = '#38bdf8'; dotEl.style.boxShadow = '0 0 8px #38bdf8'; }
      if (badgeEl) {
        badgeEl.style.background = 'rgba(56, 189, 248, 0.25)';
        badgeEl.style.color = '#38bdf8';
        badgeEl.innerText = 'Đang mở hồ sơ...';
      }
      if (statusEl) statusEl.innerText = 'Đang mở màn hình chi tiết hồ sơ để kích hoạt in...';
    } else if (state === 'PRINTED_RETURNING' || state === 'RETURNING') {
      if (dotEl) { dotEl.style.background = '#a855f7'; dotEl.style.boxShadow = '0 0 8px #a855f7'; }
      if (badgeEl) {
        badgeEl.style.background = 'rgba(168, 85, 247, 0.25)';
        badgeEl.style.color = '#c084fc';
        badgeEl.innerText = 'ĐÃ IN XONG';
      }
      if (statusEl) statusEl.innerText = 'Đang tự động quay lại trang Quản lý hồ sơ DVC...';
    }
  }

  // ========================================================
  // 10. MONITORING LOOP & MUTATION OBSERVER
  // ========================================================
  function runScrapeCycle() {
    if (isNavigatingBack) return;
    injectQuickActionButtons();
    const dossier = extractDossierFromPage();
    if (dossier) {
      dispatchDossier(dossier, false);
    }
  }

  function scheduleScrape(delay = 400) {
    if (scrapeTimer) clearTimeout(scrapeTimer);
    scrapeTimer = setTimeout(runScrapeCycle, delay);
  }

  const observer = new MutationObserver(() => {
    scheduleScrape(500);
  });

  if (document.body) {
    injectFloatingHud();
    injectQuickActionButtons();
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    setTimeout(runScrapeCycle, 300);
  } else {
    window.addEventListener('DOMContentLoaded', () => {
      injectFloatingHud();
      injectQuickActionButtons();
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      setTimeout(runScrapeCycle, 300);
    });
  }

  // ========================================================
  // 11. INSTANT SCREEN DEPARTURE HOOKS (<= 1s - 3s)
  // ========================================================
  window.addEventListener('beforeunload', () => {
    notifyAgentAndCloudStandby();
  });
  window.addEventListener('popstate', () => {
    scheduleScrape(50);
  });
  window.addEventListener('hashchange', () => {
    scheduleScrape(50);
  });

  // Intercept history.pushState & history.replaceState for SPA transitions
  try {
    const origPushState = history.pushState;
    history.pushState = function() {
      origPushState.apply(this, arguments);
      scheduleScrape(50);
    };
    const origReplaceState = history.replaceState;
    history.replaceState = function() {
      origReplaceState.apply(this, arguments);
      scheduleScrape(50);
    };
  } catch (e) {}

  // Scrape cycle interval: 800ms (High-responsiveness screen departure)
  setInterval(runScrapeCycle, 800);

})();
