document.addEventListener('DOMContentLoaded', () => {
  const badge = document.getElementById('agentStatus');
  const popCode = document.getElementById('popDossierCode');
  const popName = document.getElementById('popName');
  const popCccd = document.getElementById('popCccd');
  const popPhone = document.getElementById('popPhone');
  const popAgency = document.getElementById('popAgency');
  const popTime = document.getElementById('popTime');
  const btnSync = document.getElementById('btnManualSync');

  // Load last dossier from storage
  if (chrome && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(['lastDossier', 'agentStatus'], (res) => {
      if (res && res.lastDossier) {
        renderDossier(res.lastDossier);
      }
      if (res && res.agentStatus === 'ONLINE') {
        setOnlineBadge();
      }
    });
  }

  function renderDossier(d) {
    popCode.innerText = d.dossier_code || 'Chưa phát hiện';
    popName.innerText = d.citizen_name || '--';
    popCccd.innerText = d.cccd ? `${d.cccd.slice(0, 4)}***${d.cccd.slice(-2)}` : '--';
    popPhone.innerText = d.phone || '--';
    if (popAgency) popAgency.innerText = d.agency || '--';
    popTime.innerText = d.timestamp ? new Date(d.timestamp).toLocaleTimeString('vi-VN') : '--';
  }

  function setOnlineBadge() {
    badge.className = 'badge online';
    badge.innerText = 'Agent: Online';
  }

  function setOfflineBadge() {
    badge.className = 'badge offline';
    badge.innerText = 'Agent: Offline';
  }

  // Ping Local Agent via HTTP
  fetch('http://127.0.0.1:8765', { method: 'GET', cache: 'no-store' })
    .then(r => {
      if (r.ok) setOnlineBadge();
      else setOfflineBadge();
    })
    .catch(() => {
      // Check via background SW
      if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage({ type: 'CHECK_AGENT' }, (res) => {
          if (res && res.online) setOnlineBadge();
          else setOfflineBadge();
          if (res && res.lastDossier) renderDossier(res.lastDossier);
        });
      }
    });

  // Manual Sync Button
  btnSync.onclick = () => {
    btnSync.innerText = 'Đang đồng bộ...';
    if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ type: 'FORCE_SYNC' }, (res) => {
        if (res && res.success) {
          btnSync.innerText = '✓ Đã đồng bộ thành công!';
          setTimeout(() => { btnSync.innerText = '📲 ĐỒNG BỘ THỦ CÔNG LÊN CLOUD'; }, 2000);
        } else {
          btnSync.innerText = 'Chưa phát hiện hồ sơ trên trang';
          setTimeout(() => { btnSync.innerText = '📲 ĐỒNG BỘ THỦ CÔNG LÊN CLOUD'; }, 2000);
        }
      });
    }
  };
});
