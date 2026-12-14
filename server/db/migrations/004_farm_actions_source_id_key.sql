-- BotDaddy_Findings.md §3: "gather" appears twice per account — a primary
-- configurable entry and a fixed-id fallback entry (id
-- a656c414-2263-4f9c-b840-82e2f6ebd837, identical across every account). The
-- original UNIQUE(farm_id, action_key) meant the second "gather" row upserted
-- always silently overwrote the first — real data loss, not just a theoretical
-- risk. source_action_id is what actually distinguishes the two, so it joins
-- the unique key. Every other action_key has exactly one source_action_id per
-- farm, so this doesn't loosen anything for the other 24 action keys.
CREATE TABLE farm_actions_new (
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
  UNIQUE(farm_id, action_key, source_action_id)
);
INSERT INTO farm_actions_new
  (id, farm_id, action_key, source_action_id, enabled, config_json, schedule_json, last_completed_at, server_id, updated_at)
  SELECT id, farm_id, action_key, source_action_id, enabled, config_json, schedule_json, last_completed_at, server_id, updated_at
  FROM farm_actions;
DROP TABLE farm_actions;
ALTER TABLE farm_actions_new RENAME TO farm_actions;
CREATE INDEX idx_farm_actions_farm_id ON farm_actions(farm_id);
