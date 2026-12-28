-- How each action last went, per character (server/actionResults.js): the Problems card on Action
-- Config. Filled by the log reader from now on; scripts/fillActionResults.js reads older lines once.
CREATE TABLE action_results (
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  action_key TEXT NOT NULL,
  last_result TEXT NOT NULL, -- 'Success', 'Skipped' or 'Failed', the bot's own word
  last_reason TEXT,
  last_at INTEGER NOT NULL,
  last_success_at INTEGER,
  failures INTEGER NOT NULL DEFAULT 0, -- "Failed" results since the last success; skips don't count
  first_failure_at INTEGER, -- the first of those
  failure_reason TEXT, -- the reason of the newest of those
  PRIMARY KEY (character_id, action_key)
) WITHOUT ROWID;

-- Results of an open visit on a farm with several characters, kept until the visit ends and it is
-- known whose they are. Apart from visit_readings: an older version of the dashboard would take an
-- unknown kind there for a tribe.
CREATE TABLE action_results_held (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL REFERENCES farm_runs(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  action_key TEXT NOT NULL,
  result TEXT NOT NULL,
  reason TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX idx_action_results_held_run ON action_results_held(run_id);
