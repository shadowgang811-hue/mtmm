-- Store-scoped member invitations and last-seen presence.
PRAGMA foreign_keys = OFF;

ALTER TABLE store_members RENAME TO store_members_legacy;
CREATE TABLE store_members (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('chairperson','committee_member','trader')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','invited','suspended')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT,
  UNIQUE(store_id, user_id)
);
INSERT INTO store_members (id, store_id, user_id, role, status, created_at)
SELECT id, store_id, user_id,
       CASE role WHEN 'committee' THEN 'committee_member' ELSE role END,
       status, created_at
FROM store_members_legacy;
DROP TABLE store_members_legacy;
CREATE INDEX IF NOT EXISTS idx_store_members_user ON store_members(user_id, status);
CREATE INDEX IF NOT EXISTS idx_store_members_store ON store_members(store_id, role, status);

CREATE TABLE IF NOT EXISTS member_invitations (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  gender TEXT NOT NULL CHECK (gender IN ('male','female')),
  role TEXT NOT NULL CHECK (role IN ('committee_member','trader')),
  position TEXT,
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited','accepted','cancelled')),
  firebase_uid TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  accepted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_member_invitations_store ON member_invitations(store_id, status);
CREATE INDEX IF NOT EXISTS idx_member_invitations_email ON member_invitations(email, status);

PRAGMA foreign_keys = ON;
