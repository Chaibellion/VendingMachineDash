-- Vending Machine 1.1 (Dec 2026) writes more about each farm, its emulator and the PC.

-- From each turn's line: "<Farm>: game device ID <id>, IGG ID <n>, game 1.5.180 on instance <n>;
-- last logout by the game: none". last_logout_reason NULL with a device_info_at means "none".
-- device_id is NULL after the instance got a new one, until its next turn says which.
ALTER TABLE farms ADD COLUMN device_id TEXT;
ALTER TABLE farms ADD COLUMN game_version TEXT;
ALTER TABLE farms ADD COLUMN last_logout_reason TEXT;
ALTER TABLE farms ADD COLUMN device_info_at INTEGER;

-- Instances known to share a device ID with another one, and the alert that says so. A row goes
-- when no other instance has the same ID any more; until then the bot's repeats raise no new alert.
CREATE TABLE device_id_shares (
  server_id TEXT NOT NULL,
  instance INTEGER NOT NULL,
  other_instance INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  alert_id INTEGER REFERENCES alerts(id) ON DELETE SET NULL,
  since INTEGER NOT NULL,
  PRIMARY KEY (server_id, instance)
);
CREATE INDEX idx_device_id_shares_alert ON device_id_shares(alert_id);

-- The newest "This PC: …" line, as written (read by server/api/pcSummary.js).
CREATE TABLE pc_status (
  server_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  summary TEXT NOT NULL
);

-- Disk space won back, one row per "Instance N: reclaim: … freed" line.
CREATE TABLE reclaim_events (
  server_id TEXT NOT NULL,
  instance INTEGER NOT NULL,
  ts INTEGER NOT NULL,
  freed_mb INTEGER NOT NULL,
  PRIMARY KEY (server_id, ts, instance)
);

-- The bot only writes the PC line when it starts, so take the newest one already received.
-- Lines read "YYYY-MM-DD HH:MM:SS.mmm +00:00 [INF] This PC: …".
INSERT INTO pc_status (server_id, at, summary)
SELECT
  server_id,
  CAST(strftime('%s', substr(line, 1, 19)) AS INTEGER) * 1000 + CAST(substr(line, 21, 3) AS INTEGER),
  trim(substr(line, 47))
FROM raw_log_lines
WHERE id IN (
  SELECT MAX(id) FROM raw_log_lines
  WHERE line LIKE '____-__-__ __:__:__.___ +00:00 [INF] This PC: %'
  GROUP BY server_id
);
