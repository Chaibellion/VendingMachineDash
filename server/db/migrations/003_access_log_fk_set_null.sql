-- access_log.player_id had no ON DELETE behavior, unlike farms.player_id — so
-- DELETE /api/players/:id would fail with a foreign key error for any player
-- who had ever been accessed via their link (playerScope logs every hit).
-- SQLite can't ALTER a column's foreign key in place, so this recreates the
-- table with the corrected constraint and copies the (currently negligible)
-- existing rows across.
CREATE TABLE access_log_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  player_id INTEGER REFERENCES players(id) ON DELETE SET NULL,
  ts INTEGER NOT NULL,
  action TEXT
);
INSERT INTO access_log_new (id, player_id, ts, action) SELECT id, player_id, ts, action FROM access_log;
DROP TABLE access_log;
ALTER TABLE access_log_new RENAME TO access_log;
