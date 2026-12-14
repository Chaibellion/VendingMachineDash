-- Two-character account split (see docs/TwoChar_Split_Plan.md).
--
-- A merged account (one LDPlayer instance running two in-game characters via
-- account_switch) keeps a SINGLE `farms` row; `characters` records the positions
-- within it. `name` is filled from the operator's position->name mapping once it is
-- supplied, so it stays NULL until then (the split still works without it: rows are
-- attributed by position).
CREATE TABLE characters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL REFERENCES farms(id),
  position INTEGER NOT NULL,
  name TEXT,
  updated_at INTEGER NOT NULL,
  UNIQUE(farm_id, position)
);
CREATE INDEX idx_characters_farm_id ON characters(farm_id);

-- Nullable per-character attribution on the data tables.
-- NULL = pre-split / unattributed / account-level. farm_runs stays account-level
-- on purpose: one cycle spans both characters, so both rows share it.
ALTER TABLE resource_snapshots ADD COLUMN character_id INTEGER REFERENCES characters(id);
ALTER TABLE action_timings ADD COLUMN character_id INTEGER REFERENCES characters(id);
ALTER TABLE farm_runs ADD COLUMN character_id INTEGER REFERENCES characters(id);

CREATE INDEX idx_resource_snapshots_character ON resource_snapshots(character_id);
CREATE INDEX idx_action_timings_character ON action_timings(character_id);
