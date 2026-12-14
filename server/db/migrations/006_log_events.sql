-- Informational "log" events — the success/info stream that shows on the Alerts
-- page's Activity log but is deliberately NOT an alert (never surfaces on Home).
-- Started with farm-run completions (run_completed); the same table is the home
-- for the future aux sources (supervisor/VBoxSVC/updater/event-log) once those
-- are wired up, via the `source` column.
CREATE TABLE log_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT NOT NULL,
  farm_id TEXT,
  source TEXT NOT NULL,
  type TEXT NOT NULL,
  level TEXT NOT NULL,
  message TEXT NOT NULL,
  ts INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_log_events_server_ts ON log_events(server_id, ts);
CREATE INDEX idx_log_events_farm_ts ON log_events(farm_id, ts);
