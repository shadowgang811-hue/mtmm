-- Add a pending membership state for self-registered traders awaiting chairperson approval.
CREATE TABLE store_members_new (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('chairperson','committee_member','trader')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending','invited','suspended')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT,
  UNIQUE(store_id, user_id)
);
INSERT INTO store_members_new (id, store_id, user_id, role, status, created_at, last_seen_at)
SELECT id, store_id, user_id, role, status, created_at, last_seen_at FROM store_members;
DROP TABLE store_members;
ALTER TABLE store_members_new RENAME TO store_members;
CREATE INDEX IF NOT EXISTS idx_store_members_user ON store_members(user_id, status);
CREATE INDEX IF NOT EXISTS idx_store_members_store ON store_members(store_id, role, status);
