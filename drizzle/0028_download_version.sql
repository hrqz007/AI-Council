-- Additive only. Existing upload tickets and backups remain compatible.
ALTER TABLE transfer_tickets ADD COLUMN file_version TEXT;
ALTER TABLE transfer_tickets ADD COLUMN test_only INTEGER NOT NULL DEFAULT 0;
ALTER TABLE transfer_tickets ADD COLUMN permissions_json TEXT;
