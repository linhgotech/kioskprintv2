/**
 * AutoTicket Enterprise v2 - Chrome/Edge Silent DOM Scraper
 * Intercepts public service portal DOM changes, extracts dossier fields
 * (Dossier Code, Full Name, CCCD, Phone, Receiving Agency),
 * and pushes payload via local WebSocket to C# Background Agent (ws://127.0.0.1:8765)
 * Author: Windows Edge Developer
 */

(() => {
  'use strict';

  const LOCAL_WS_URL = 'ws://127.0.0.1:8765';
  let ws = null;
  let isConnected = false;
  let lastScrapedDossierCode = '';
  let scrapeDebounceTimer = null;

  console.log('[AutoTicket Scraper] Initializing Silent DOM Scraper...');

  // --- Regex Matchers for Vietnamese Public Service Portals ---
  const REGEX_DOSSIER = /\b(G01[\.\w\d\/-]+|[0-9]{3}\.[0-9]{2}\.[0-9]{2}\.[A-Z0-9\.-]+|[A-Z]{1,3}\.[0-9]{6}\.[0-9]{4})\b/i;
  const REGEX_CCCD = /\b0[0-9]{11}\b/;
  const REGEX_PHONE = /\b(0[35789][0-9]{8})\b/;

  // --- Connect to Local C# Background Agent ---
  function connectLocalAgent() {
    try {
      ws = new WebSocket(LOCAL_WS_URL);

      ws.onopen = () => {
        console.log('[AutoTicket Scraper] Connected to Background Agent at', LOCAL_WS_URL);
        isConnected = true;
        // Trigger immediate scrape on connection
        scheduleScrape(200);
      };

      ws.onclose = () => {
        isConnected = false;
        console.warn('[AutoTicket Scraper] Background Agent disconnected. Retrying in 2s...');
        setTimeout(connectLocalAgent, 2000);
      };

      ws.onerror = (err) => {
        isConnected = false;
        ws.close();
      };
    } catch (e) {
      console.error('[AutoTicket Scraper] WebSocket exception:', e);
      setTimeout(connectLocalAgent, 3000);
    }
  }

  // --- Deep DOM Scraper Algorithm ---
  function performScrape() {
    try {
      const pageText = document.body ? document.body.innerText : '';
      if (!pageText) return;

      // 1. Find Dossier Code
      let dossierCode = null;
      
      // Strategy A: Targeted input fields or labels
      const codeInputs = document.querySelectorAll('input, td, span, div, strong, b');
      for (const el of codeInputs) {
        const text = (el.value || el.innerText || '').trim();
        const match = text.match(REGEX_DOSSIER);
        if (match) {
          dossierCode = match[0].toUpperCase();
          break;
        }
      }

      // Strategy B: Full text regex match
      if (!dossierCode) {
        const bodyMatch = pageText.match(REGEX_DOSSIER);
        if (bodyMatch) {
          dossierCode = bodyMatch[0].toUpperCase();
        }
      }

      if (!dossierCode) {
        // No dossier found currently on screen
        return;
      }

      // Prevent redundant transmissions if already sent
      if (dossierCode === lastScrapedDossierCode) {
        return;
      }

      // 2. Find Citizen Name
      let citizenName = 'NGƯỜI NỘP HỒ SƠ';
      const nameLabels = ['họ và tên', 'người nộp', 'chủ hồ sơ', 'người thực hiện', 'họ tên'];
      for (const el of document.querySelectorAll('tr, div, p, label')) {
        const lower = (el.innerText || '').toLowerCase();
        for (const label of nameLabels) {
          if (lower.includes(label)) {
            // Find adjacent value or input
            const input = el.querySelector('input');
            if (input && input.value) {
              citizenName = input.value.trim().toUpperCase();
              break;
            }
            const parts = el.innerText.split(':');
            if (parts.length > 1 && parts[1].trim().length > 3) {
              citizenName = parts[1].trim().replace(/\n.*$/, '').toUpperCase();
              break;
            }
          }
        }
        if (citizenName !== 'NGƯỜI NỘP HỒ SƠ') break;
      }

      // 3. Find CCCD
      let cccd = '';
      const cccdMatch = pageText.match(REGEX_CCCD);
      if (cccdMatch) {
        cccd = cccdMatch[0];
      }

      // 4. Find Phone
      let phone = '';
      const phoneMatch = pageText.match(REGEX_PHONE);
      if (phoneMatch) {
        phone = phoneMatch[0];
      }

      // 5. Find Agency
      let agency = 'Bộ phận Tiếp nhận & Trả kết quả';
      const agencyLabels = ['công an', 'ubnd', 'bộ phận một cửa', 'sở ', 'quận ', 'phường '];
      for (const headerEl of document.querySelectorAll('h1, h2, h3, .header, .title, .agency-name')) {
        const text = (headerEl.innerText || '').trim();
        const lower = text.toLowerCase();
        if (agencyLabels.some(l => lower.includes(l)) && text.length < 80) {
          agency = text;
          break;
        }
      }

      // Package Payload
      const payload = {
        type: 'DOSSIER_DETECTED',
        dossier_code: dossierCode,
        citizen_name: citizenName,
        cccd: cccd,
        phone: phone,
        agency: agency,
        timestamp: Date.now()
      };

      console.log('[AutoTicket Scraper] Extracted Dossier:', payload);
      lastScrapedDossierCode = dossierCode;

      // Save to chrome storage for popup inspection
      if (chrome && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ lastDossier: payload });
      }

      // Push to Local Background Agent via WebSocket
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
        console.log('[AutoTicket Scraper] Dispatched to Local Agent successfully!');
      } else {
        console.warn('[AutoTicket Scraper] Local Agent not connected. Retrying push...');
      }

    } catch (err) {
      console.error('[AutoTicket Scraper] Scrape error:', err);
    }
  }

  function scheduleScrape(delayMs = 300) {
    if (scrapeDebounceTimer) clearTimeout(scrapeDebounceTimer);
    scrapeDebounceTimer = setTimeout(performScrape, delayMs);
  }

  // --- DOM Mutation Observer for Single Page Applications (SPA) ---
  const observer = new MutationObserver((mutations) => {
    scheduleScrape(400);
  });

  observer.observe(document.documentElement || document.body, {
    childList: true,
    subtree: true,
    characterData: true
  });

  // Regular backup poll
  setInterval(() => {
    scheduleScrape(500);
  }, 3000);

  // Initialize Connection
  connectLocalAgent();

})();
