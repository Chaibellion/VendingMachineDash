-- Who played which part of a visit (server/visitCharacters.js).

ALTER TABLE character_routines ADD COLUMN slot INTEGER; -- "<Farm>/<slot>"; NULL before this migration
-- NULL = not settled yet, 0 = known, 1 = the character was worked out by elimination,
-- 2 = no telling which one it was (character_id is then only what the slot said).
ALTER TABLE character_routines ADD COLUMN unsure INTEGER;
CREATE INDEX idx_character_routines_run ON character_routines(run_id);
CREATE INDEX idx_character_routines_farm_ended ON character_routines(farm_id, ended_at);

-- Past visits are fine, except those with two parts under one character: the dashboard settles
-- those when it starts.
UPDATE character_routines SET unsure = 0
  WHERE run_id IS NULL OR run_id NOT IN (
    SELECT run_id FROM character_routines WHERE run_id IS NOT NULL
    GROUP BY run_id HAVING COUNT(*) > COUNT(DISTINCT character_id));

-- What an open visit read for a farm with several characters, kept until the visit ends and it is
-- known whose it is. kind: 'start' (a routine began), 'city_level', 'tribe'.
CREATE TABLE visit_readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  farm_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  kind TEXT NOT NULL,
  value TEXT,
  ts INTEGER NOT NULL
);
CREATE INDEX idx_visit_readings_run ON visit_readings(run_id);

-- Parts of a visit without a routine (cut short, or tried again after a restart) that weren't the
-- slot's character for certain: who played then. NULL = in doubt.
CREATE TABLE visit_windows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL,
  character_id INTEGER REFERENCES characters(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  ended_at INTEGER NOT NULL
);
CREATE INDEX idx_visit_windows_farm_ended ON visit_windows(farm_id, ended_at);

-- Build, Research and Training rows checked during a visit that isn't settled yet, as the shipper
-- sent them. kind: 'build', 'research', 'training'.
CREATE TABLE progress_held (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  farm_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  row_json TEXT NOT NULL
);
