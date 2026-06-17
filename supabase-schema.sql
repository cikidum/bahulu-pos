-- ============================================================
-- BAHULU ASLI YONG POS LITE — Supabase Schema (Sales Only)
-- Jalankan SQL ini di Supabase Dashboard → SQL Editor
-- ============================================================

-- Jika table lama wujud (versi penuh), buang dan buat semula:
DROP TABLE IF EXISTS bay_store;

CREATE TABLE bay_store (
  store_id TEXT PRIMARY KEY,
  products JSONB DEFAULT '[]'::jsonb,
  sales JSONB DEFAULT '[]'::jsonb,
  employees JSONB DEFAULT '[]'::jsonb,
  settings JSONB DEFAULT '{}'::jsonb,
  receipt_counter INTEGER DEFAULT 1,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_bay_store_updated ON bay_store(updated_at);

ALTER TABLE bay_store ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bay_store_anon_all" ON bay_store;
CREATE POLICY "bay_store_anon_all" ON bay_store
  FOR ALL USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION update_bay_store_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS bay_store_updated ON bay_store;
CREATE TRIGGER bay_store_updated
  BEFORE UPDATE ON bay_store
  FOR EACH ROW EXECUTE FUNCTION update_bay_store_timestamp();
