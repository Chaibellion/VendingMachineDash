-- Each character's own routine on a two-character farm ("<Farm>/<c>: routine starts" …
-- "routine done in N min"). A visit (farm_runs) covers both characters plus start-up and
-- the character switch; this table holds the part that belongs to each character, so the
-- Home page shows each character's real time instead of half the visit.
CREATE TABLE character_routines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  run_id INTEGER,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL,
  duration_seconds INTEGER NOT NULL,
  actions_total INTEGER,
  actions_failed INTEGER
);
CREATE INDEX idx_character_routines_character_ended ON character_routines(character_id, ended_at);
CREATE INDEX idx_character_routines_farm ON character_routines(farm_id);
