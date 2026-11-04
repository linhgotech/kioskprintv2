/**
 * VNeID AutoTicket Enterprise v2 - Global Centralized Configuration
 * Configures Cloud EMQX IoT Credentials & Backend API endpoints
 */

window.VNEID_CONFIG = {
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

  // Backend API URL Discovery
  getBackendUrl: function () {
    // 1. Explicit override saved by admin in localStorage
    const saved = localStorage.getItem('VNEID_BACKEND_API_URL');
    if (saved && saved.trim()) {
      return saved.trim().replace(/\/+$/, '');
    }
    // 2. Window global variable if injected by hosting environment
    if (window.BACKEND_API_URL) {
      return window.BACKEND_API_URL.replace(/\/+$/, '');
    }
    // 3. Fallback to same-origin (if frontend & backend hosted together on Render/Node)
    if (window.location && window.location.origin && window.location.origin !== 'null') {
      // If hosted on vercel, and no custom backend set, prompt or use fallback
      return window.location.origin;
    }
    return 'http://localhost:3000';
  },

  setBackendUrl: function (url) {
    if (url) {
      localStorage.setItem('VNEID_BACKEND_API_URL', url.trim().replace(/\/+$/, ''));
    } else {
      localStorage.removeItem('VNEID_BACKEND_API_URL');
    }
  }
};
