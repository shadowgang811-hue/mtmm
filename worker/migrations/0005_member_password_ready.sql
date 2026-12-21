-- Record when an invited member has successfully created or linked a Firebase password.
ALTER TABLE member_invitations ADD COLUMN password_ready INTEGER NOT NULL DEFAULT 0;
