-- Which pages each player link shows (server/playerPages.js), as a JSON list of page ids.
-- NULL: the player follows the default.
ALTER TABLE players ADD COLUMN pages TEXT;

-- The default, once an admin has changed it. No row: DEFAULT_PAGES in server/playerPages.js.
CREATE TABLE player_pages_default (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pages TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
