/**
 * AutoTicket Enterprise v2 - Global Centralized Configuration
 * Configured for subdomain: kioskp.lamthutuc.vn
 * Broker: y79b12d1.ala.eu-central-1.emqxsl.com (Ports 8883 / 8084)
 */

window.AUTOTICKET_CONFIG = {
  // Production Subdomain
  BASE_DOMAIN: 'https://kioskp.lamthutuc.vn',

  // EMQX Cloud Broker Configuration
  EMQX: {
    HOST: 'y79b12d1.ala.eu-central-1.emqxsl.com',
    PORT: 8084,
    PATH: '/mqtt',
    USE_SSL: true,
    
    // Role 1: Citizen Mobile WebClient
    MOBILE_AUTH: {
      USERNAME: 'mobile_web_user',
      PASSWORD: 'DFE595ADD90DF7B#kI'
    },
    
    // Role 2: Kiosk Agent & Admin Control Hub
    ADMIN_AUTH: {
      USERNAME: 'kiosk_backend_user',
      PASSWORD: 'DF6C4483BB7327C287@Ki'
    }
  },

  // Security Timeouts
  TIMEOUTS: {
    CAMERA_INACTIVITY_SEC: 60,   // Camera closes after 60s if no QR is scanned
    SESSION_INACTIVITY_SEC: 60,  // Active dossier session auto-closes after 60s without print
    QR_SLIDING_WINDOW_SEC: 60    // Max age of signed QR token
  },

  // Admin Master Key (Session Auth)
  ADMIN_DEFAULT_KEY: 'DF6C4483BB7327C287@Ki',

  // Backend API URL Discovery
  getBackendUrl: function () {
    const saved = localStorage.getItem('AUTOTICKET_BACKEND_API_URL');
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, '');
    }
    if (window.BACKEND_API_URL) {
      return window.BACKEND_API_URL.replace(/\/+$/, '');
    }
    if (window.location && window.location.origin && window.location.origin !== 'null') {
      return window.location.origin;
    }
    return 'https://kioskp.lamthutuc.vn';
  },

  setBackendUrl: function (url) {
    if (url) {
      localStorage.setItem('AUTOTICKET_BACKEND_API_URL', url.trim().replace(/\/+$/, ''));
    } else {
      localStorage.removeItem('AUTOTICKET_BACKEND_API_URL');
    }
  }
};
