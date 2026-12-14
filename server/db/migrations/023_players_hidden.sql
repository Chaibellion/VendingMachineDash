-- Hide a whole player (owner, 14 Dec 2026): one click hides the player and every farm assigned
-- to them, e.g. a friend's farms that the bot runs one week and switches off the next.
--
-- players.hidden is the player's own flag. The farms' own `hidden` flags are never touched, so
-- restoring the player brings back exactly the farms that were showing before, and a farm hidden
-- on its own stays hidden. A farm later assigned to a hidden player is hidden at once.
ALTER TABLE players ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;

-- The farms the dashboard shows: not hidden itself and not owned by a hidden player. Every
-- reader uses this view, so the same rule reaches every page, count and alert.
CREATE VIEW visible_farms AS
  SELECT f.* FROM farms f
  WHERE f.hidden = 0
    AND NOT EXISTS (SELECT 1 FROM players p WHERE p.id = f.player_id AND p.hidden = 1);
