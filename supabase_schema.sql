-- ==============================================================================
-- VNeID AutoTicket Enterprise v2 - Supabase PostgreSQL Database Schema
-- Production Ready for Supabase SQL Editor
-- Compatibility: PostgreSQL 14 / 15 / 16 / Supabase Cloud
-- ==============================================================================

-- 1. Enable UUID Extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. Create Table: kiosks (Danh sách trạm Kiosk)
CREATE TABLE IF NOT EXISTS public.kiosks (
    kiosk_id VARCHAR(50) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    agency VARCHAR(255) NOT NULL,
    secret_key VARCHAR(128) NOT NULL,
    printer_name VARCHAR(100) DEFAULT 'POS-80',
    paper_status VARCHAR(20) DEFAULT 'OK',
    status VARCHAR(20) DEFAULT 'OFFLINE',
    last_seen BIGINT DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT TIMEZONE('utc', NOW()),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT TIMEZONE('utc', NOW())
);

-- 3. Create Table: print_logs (Nhật ký in vé - Zero PII Retention)
-- LƯU Ý: Tuyệt đối không lưu Họ tên, CCCD, SĐT để tuân thủ Nghị định 13/2023/NĐ-CP
CREATE TABLE IF NOT EXISTS public.print_logs (
    id BIGSERIAL PRIMARY KEY,
    kiosk_id VARCHAR(50) NOT NULL REFERENCES public.kiosks(kiosk_id) ON DELETE CASCADE,
    req_id VARCHAR(64) NOT NULL UNIQUE, -- Idempotency Constraint chống in đúp
    dossier_code VARCHAR(100) NOT NULL,
    status VARCHAR(50) NOT NULL,
    latency_ms INTEGER DEFAULT 0,
    error_msg TEXT,
    timestamp BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT TIMEZONE('utc', NOW())
);

-- 4. Create Table: telemetry_logs (Nhật ký giám sát nhịp tim và tình trạng Kiosk)
CREATE TABLE IF NOT EXISTS public.telemetry_logs (
    id BIGSERIAL PRIMARY KEY,
    kiosk_id VARCHAR(50) NOT NULL REFERENCES public.kiosks(kiosk_id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL,
    latency_ms INTEGER DEFAULT 0,
    firmware_ver VARCHAR(50),
    timestamp BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT TIMEZONE('utc', NOW())
);

-- 5. Create Performance Indexes
CREATE INDEX IF NOT EXISTS idx_kiosks_status ON public.kiosks(status);
CREATE INDEX IF NOT EXISTS idx_print_logs_kiosk_time ON public.print_logs(kiosk_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_print_logs_req_id ON public.print_logs(req_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_kiosk_time ON public.telemetry_logs(kiosk_id, timestamp DESC);

-- 6. Trigger: Tự động cập nhật cột updated_at
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = TIMEZONE('utc', NOW());
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trigger_kiosks_updated_at ON public.kiosks;
CREATE TRIGGER trigger_kiosks_updated_at
    BEFORE UPDATE ON public.kiosks
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_updated_at();

-- 7. Row Level Security (RLS) Configuration
ALTER TABLE public.kiosks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.print_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telemetry_logs ENABLE ROW LEVEL SECURITY;

-- Allow public / backend service role read & write access
CREATE POLICY "Allow full access for backend service and web portal" 
    ON public.kiosks FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Allow insert and read print logs" 
    ON public.print_logs FOR ALL USING (true) WITH CHECK (true);

CREATE POLICY "Allow insert and read telemetry logs" 
    ON public.telemetry_logs FOR ALL USING (true) WITH CHECK (true);

-- 8. Enable Supabase Realtime (Tùy chọn: Đồng bộ trạng thái tức thì)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.kiosks;
        ALTER PUBLICATION supabase_realtime ADD TABLE public.print_logs;
    END IF;
END $$;

-- ==============================================================================
-- HOÀN TẤT: Dữ liệu khởi tạo hoàn toàn sạch (0 Kiosk demo)
-- Quản trị viên khởi tạo trạm đầu tiên trên giao diện Control Hub.
-- ==============================================================================
