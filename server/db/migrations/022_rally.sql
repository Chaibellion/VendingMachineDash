-- Auto Rally (docs/Auto_Rally_Plan.md): what the bot's rally routine did, line by line, and the
-- bot's own rally.json state.
--
-- rally_events: one row per rally log line worth keeping (server/ingest/vending/rally.js).
--   kind           joined_reset  "Auto Rally on …: reset 12/15 joined to 0"   joined = 12, cap = 15
--                  check         "Auto Rally is running, 12/15 rallies joined" joined = 12, cap = 15
--                  own_started   "Rally started on …: level 16 Niflung Leader … (preset 1, departs at 100 %)"
--                  own_running   "own rally still running"
--                  no_target     "no target of level 11–16 or 21–25"
--                  own_failed    "own rally didn't start (…)"
--                  visit_result  rally "Success|Skipped" — …; own = rallies of its own that visit
--                  problem       one of the problem lines; `code` says which (rally.js PROBLEMS)
--   raw_id         the raw_log_lines row it came from, so a line is never counted twice (the
--                  one-off backfill of older lines, scripts/backfillRally.js, can run again safely)
-- Rallies joined = the sum of joined_reset.joined: every reset clears the game's count, so each
-- joined rally is counted once, at the reset after it.
CREATE TABLE IF NOT EXISTS rally_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  raw_id INTEGER UNIQUE,
  server_id TEXT NOT NULL,
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  kind TEXT NOT NULL,
  joined INTEGER,
  cap INTEGER,
  level INTEGER,
  preset INTEGER,
  own INTEGER,
  code TEXT,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_rally_events_ts ON rally_events(ts);
CREATE INDEX IF NOT EXISTS idx_rally_events_farm_kind_ts ON rally_events(farm_id, kind, ts);

-- rally.json, sent by the shipper every 5 minutes: one row per rally character. The bot rewrites
-- it at every count reset; the infirmary is only found here ("Infirmary 3 %/90 %").
CREATE TABLE IF NOT EXISTS rally_state (
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  character INTEGER NOT NULL DEFAULT 0,
  refreshes INTEGER,
  visited_at INTEGER,
  message TEXT,
  infirmary_pct INTEGER,
  infirmary_limit_pct INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (farm_id, character)
);
