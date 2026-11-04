/**
 * VNeID AutoTicket Enterprise v2 - Unified Database Adapter
 * Seamlessly switches between Supabase (PostgreSQL) when DATABASE_URL is set,
 * and built-in local SQLite for local offline development.
 */

const sqliteDb = require('./database');

let pgPool = null;
const DATABASE_URL = process.env.DATABASE_URL || process.env.SUPABASE_DB_URL;

if (DATABASE_URL) {
  try {
    const { Pool } = require('pg');
    pgPool = new Pool({
      connectionString: DATABASE_URL,
      ssl: { rejectUnauthorized: false },
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000
    });
    console.log('[Database] Connected to Supabase PostgreSQL Database.');
  } catch (err) {
    console.warn('[Database] Failed to load "pg" module. Falling back to local SQLite.', err.message);
    pgPool = null;
  }
} else {
  console.log('[Database] No DATABASE_URL found. Running with local SQLite database.');
}

class UnifiedDatabaseAdapter {
  isPostgres() {
    return pgPool !== null;
  }

  async getAllKiosks() {
    if (this.isPostgres()) {
      const res = await pgPool.query('SELECT * FROM public.kiosks ORDER BY kiosk_id ASC');
      return res.rows;
    }
    return sqliteDb.getAllKiosks();
  }

  async getKioskById(kioskId) {
    if (this.isPostgres()) {
      const res = await pgPool.query('SELECT * FROM public.kiosks WHERE kiosk_id = $1', [kioskId]);
      return res.rows[0] || null;
    }
    return sqliteDb.getKioskById(kioskId);
  }

  async upsertKiosk(kiosk) {
    if (this.isPostgres()) {
      const query = `
        INSERT INTO public.kiosks (kiosk_id, name, agency, secret_key, printer_name, status, last_seen)
        VALUES ($1, $2, $3, $4, $5, 'OFFLINE', $6)
        ON CONFLICT (kiosk_id) DO UPDATE SET
          name = EXCLUDED.name,
          agency = EXCLUDED.agency,
          secret_key = EXCLUDED.secret_key,
          printer_name = EXCLUDED.printer_name,
          updated_at = NOW()
        RETURNING *;
      `;
      const res = await pgPool.query(query, [
        kiosk.kiosk_id,
        kiosk.name,
        kiosk.agency,
        kiosk.secret_key,
        kiosk.printer_name || 'POS-80',
        Date.now()
      ]);
      return res.rows[0];
    }
    return sqliteDb.upsertKiosk(kiosk);
  }

  async deleteKiosk(kioskId) {
    if (this.isPostgres()) {
      await pgPool.query('DELETE FROM public.kiosks WHERE kiosk_id = $1', [kioskId]);
      return true;
    }
    return sqliteDb.deleteKiosk(kioskId);
  }

  async updateKioskStatus(kioskId, status, latencyMs = 0) {
    if (this.isPostgres()) {
      const now = Date.now();
      await pgPool.query('UPDATE public.kiosks SET status = $1, last_seen = $2 WHERE kiosk_id = $3', [status, now, kioskId]);
      await pgPool.query('INSERT INTO public.telemetry_logs (kiosk_id, status, latency_ms, timestamp) VALUES ($1, $2, $3, $4)', [kioskId, status, latencyMs, now]);
      return;
    }
    sqliteDb.updateKioskStatus(kioskId, status, latencyMs);
  }

  async recordPrintLog(kioskId, reqId, dossierCode, status, latencyMs = 0, errorMsg = null) {
    if (this.isPostgres()) {
      try {
        const query = `
          INSERT INTO public.print_logs (kiosk_id, req_id, dossier_code, status, latency_ms, error_msg, timestamp)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
        `;
        await pgPool.query(query, [kioskId, reqId, dossierCode, status, latencyMs, errorMsg, Date.now()]);
        return true;
      } catch (err) {
        if (err.code === '23505') { // unique_violation in postgres
          console.warn(`[Supabase] Idempotency catch: Duplicate req_id ${reqId} rejected.`);
          return false;
        }
        throw err;
      }
    }
    return sqliteDb.recordPrintLog(kioskId, reqId, dossierCode, status, latencyMs, errorMsg);
  }

  async getAnalyticsSummary() {
    if (this.isPostgres()) {
      const totalPrintsRes = await pgPool.query('SELECT COUNT(*) as count FROM public.print_logs');
      const successPrintsRes = await pgPool.query("SELECT COUNT(*) as count FROM public.print_logs WHERE status = 'SUCCESS'");
      const failedPrintsRes = await pgPool.query("SELECT COUNT(*) as count FROM public.print_logs WHERE status != 'SUCCESS'");
      const totalKiosksRes = await pgPool.query('SELECT COUNT(*) as count FROM public.kiosks');
      const onlineKiosksRes = await pgPool.query("SELECT COUNT(*) as count FROM public.kiosks WHERE status = 'ONLINE'");

      const totalPrints = parseInt(totalPrintsRes.rows[0].count, 10);
      const successPrints = parseInt(successPrintsRes.rows[0].count, 10);
      const failedPrints = parseInt(failedPrintsRes.rows[0].count, 10);
      const totalKiosks = parseInt(totalKiosksRes.rows[0].count, 10);
      const onlineKiosks = parseInt(onlineKiosksRes.rows[0].count, 10);

      const kioskBreakdownRes = await pgPool.query(`
        SELECT 
          k.kiosk_id,
          k.name,
          k.status,
          COUNT(p.id) as total_prints,
          SUM(CASE WHEN p.status = 'SUCCESS' THEN 1 ELSE 0 END) as success_prints
        FROM public.kiosks k
        LEFT JOIN public.print_logs p ON k.kiosk_id = p.kiosk_id
        GROUP BY k.kiosk_id, k.name, k.status
      `);

      return {
        kpi: {
          totalPrints,
          successPrints,
          failedPrints,
          successRate: totalPrints > 0 ? ((successPrints / totalPrints) * 100).toFixed(1) : '100.0',
          totalKiosks,
          onlineKiosks
        },
        hourlyData: [],
        kioskBreakdown: kioskBreakdownRes.rows
      };
    }
    return sqliteDb.getAnalyticsSummary();
  }
}

module.exports = new UnifiedDatabaseAdapter();
