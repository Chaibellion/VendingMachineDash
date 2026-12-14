-- Servers registered in the system
-- (Currently always exactly one row — the CloudClusters BotDaddy server —
--  but kept as a table rather than hardcoded in case of future expansion.)
CREATE TABLE servers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Players (farm owners)
CREATE TABLE players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  token TEXT UNIQUE NOT NULL,
  is_operator INTEGER DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Farms (one row per BotDaddy account)
CREATE TABLE farms (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES servers(id),
  name TEXT NOT NULL,
  instance_id INTEGER,
  instance_label TEXT,
  active INTEGER DEFAULT 1,
  player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
  ch_level INTEGER CHECK(ch_level BETWEEN 1 AND 25),
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_farms_player_id ON farms(player_id);
CREATE INDEX idx_farms_server_id ON farms(server_id);

-- Configured actions per farm (from accounts.json "actions" array)
-- The "credentials" action is never stored here — stripped before ingest.
CREATE TABLE farm_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL REFERENCES farms(id),
  action_key TEXT NOT NULL,
  source_action_id TEXT,
  enabled INTEGER NOT NULL,
  config_json TEXT,
  schedule_json TEXT,
  last_completed_at INTEGER,
  server_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(farm_id, action_key)
);
CREATE INDEX idx_farm_actions_farm_id ON farm_actions(farm_id);

-- Resource snapshots
CREATE TABLE resource_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL REFERENCES farms(id),
  server_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  food INTEGER,
  wood INTEGER,
  stone INTEGER,
  gold INTEGER
);
CREATE INDEX idx_resource_snapshots_farm_ts ON resource_snapshots(farm_id, ts);

-- Farm cycle run records (one row per completed farm cycle)
CREATE TABLE farm_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL REFERENCES farms(id),
  server_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  duration_seconds INTEGER,
  status TEXT NOT NULL DEFAULT 'success',
  abort_reason TEXT
);
CREATE INDEX idx_farm_runs_farm_started ON farm_runs(farm_id, started_at);
CREATE INDEX idx_farm_runs_farm_ended ON farm_runs(farm_id, ended_at);

-- Recovery events (a forced game relaunch, not a full instance restart)
CREATE TABLE recovery_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL REFERENCES farms(id),
  server_id TEXT NOT NULL,
  run_id INTEGER REFERENCES farm_runs(id),
  occurred_at INTEGER NOT NULL,
  reason TEXT
);
CREATE INDEX idx_recovery_events_farm_occurred ON recovery_events(farm_id, occurred_at);

-- Action timing records (per-action within a farm cycle)
CREATE TABLE action_timings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL REFERENCES farms(id),
  server_id TEXT NOT NULL,
  run_id INTEGER REFERENCES farm_runs(id),
  action_key TEXT NOT NULL,
  ts INTEGER NOT NULL,
  duration_seconds INTEGER NOT NULL
);
CREATE INDEX idx_action_timings_farm_ts ON action_timings(farm_id, ts);
CREATE INDEX idx_action_timings_farm_action ON action_timings(farm_id, action_key);

-- Alert records
CREATE TABLE alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT REFERENCES farms(id),
  server_id TEXT,
  type TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  acknowledged_at INTEGER
);
CREATE INDEX idx_alerts_farm_id ON alerts(farm_id);
CREATE INDEX idx_alerts_acknowledged ON alerts(acknowledged_at);

-- Player link access log (optional, for debugging)
CREATE TABLE access_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER REFERENCES players(id),
  ts INTEGER NOT NULL,
  action TEXT
);

-- Not in Product Spec Section 5 — added because Sections 6/16 both require raw
-- ingested log lines to be staged before async processing, so a line is never
-- lost even when the parser doesn't recognize it yet.
CREATE TABLE raw_log_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT NOT NULL,
  line TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  processed_at INTEGER,
  processing_error TEXT
);
CREATE INDEX idx_raw_log_lines_unprocessed ON raw_log_lines(processed_at) WHERE processed_at IS NULL;
