/**
 * VNeID AutoTicket Enterprise v2 - Cloud WebServer & Admin Hub
 * Built with native Node.js (node:http, node:crypto, node:fs)
 * Zero external package dependency needed for core execution!
 * Author: AGENT 6 (Back-End Developer) & AGENT 4 (Security Lead)
 */

const http = require('node:http');
const url = require('node:url');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const db = require('./db-adapter');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

// Utility: Generate HMAC-SHA256 Signature
function computeHmacSignature(kid, ts, nonce, secretKey) {
  const payload = `${kid}${ts}${nonce}`;
  return crypto.createHmac('sha256', secretKey).update(payload).digest('hex');
}

// Utility: Verify HMAC-SHA256 Signature with Sliding Window
function verifyHmacSignature(kid, ts, nonce, sig, secretKey, windowSeconds = 60) {
  const now = Math.floor(Date.now() / 1000);
  const parsedTs = parseInt(ts, 10);

  if (isNaN(parsedTs)) return { valid: false, reason: 'INVALID_TIMESTAMP' };

  // Sliding window check: strictly within 60s
  if (Math.abs(now - parsedTs) > windowSeconds) {
    return { valid: false, reason: 'EXPIRED_TIME_WINDOW', diff: Math.abs(now - parsedTs) };
  }

  const expectedSig = computeHmacSignature(kid, ts, nonce, secretKey);
  const sigMatch = crypto.timingSafeEqual(
    Buffer.from(sig, 'hex'),
    Buffer.from(expectedSig, 'hex')
  );

  if (!sigMatch) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }

  return { valid: true };
}

// MIME Types Map
const MIME_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.js': 'application/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.json': 'application/json; charset=UTF-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

// Request Body Parser Helper
function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1e6) { // 1MB limit
        req.destroy();
        reject(new Error('Payload Too Large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

// Send JSON Response Helper with CORS
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=UTF-8',
    'Access-Control-Allow-Origin': CORS_ORIGIN,
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
  });
  res.end(JSON.stringify(data));
}

// Static File Server
function serveStaticFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=UTF-8' });
        res.end('404 Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=UTF-8' });
        res.end('500 Server Error');
      }
      return;
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(content);
  });
}

