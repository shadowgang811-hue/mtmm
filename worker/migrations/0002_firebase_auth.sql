-- Link MTMM chairperson identities to Firebase Authentication.
-- Existing account and store rows are preserved.
ALTER TABLE users ADD COLUMN firebase_uid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid);
