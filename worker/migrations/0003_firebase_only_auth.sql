-- Firebase Authentication is the sole identity and session manager.
-- Preserve MTMM user/store profiles and membership relationships.
-- Remove only legacy D1 password material and D1-managed sessions.
UPDATE users
SET password_hash = '', password_salt = '', password_iterations = 0;
DROP TABLE IF EXISTS sessions;
ALTER TABLE users DROP COLUMN password_hash;
ALTER TABLE users DROP COLUMN password_salt;
ALTER TABLE users DROP COLUMN password_iterations;
