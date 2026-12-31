-- Trader self-registration requests linked to an existing chairperson-owned store.
-- A request is not an active membership until the chairperson approves it.
CREATE TABLE IF NOT EXISTS trader_registration_requests (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  chairperson_email TEXT NOT NULL COLLATE NOCASE,
  full_name TEXT NOT NULL CHECK(length(full_name) BETWEEN 2 AND 80),
  phone TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  gender TEXT NOT NULL CHECK(gender IN ('male','female')),
  firebase_uid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  decided_at TEXT,
  decided_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_trader_requests_pending_email
  ON trader_registration_requests(email) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS idx_trader_requests_pending_phone
  ON trader_registration_requests(phone) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_trader_requests_store_status
  ON trader_registration_requests(store_id, status, created_at);
