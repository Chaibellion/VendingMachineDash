-- - farms.notes: the operator's own free-text notes
-- - alerts.source: whether the dashboard or the bot raised the alert
-- - alerts.level: the Level shown in the alerts log (Info/Warning/Error/Success)
-- - servers.*_running / last_ingest_at: whether the bot is running, and the server_down alert
--   ("no ingest received in over 30 minutes")

ALTER TABLE farms ADD COLUMN notes TEXT;

ALTER TABLE alerts ADD COLUMN source TEXT NOT NULL DEFAULT 'dashboard';
ALTER TABLE alerts ADD COLUMN level TEXT NOT NULL DEFAULT 'warning';

ALTER TABLE servers ADD COLUMN botdaddy_running INTEGER DEFAULT 0;
ALTER TABLE servers ADD COLUMN last_ingest_at INTEGER;
