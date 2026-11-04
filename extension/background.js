/**
 * AutoTicket Enterprise v2 - Extension Background Service Worker
 * Acts as a secure, privileged network bridge between Webpage DOM Scraper
 * and Localhost Kiosk Agent (http://127.0.0.1:8765) without CSP / Mixed-Content restrictions.
 */

const LOCAL_AGENT_HTTP = 'http://127.0.0.1:8765';
const LOCAL_AGENT_WS = 'ws://127.0.0.1:8765';

let isAgentOnline = false;
let lastKnownDossier = null;

// Periodic Agent Health Check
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

// Forward dossier payload to Local Background Agent
async function forwardToLocalAgent(dossierPayload) {
  let httpSuccess = false;

  // 1. HTTP POST to Local Agent
  try {
    console.log('[Background SW] Sending dossier to local agent via HTTP POST:', dossierPayload.dossier_code);
    const resp = await fetch(LOCAL_AGENT_HTTP, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(dossierPayload)
    });
    if (resp.ok) {
      console.log('[Background SW] Local agent accepted dossier successfully via HTTP!');
      httpSuccess = true;
      isAgentOnline = true;
      chrome.storage.local.set({ agentStatus: 'ONLINE', lastDossier: dossierPayload, lastSyncTime: Date.now() });
    }
  } catch (err) {
    console.warn('[Background SW] HTTP push to agent failed:', err.message);
  }

  // 2. Fallback / Parallel WebSocket push
  try {
    const ws = new WebSocket(LOCAL_AGENT_WS);
    ws.onopen = () => {
      ws.send(JSON.stringify(dossierPayload));
      console.log('[Background SW] Dossier pushed to agent via WebSocket!');
      setTimeout(() => ws.close(), 500);
    };
    ws.onerror = (e) => {
      // WS error ignored if HTTP succeeded
    };
  } catch (e) {
    // ignore
  }

  return httpSuccess;
}

// Handle runtime messages from content script or popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'DOSSIER_DETECTED') {
    lastKnownDossier = message.payload;
    forwardToLocalAgent(message.payload).then(ok => {
      sendResponse({ status: ok ? 'DISPATCHED' : 'PENDING_AGENT', payload: message.payload });
    });
    return true; // Keep sendResponse channel open async
  }

  if (message.type === 'CHECK_AGENT') {
    checkAgentHealth().then(online => {
      sendResponse({ online, lastDossier: lastKnownDossier });
    });
    return true;
  }

  if (message.type === 'FORCE_SYNC') {
    if (lastKnownDossier) {
      forwardToLocalAgent(lastKnownDossier).then(ok => {
        sendResponse({ success: ok, dossier: lastKnownDossier });
      });
      return true;
    } else {
      sendResponse({ success: false, error: 'NO_DOSSIER' });
    }
  }
});

// Periodic ping every 10s
setInterval(checkAgentHealth, 10000);
checkAgentHealth();
