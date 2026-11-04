/**
 * VNeID AutoTicket Enterprise v2 - Database Module
 * Uses Node.js 22+ built-in node:sqlite (Zero external C++ binary dependencies)
 * Author: AGENT 6 (Back-End & Database Specialist)
 */

const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'vneid_kiosk.db');

class KioskDatabase {
  constructor(dbPath = DB_PATH) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;

      CREATE TABLE IF NOT EXISTS kiosks (
        kiosk_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        agency TEXT NOT NULL,
        secret_key TEXT NOT NULL,
        printer_name TEXT DEFAULT 'POS-80',
        paper_status TEXT DEFAULT 'OK',
        status TEXT DEFAULT 'OFFLINE',
        last_seen INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS print_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kiosk_id TEXT NOT NULL,
        req_id TEXT NOT NULL UNIQUE,
        dossier_code TEXT NOT NULL,
        status TEXT NOT NULL,
        latency_ms INTEGER DEFAULT 0,
        error_msg TEXT,
        timestamp INTEGER NOT NULL,
        FOREIGN KEY(kiosk_id) REFERENCES kiosks(kiosk_id)
      );

      CREATE TABLE IF NOT EXISTS telemetry_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kiosk_id TEXT NOT NULL,
        status TEXT NOT NULL,
        latency_ms INTEGER DEFAULT 0,
        firmware_ver TEXT,
        timestamp INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_print_logs_kiosk ON print_logs(kiosk_id, timestamp);
      CREATE INDEX IF NOT EXISTS idx_telemetry_kiosk ON telemetry_logs(kiosk_id, timestamp);
    `);
  }

  // Kiosk CRUD Operations
  getAllKiosks() {
    return this.db.prepare('SELECT * FROM kiosks ORDER BY kiosk_id ASC').all();
  }

  getKioskById(kioskId) {
    return this.db.prepare('SELECT * FROM kiosks WHERE kiosk_id = ?').get(kioskId);
  }

  upsertKiosk(kiosk) {
    const existing = this.getKioskById(kiosk.kiosk_id);
    if (existing) {
      const stmt = this.db.prepare(`
        UPDATE kiosks
        SET name = ?, agency = ?, secret_key = ?, printer_name = ?
        WHERE kiosk_id = ?
      `);
      stmt.run(kiosk.name, kiosk.agency, kiosk.secret_key, kiosk.printer_name || 'POS-80', kiosk.kiosk_id);
    } else {
      const stmt = this.db.prepare(`
        INSERT INTO kiosks (kiosk_id, name, agency, secret_key, printer_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      stmt.run(kiosk.kiosk_id, kiosk.name, kiosk.agency, kiosk.secret_key, kiosk.printer_name || 'POS-80', Date.now());
    }
    return this.getKioskById(kiosk.kiosk_id);
  }

  deleteKiosk(kioskId) {
    const stmt = this.db.prepare('DELETE FROM kiosks WHERE kiosk_id = ?');
    stmt.run(kioskId);
    return true;
  }

  updateKioskStatus(kioskId, status, latencyMs = 0) {
    const stmt = this.db.prepare(`
      UPDATE kiosks
      SET status = ?, last_seen = ?
      WHERE kiosk_id = ?
    `);
    stmt.run(status, Date.now(), kioskId);

    const logStmt = this.db.prepare(`
      INSERT INTO telemetry_logs (kiosk_id, status, latency_ms, timestamp)
      VALUES (?, ?, ?, ?)
    `);
    logStmt.run(kioskId, status, latencyMs, Date.now());
  }

  // Print Logging (Zero-PII Retention: Dossier code stored, Name/CCCD NEVER saved)
  recordPrintLog(kioskId, reqId, dossierCode, status, latencyMs = 0, errorMsg = null) {
    try {
      const stmt = this.db.prepare(`
        INSERT INTO print_logs (kiosk_id, req_id, dossier_code, status, latency_ms, error_msg, timestamp)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      stmt.run(kioskId, reqId, dossierCode, status, latencyMs, errorMsg, Date.now());
      return true;
    } catch (err) {
      if (err.message && err.message.includes('UNIQUE constraint failed')) {
        console.warn(`[Database] Idempotency catch: Duplicate req_id ${reqId} rejected.`);
        return false;
      }
      throw err;
    }
  }

  getAnalyticsSummary() {
    const totalPrints = this.db.prepare('SELECT COUNT(*) as count FROM print_logs').get().count;
    const successPrints = this.db.prepare("SELECT COUNT(*) as count FROM print_logs WHERE status = 'SUCCESS'").get().count;
    const failedPrints = this.db.prepare("SELECT COUNT(*) as count FROM print_logs WHERE status != 'SUCCESS'").get().count;
    const totalKiosks = this.db.prepare('SELECT COUNT(*) as count FROM kiosks').get().count;
    const onlineKiosks = this.db.prepare("SELECT COUNT(*) as count FROM kiosks WHERE status = 'ONLINE'").get().count;

    // Hourly distribution for today
    const hourlyStmt = this.db.prepare(`
      SELECT 
        strftime('%H', datetime(timestamp / 1000, 'unixepoch', 'localtime')) as hour,
        COUNT(*) as total,
        SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) as success
      FROM print_logs
      WHERE timestamp >= ?
      GROUP BY hour
      ORDER BY hour ASC
    `);
    const startOfDay = new Date().setHours(0, 0, 0, 0);
    const hourlyData = hourlyStmt.all(startOfDay);

    // Kiosk breakdown
    const kioskBreakdown = this.db.prepare(`
      SELECT 
        k.kiosk_id,
        k.name,
        k.status,
        COUNT(p.id) as total_prints,
        SUM(CASE WHEN p.status = 'SUCCESS' THEN 1 ELSE 0 END) as success_prints
      FROM kiosks k
      LEFT JOIN print_logs p ON k.kiosk_id = p.kiosk_id
      GROUP BY k.kiosk_id
    `).all();

    return {
      kpi: {
        totalPrints,
        successPrints,
        failedPrints,
        successRate: totalPrints > 0 ? ((successPrints / totalPrints) * 100).toFixed(1) : '100.0',
        totalKiosks,
        onlineKiosks
      },
      hourlyData,
      kioskBreakdown
    };
  }
}

module.exports = new KioskDatabase();
