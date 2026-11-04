document.addEventListener('DOMContentLoaded', () => {
  if (chrome && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(['lastDossier'], (res) => {
      if (res && res.lastDossier) {
        const d = res.lastDossier;
        document.getElementById('popDossierCode').innerText = d.dossier_code || 'Chưa phát hiện';
        document.getElementById('popName').innerText = d.citizen_name || '--';
        document.getElementById('popCccd').innerText = d.cccd || '--';
        document.getElementById('popPhone').innerText = d.phone || '--';
        document.getElementById('popTime').innerText = new Date(d.timestamp).toLocaleTimeString();
      }
    });
  }

  // Check Local Agent WebSocket directly
  try {
    const ws = new WebSocket('ws://127.0.0.1:8765');
    ws.onopen = () => {
      const badge = document.getElementById('agentStatus');
      badge.className = 'badge online';
      badge.innerText = 'Agent: Online';
      ws.close();
    };
    ws.onerror = () => {
      const badge = document.getElementById('agentStatus');
      badge.className = 'badge offline';
      badge.innerText = 'Agent: Offline';
    };
  } catch (e) { /* ignore */ }
});