// HTTP Server Handler
const server = http.createServer(async (req, res) => {
  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;
  const method = req.method;

  // Handle CORS Preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
    });
    res.end();
    return;
  }

  try {
    // ----------------------------------------------------
    // REST API ENDPOINTS
    // ----------------------------------------------------

    // 1. GET /api/kiosks - List all kiosks
    if (pathname === '/api/kiosks' && method === 'GET') {
      const kiosks = await db.getAllKiosks();
      return sendJson(res, 200, { success: true, data: kiosks });
    }

    // 2. POST /api/kiosks - Create / Update kiosk
    if (pathname === '/api/kiosks' && method === 'POST') {
      const body = await parseJsonBody(req);
      if (!body.kiosk_id || !body.name || !body.agency) {
        return sendJson(res, 400, { success: false, message: 'Missing required kiosk fields' });
      }
      if (!body.secret_key) {
        body.secret_key = 'SK_' + crypto.randomBytes(16).toString('hex');
      }
      const saved = await db.upsertKiosk(body);
      return sendJson(res, 200, { success: true, data: saved });
    }

    // 3. DELETE /api/kiosks/:id - Delete kiosk
    if (pathname.startsWith('/api/kiosks/') && method === 'DELETE') {
      const kioskId = decodeURIComponent(pathname.replace('/api/kiosks/', ''));
      await db.deleteKiosk(kioskId);
      return sendJson(res, 200, { success: true, message: `Kiosk ${kioskId} deleted` });
    }

    // 4. POST /api/generate-qr - Generate time-bound signed QR link
    if (pathname === '/api/generate-qr' && method === 'POST') {
      const body = await parseJsonBody(req);
      const { kiosk_id, base_url } = body;
      
      const kiosk = await db.getKioskById(kiosk_id);
      if (!kiosk) {
        return sendJson(res, 404, { success: false, message: 'Kiosk not found' });
      }

      const ts = Math.floor(Date.now() / 1000).toString();
      const nonce = crypto.randomBytes(8).toString('hex');
      const sig = computeHmacSignature(kiosk.kiosk_id, ts, nonce, kiosk.secret_key);

      const host = base_url || `${req.headers.host ? (req.headers['x-forwarded-proto'] || 'http') + '://' + req.headers.host : 'http://localhost:' + PORT}`;
      const signedUrl = `${host}/k?kid=${encodeURIComponent(kiosk.kiosk_id)}&ts=${ts}&nonce=${nonce}&sig=${sig}`;

      return sendJson(res, 200, {
        success: true,
        data: {
          kiosk_id: kiosk.kiosk_id,
          name: kiosk.name,
          agency: kiosk.agency,
          ts,
          nonce,
          sig,
          url: signedUrl
        }
      });
    }

    // 5. POST /api/verify-token - Verify QR token
    if (pathname === '/api/verify-token' && method === 'POST') {
      const body = await parseJsonBody(req);
      const { kid, ts, nonce, sig } = body;

      if (!kid || !ts || !nonce || !sig) {
        return sendJson(res, 400, { valid: false, reason: 'MISSING_PARAMETERS' });
      }

      const kiosk = await db.getKioskById(kid);
      if (!kiosk) {
        return sendJson(res, 404, { valid: false, reason: 'KIOSK_NOT_FOUND' });
      }

      const result = verifyHmacSignature(kid, ts, nonce, sig, kiosk.secret_key);
      return sendJson(res, result.valid ? 200 : 403, result);
    }

    // 6. GET /api/analytics - Summary KPI & statistics
    if (pathname === '/api/analytics' && method === 'GET') {
      const summary = await db.getAnalyticsSummary();
      return sendJson(res, 200, { success: true, data: summary });
    }

    // 7. POST /api/telemetry - Ingest kiosk heartbeat
    if (pathname === '/api/telemetry' && method === 'POST') {
      const body = await parseJsonBody(req);
      const { kiosk_id, status, latency_ms } = body;
      if (kiosk_id && status) {
        await db.updateKioskStatus(kiosk_id, status, latency_ms || 0);
      }
      return sendJson(res, 200, { success: true });
    }

    // 8. POST /api/print-log - Record print operation
    if (pathname === '/api/print-log' && method === 'POST') {
      const body = await parseJsonBody(req);
      const { kiosk_id, req_id, dossier_code, status, latency_ms, error_msg } = body;
      if (!kiosk_id || !req_id || !dossier_code || !status) {
        return sendJson(res, 400, { success: false, message: 'Invalid print log payload' });
      }
      const recorded = await db.recordPrintLog(kiosk_id, req_id, dossier_code, status, latency_ms, error_msg);
      return sendJson(res, 200, { success: recorded, isDuplicate: !recorded });
    }

    // 9. POST /api/print - HTTP Failover Print Dispatch
    if (pathname === '/api/print' && method === 'POST') {
      const body = await parseJsonBody(req);
      const { kiosk_id, dossier_code, req_id } = body;
      console.log(`[HTTP Print Relay] Kiosk: ${kiosk_id}, Dossier: ${dossier_code}, Req: ${req_id}`);
      return sendJson(res, 200, { success: true, status: 'QUEUED', message: 'Print dispatch relayed' });
    }

    // ----------------------------------------------------
    // STATIC WEB ROUTING (Clean, Unified SPA)
    // ----------------------------------------------------

    // Route: / or /k or /client -> Serves index.html
    if (pathname === '/' || pathname === '/index.html' || pathname === '/k' || pathname === '/client') {
      return serveStaticFile(res, path.join(PUBLIC_DIR, 'index.html'));
    }

    // General Static Assets from public/
    let safePath = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
    let fullPath = path.join(PUBLIC_DIR, safePath);

    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      return serveStaticFile(res, fullPath);
    }

    // Default Fallback to index.html for SPA routing
    const indexPath = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(indexPath)) {
      return serveStaticFile(res, indexPath);
    }

    // Not Found Fallback
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=UTF-8' });
    res.end('404 Page Not Found - AutoTicket Enterprise v2');

  } catch (err) {
    console.error('[Server Error]', err);
    sendJson(res, 500, { success: false, error: err.message });
  }
});

// Start Server
server.listen(PORT, '0.0.0.0', () => {
  console.log(`====================================================`);
  console.log(` AutoTicket Enterprise v2 - Server Hub Active      `);
  console.log(` HTTP Listening on: http://localhost:${PORT}        `);
  console.log(` Domain:            https://kioskp.lamthutuc.vn     `);
  console.log(` EMQX Broker:       y79b12d1.ala.eu-central-1.emqxsl.com`);
  console.log(`====================================================`);
});
