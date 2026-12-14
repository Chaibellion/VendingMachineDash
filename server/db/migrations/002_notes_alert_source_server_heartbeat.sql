-- Three columns the product spec describes in prose but never added to the
-- Section 5 schema:
-- - farms.notes: Section 10's operator-only free-text notes field
-- - alerts.source: Section 13's "Dashboard" vs "BotDaddy" tag on each alert row
-- - servers.botdaddy_running / last_ingest_at: Section 9's bot-status heartbeat
--   and Section 13's server_down alert ("no ingest received in over 30 minutes")

ALTER TABLE farms ADD COLUMN notes TEXT;

ALTER TABLE alerts ADD COLUMN source TEXT NOT NULL DEFAULT 'dashboard';
-- Section 13's log view also shows a Level pill (Info/Warning/Error/Success) reusing
-- the same colour tokens as farm status (teal/amber/red/green) — another column the
-- schema never gained.
ALTER TABLE alerts ADD COLUMN level TEXT NOT NULL DEFAULT 'warning';

ALTER TABLE servers ADD COLUMN botdaddy_running INTEGER DEFAULT 0;
ALTER TABLE servers ADD COLUMN last_ingest_at INTEGER;
