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
  const FORBIDDEN_NAME_PHRASES = [
    'họ, chữ đệm', 'chữ đệm', 'họ và tên', 'họ tên',
    'vui lòng', 'chọn hồ sơ', 'người nộp', 'người kê khai',
    'chủ hộ', 'đại diện', 'người cần cấp', 'cần cấp đổi',
    'thông tin', 'nhập họ', 'nhập tên', 'ngày, tháng',
    'ngày sinh', 'năm sinh', 'giới tính', 'định danh',
    'căn cước', 'điện thoại', 'thư điện tử', 'email',
    'cơ quan', 'thực hiện', 'tiếp nhận', 'địa chỉ',
    'nơi thường trú', 'nơi tạm trú', 'lý do cấp', 'loại hồ sơ',
    'dịch vụ công', 'bộ công an', 'cơ quan công an', 'công an tp',
    'công an tỉnh', 'công an thành phố', 'công an quận', 'công an huyện',
    'công an phường', 'công an xã', 'công an thị', 'thủ tục',
    'tiếng việt', 'hướng dẫn', 'trang chủ', 'đăng xuất',
    'đăng nhập', 'tài khoản', 'quản lý hồ sơ', 'tra cứu',
    'nộp hồ sơ', 'phản ánh', 'đánh giá',
    'hỏi đáp', 'hỗ trợ', 'kết quả', 'tiếp theo',
    'quay lại', 'thêm tài liệu', 'giọng nói', 'chưa phát hiện',
    'đồng bộ', 'autoticket', 'kiosk', 'cấp đổi thẻ', 'thông báo'
  ];

  const OTHER_PERSON_CONTEXT_RE = /(?:chủ hộ|tên cha|họ tên cha|họ, chữ đệm và tên cha|tên mẹ|họ tên mẹ|họ, chữ đệm và tên mẹ|tên vợ|tên chồng|người cần cấp đổi)/i;
  const BAD_NAME_PUNCT_RE = /[0-9,./\\@#$%^&()_+=\[\]{};:"<>?!~`×÷]/;
  const VALID_NAME_CHARS_RE = /^[A-Za-z\u00C0-\u024F\u0300-\u036F\u1E00-\u1EFF\s'-]+$/;
  const HAS_LETTER_RE = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/;

  function normalizeCitizenName(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .normalize('NFC')
      .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ')
      .replace(/[👤⌵▼▾▴▲▶◀*•|:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
  }

  function isValidCitizenName(raw) {
    if (!raw || typeof raw !== 'string') return false;
    const rawNfc = raw.normalize('NFC').replace(/[\u200B-\u200D\uFEFF\u00A0]/g, ' ').trim();
    if (!rawNfc || BAD_NAME_PUNCT_RE.test(rawNfc)) return false;

    const clean = normalizeCitizenName(rawNfc);
    if (clean.length < 4 || clean.length > 80) return false;
    if (!VALID_NAME_CHARS_RE.test(clean)) return false;

    const words = clean.split(' ').filter(w => w.length > 0 && HAS_LETTER_RE.test(w));
    if (words.length < 2 || words.length > 8) return false;

    const low = clean.toLowerCase();
    for (let i = 0; i < FORBIDDEN_NAME_PHRASES.length; i++) {
      if (low.includes(FORBIDDEN_NAME_PHRASES[i])) return false;
    }
    return true;
  }

  function getLoggedInCitizenName() {
    try {
      // 1. Quét menu tài khoản ở góc trên bên phải (hỗ trợ họ tên 2-8+ từ, tối đa 80 ký tự)
      const userCandidates = document.querySelectorAll('header a, header span, header button, header div, nav a, nav span, nav button, nav div, .user-info, .account-name, [class*="user"], [class*="account"], button, a, span');
      for (const el of userCandidates) {
        if (el.children && el.children.length > 3) continue;
        const rawText = (el.innerText || el.textContent || '').trim();
        if (!rawText || rawText.length > 100) continue;

        const hasAccountMarker = rawText.includes('👤') || rawText.includes('⌵') || rawText.includes('▼') || rawText.includes('▾') ||
                                 (el.closest && el.closest('header, nav, .user-info, .account-name, [class*="user"], [class*="account"]'));
        if (!hasAccountMarker) continue;

        const stripped = rawText
          .replace(/👤|⌵|▼|▾/g, ' ')
          .replace(/^\s*(?:Công\s*dân|Xin\s*chào|Chào)\b\s*[:\-]?\s*/i, '')
          .trim();

        if (isValidCitizenName(stripped)) {
          return normalizeCitizenName(stripped);
        }
      }
    } catch (e) {}

    // 2. Quét tên từ các thẻ input họ tên nếu đang ở form chi tiết
    try {
      const allInputs = document.querySelectorAll('input, select, textarea');
      for (const input of allInputs) {
        const val = (input.value || '').trim();
        if (!val || val === (input.placeholder || '').trim()) continue;
        const context = ((input.placeholder || '') + ' ' + (input.name || '') + ' ' + (input.id || '') + ' ' + (input.getAttribute('aria-label') || '')).toLowerCase();
        if ((context.includes('họ') || context.includes('tên') || context.includes('người kê khai') || context.includes('người nộp')) && !OTHER_PERSON_CONTEXT_RE.test(context)) {
          if (isValidCitizenName(val)) {
            return normalizeCitizenName(val);
          }
        }
      }
    } catch (e) {}

    return '';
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
    const rawCandidateName = citizenName || getLoggedInCitizenName();
    const finalName = isValidCitizenName(rawCandidateName) ? normalizeCitizenName(rawCandidateName) : 'NGƯỜI NỘP HỒ SƠ';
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

      // Xóa cache tên bị nhiễm nhãn cũ (nếu có từ phiên trước)
      try {
        const cachedName = sessionStorage.getItem('AUTOTICKET_ACTIVE_NAME');
        if (cachedName && !isValidCitizenName(cachedName)) {
          sessionStorage.removeItem('AUTOTICKET_ACTIVE_NAME');
        }
      } catch (e) {}

      function buildTightFieldContext(el) {
        let ctx = '';
        if (el.id) {
          const lbl = document.querySelector(`label[for="${el.id}"]`);
          if (lbl) ctx += ' ' + (lbl.innerText || lbl.textContent || '');
        }
        if (el.previousElementSibling && el.previousElementSibling.tagName === 'LABEL') {
          ctx += ' ' + (el.previousElementSibling.innerText || el.previousElementSibling.textContent || '');
        }

        let parent = el.parentElement;
        let depth = 0;
        while (parent && depth < 3) {
          // Dừng leo cây nếu container chứa nhiều hơn 1 ô nhập liệu để tránh nhiễu nhãn (vd: 'cha/mẹ', 'chủ hộ') từ khối khác
          if (depth > 0 && parent.querySelectorAll('input, select, textarea').length > 1) {
            break;
          }
          const clone = parent.cloneNode(true);
          clone.querySelectorAll('input, select, textarea').forEach(i => i.remove());
          ctx += ' ' + (clone.innerText || clone.textContent || '');
          parent = parent.parentElement;
          depth++;
        }

        ctx += ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.name || '') + ' ' + (el.id || '');
        return ctx.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
      }

      // B1. Ưu tiên đọc trực tiếp từ thẻ nhập liệu thực (<input>, <textarea>, <select>, [role="textbox"])
      const nativeInputs = Array.from(document.querySelectorAll('input, select, textarea, [role="textbox"]'));
      for (const el of nativeInputs) {
        let val = '';
        if (el.tagName === 'SELECT') {
          val = (el.options && el.selectedIndex >= 0) ? (el.options[el.selectedIndex].text || el.value || '') : (el.value || '');
        } else if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
          val = (el.value || el.getAttribute('value') || '').trim();
        } else {
          if (el.querySelector('input, select, textarea, label')) continue;
          val = (el.innerText || el.textContent || '').trim();
        }

        val = val.trim();
        if (!val) continue;
        if (el.placeholder && val.toLowerCase() === el.placeholder.trim().toLowerCase()) continue;

        const context = buildTightFieldContext(el);

        // --- MATCH CITIZEN NAME ---
        if (!citizenName) {
          const isNameLabel = context.includes('họ và tên') || context.includes('họ tên') || context.includes('họ, chữ đệm') || context.includes('chữ đệm') || context.includes('người nộp') || context.includes('người kê khai');
          const isNotHouseholdHead = !OTHER_PERSON_CONTEXT_RE.test(context);

          if (isNameLabel && isNotHouseholdHead && isValidCitizenName(val)) {
            citizenName = normalizeCitizenName(val);
          }
        }

        // --- MATCH CCCD ---
        if (!cccd && val.match(/^0[0-9]{11}$/)) {
          const isCccdLabel = context.includes('định danh') || context.includes('cccd') || context.includes('đdcn') || context.includes('cmnd');
          if (isCccdLabel && !context.includes('chủ hộ')) {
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

      // B2. Quét đối chiếu nhãn <-> phần tử hiển thị chỉ-đọc (khi màn hình chi tiết render dạng div/span/td)
      if (!citizenName) {
        const valueControls = Array.from(document.querySelectorAll('.form-control, div[class*="value"], span[class*="value"], td[class*="value"], p[class*="value"]'));
        for (const el of valueControls) {
          if (el.querySelector('input, select, textarea, label')) continue;
          const val = (el.innerText || el.textContent || '').trim();
          if (!val || !isValidCitizenName(val)) continue;
          const context = buildTightFieldContext(el);
          const isNameLabel = context.includes('họ và tên') || context.includes('họ tên') || context.includes('họ, chữ đệm') || context.includes('chữ đệm') || context.includes('người nộp') || context.includes('người kê khai');
          if (isNameLabel && !OTHER_PERSON_CONTEXT_RE.test(context)) {
            citizenName = normalizeCitizenName(val);
            break;
          }
        }
      }

      // B3. Tìm trực tiếp theo nhãn DOM -> phần tử giá trị liền kề trong cùng nhóm trường
      if (!citizenName) {
        const labelNodes = Array.from(document.querySelectorAll('label, th, td, span, div, p'));
        for (const lbl of labelNodes) {
          if (lbl.children && lbl.children.length > 2) continue;
          const lblTxt = (lbl.innerText || lbl.textContent || '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
          if (!lblTxt || lblTxt.length > 45) continue;
          if (!/^(?:họ,\s*chữ\s*đệm\s*và\s*tên|họ\s*và\s*tên|họ\s*tên|người\s*nộp|người\s*kê\s*khai)\s*[:\*\-]*$/.test(lblTxt)) continue;

          const container = lbl.closest('.form-group, .ant-form-item, .el-form-item, .row, tr, td') || lbl.parentElement;
          if (container) {
            const innerInput = container.querySelector('input, textarea, select');
            if (innerInput) {
              const v = (innerInput.value || '').trim();
              if (isValidCitizenName(v)) {
                citizenName = normalizeCitizenName(v);
                break;
              }
            }
            const nextSib = lbl.nextElementSibling;
            if (nextSib) {
              const sibInput = nextSib.querySelector ? nextSib.querySelector('input, textarea') : null;
              const v = sibInput ? (sibInput.value || '').trim() : (nextSib.innerText || nextSib.textContent || '').trim();
              if (isValidCitizenName(v)) {
                citizenName = normalizeCitizenName(v);
                break;
              }
            }
          }
        }
      }

      // Step C: Fallbacks from visible text (duyệt từng dòng, hỗ trợ tên 2-8+ từ trên dòng kế tiếp hoặc cùng dòng, không nuốt chéo dòng nhãn)
      if (!citizenName) {
        const textLines = pageText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        for (let idx = 0; idx < textLines.length; idx++) {
          const line = textLines[idx];
          if (OTHER_PERSON_CONTEXT_RE.test(line)) continue;

          // Case C1: Nhãn và tên nằm trên cùng một dòng (vd: "Họ, chữ đệm và tên: NGUYỄN...")
          const inlineM = line.match(/^(?:Họ,\s*chữ\s*đệm\s*và\s*tên|Họ\s*và\s*tên|Họ\s*tên|Người\s*nộp|Người\s*kê\s*khai)\s*[:\*\-]+\s*(.+)$/i);
          if (inlineM && inlineM[1]) {
            const cand = inlineM[1].split(/\t|\s{3,}|(?:Ngày,\s*tháng|Số\s*định\s*danh|Số\s*điện\s*thoại|Giới\s*tính)/i)[0].trim();
            if (isValidCitizenName(cand)) {
              citizenName = normalizeCitizenName(cand);
              break;
            }
          }

          // Case C2: Dòng nhãn đứng riêng (vd: "Họ, chữ đệm và tên *"), giá trị nằm ở dòng ngay sau (bỏ qua dòng chỉ chứa "*")
          if (/^(?:Họ,\s*chữ\s*đệm\s*và\s*tên|Họ\s*và\s*tên|Họ\s*tên|Người\s*nộp|Người\s*kê\s*khai)[ \t]*[:\*\-]*$/i.test(line)) {
            for (let offset = 1; offset <= 2 && idx + offset < textLines.length; offset++) {
              const nextLine = textLines[idx + offset];
              if (nextLine === '*' || nextLine === ':') continue;
              const cand = nextLine.split(/\t|\s{3,}|(?:Ngày,\s*tháng|Số\s*định\s*danh|Số\s*điện\s*thoại|Giới\s*tính)/i)[0].trim();
              if (isValidCitizenName(cand)) {
                citizenName = normalizeCitizenName(cand);
                break;
              }
              break;
            }
            if (citizenName) break;
          }
        }
      }

      if (!citizenName) {
        const accName = getLoggedInCitizenName();
        if (isValidCitizenName(accName)) {
          citizenName = normalizeCitizenName(accName);
        }
      }

      if (!citizenName && activeSelectedDossier && activeSelectedDossier.dossier_code === dossierCode && isValidCitizenName(activeSelectedDossier.citizen_name)) {
        citizenName = normalizeCitizenName(activeSelectedDossier.citizen_name);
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
  // 9. SILENT BACKGROUND MODE (HUD DISABLED FOR CLEAN UI)
  // ========================================================
  function updateHudDisplay(dossier, state) {
    // Silent mode: Không chèn bất kỳ popup/widget nào lên màn hình Kiosk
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
    injectQuickActionButtons();
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    setTimeout(runScrapeCycle, 300);
  } else {
    window.addEventListener('DOMContentLoaded', () => {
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
