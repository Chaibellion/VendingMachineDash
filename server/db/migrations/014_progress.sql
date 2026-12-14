-- Build, Research and Training progress from Vending Machine's own database (docs/Progress_Plan.md).
-- The shipper sends the bot's BuildStatuses, ResearchStatuses and TrainingOrders rows to
-- POST /ingest/progress (server/ingest/progress.js). Rows are kept under the bot's own key,
-- "<Farm>/<c>", and matched to a dashboard farm and character on the way in. After a farm
-- rename the bot leaves a row under the old name; both rows stay, and the newest checked_at
-- wins when they point at the same character. A row that matches no farm keeps farm_id NULL
-- and is matched again on every later push.
-- All times are epoch ms (UTC).

-- One row per character: the latest build state.
CREATE TABLE progress_build (
  bot_key TEXT PRIMARY KEY,               -- "<Farm>/<c>"
  farm_id TEXT,
  character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
  checked_at INTEGER NOT NULL,
  city_level INTEGER,
  requirements_met_for INTEGER,
  result TEXT,
  q1_building TEXT,
  q1_finish_at INTEGER,
  q2_building TEXT,
  q2_finish_at INTEGER,
  builders_json TEXT,                     -- the bot's builder cards, as sent
  builder_status TEXT,                    -- "Building,Locked": the cards' statuses in order
  status_since INTEGER,                   -- when builder_status last changed
  speedups_out_since INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_progress_build_farm ON progress_build(farm_id, character_id);

-- One row per character: the latest research state.
CREATE TABLE progress_research (
  bot_key TEXT PRIMARY KEY,
  farm_id TEXT,
  character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
  checked_at INTEGER NOT NULL,
  state INTEGER NOT NULL,                 -- 1 running, 2 needs something first, 3 short, 4 all goals reached, 5 screen problem
  state_since INTEGER,                    -- when state last changed (for "blocked for 6 days")
  result TEXT,
  finish_at INTEGER,
  next_check_at INTEGER,
  goal_key TEXT,
  node_key TEXT,
  levels_json TEXT,
  speedups_out_since INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_progress_research_farm ON progress_research(farm_id, character_id);

-- One row per character and troop: the latest training state.
CREATE TABLE progress_training (
  bot_key TEXT NOT NULL,
  troop TEXT NOT NULL,                    -- infantry / pikemen / archer / porter
  farm_id TEXT,
  character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
  checked_at INTEGER,                     -- NULL while "ordered, not visited yet"
  tier INTEGER,
  target INTEGER,
  trained INTEGER NOT NULL DEFAULT 0,
  state INTEGER NOT NULL,                 -- 0 ordered, 1 training, 2 short, 5 barracks problem
  state_since INTEGER,
  result TEXT,
  batch_size INTEGER,                     -- from "Started 250 (Tier I): 49 min per batch"
  batch_minutes INTEGER,
  finish_at INTEGER,
  next_check_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (bot_key, troop)
);
CREATE INDEX idx_progress_training_farm ON progress_training(farm_id, character_id);

-- Append-only: one row each time a number changes (and the first reading), for rates and ETAs.
-- Pruned after 90 days.
CREATE TABLE progress_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bot_key TEXT NOT NULL,
  farm_id TEXT,
  character_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,                     -- ch_level / research_level / trained
  subject TEXT,                           -- research key (ia.food1) or troop; NULL for ch_level
  value INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX idx_progress_history_key ON progress_history(bot_key, kind, subject, at);
CREATE INDEX idx_progress_history_farm ON progress_history(farm_id, character_id, kind, at);
CREATE INDEX idx_progress_history_at ON progress_history(at);

-- The goals of each profile, from the bot's settings (names and goals only).
CREATE TABLE progress_profiles (
  kind TEXT NOT NULL,                     -- build / research / training
  name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  goals_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (kind, name)
);

-- Research names and max levels, learned as the bot goes (owner, 7 Dec 2026).
CREATE TABLE research_names (
  key TEXT PRIMARY KEY,                   -- ia.food1
  name TEXT,                              -- Food Gathering I
  max_level INTEGER,                      -- NULL until seen
  max_seen_on INTEGER NOT NULL DEFAULT 0, -- characters that confirmed max_level
  updated_at INTEGER NOT NULL
);

-- Which profiles each account uses, from the shipper's /ingest/profile push.
ALTER TABLE farms ADD COLUMN routine_profile TEXT;
ALTER TABLE farms ADD COLUMN build_profile TEXT;
ALTER TABLE farms ADD COLUMN research_profile TEXT;
