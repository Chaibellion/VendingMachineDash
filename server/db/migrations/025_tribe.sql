-- Each farm's tribe, from the bot's Resource Count line
-- ("… city level 23, tribe [SAGE], Tribe Hall 23."), kept as the bot writes it, brackets
-- included. Two-character farms keep one per character. tribe_at is the time of the reading,
-- newest wins: tribe NULL with a tribe_at means the bot read "no tribe"; both NULL, never read.
ALTER TABLE farms ADD COLUMN tribe TEXT;
ALTER TABLE farms ADD COLUMN tribe_at INTEGER;
ALTER TABLE characters ADD COLUMN tribe TEXT;
ALTER TABLE characters ADD COLUMN tribe_at INTEGER;

-- A tag corrected by hand on Home or Resources (the bot misreads some, e.g. [D0FT] for [DoFT]).
-- Shown instead of the bot's reading, whatever it reads later, until it is cleared.
ALTER TABLE farms ADD COLUMN tribe_manual TEXT;
ALTER TABLE characters ADD COLUMN tribe_manual TEXT;

-- The log reader fills these from now on (server/ingest/vending). The rest fills them from the
-- lines already in raw_log_lines. Each successful count also left an action_timings row with the
-- line's exact time, and that row says which farm and character the reader filed it under, so
-- farms renamed since are matched too. A time shared by two counts is ambiguous and left out.

-- Lines read "YYYY-MM-DD HH:MM:SS.mmm +00:00 [LVL] <Farm>/<c>: resources "Success" …".
CREATE TEMP TABLE tribe_lines AS
SELECT
  CAST(strftime('%s', substr(line, 1, 19)) AS INTEGER) * 1000 + CAST(substr(line, 21, 3) AS INTEGER) AS at,
  substr(line, instr(line, ': resources "Success"')) AS detail
FROM raw_log_lines
WHERE line LIKE '____-__-__ __:__:__.___ +00:00 [___] %: resources "Success" %';
-- A count that says nothing about the tribe isn't a reading of it.
DELETE FROM tribe_lines
WHERE detail NOT LIKE '%, tribe [%]%' AND detail NOT LIKE '%; tribe [%]%'
  AND detail NOT LIKE '%, no tribe%' AND detail NOT LIKE '%; no tribe%';
CREATE INDEX temp.tribe_lines_at ON tribe_lines(at);

CREATE TEMP TABLE tribe_readings AS
SELECT
  t.farm_id,
  t.character_id,
  l.at,
  CASE
    WHEN instr(l.detail, ' tribe [') = 0 THEN NULL
    ELSE substr(
      l.detail,
      instr(l.detail, ' tribe [') + 7,
      instr(substr(l.detail, instr(l.detail, ' tribe [') + 7), ']')
    )
  END AS tribe
FROM action_timings t
JOIN tribe_lines l ON l.at = t.ts
WHERE t.action_key = 'resources'
GROUP BY l.at
HAVING COUNT(*) = 1;
CREATE INDEX temp.tribe_readings_owner ON tribe_readings(farm_id, character_id, at);

UPDATE farms
SET (tribe, tribe_at) = (
  SELECT r.tribe, r.at FROM tribe_readings r
  WHERE r.farm_id = farms.id AND r.character_id IS NULL
  ORDER BY r.at DESC LIMIT 1
)
WHERE id IN (SELECT farm_id FROM tribe_readings WHERE character_id IS NULL);

UPDATE characters
SET (tribe, tribe_at) = (
  SELECT r.tribe, r.at FROM tribe_readings r
  WHERE r.farm_id = characters.farm_id AND r.character_id = characters.id
  ORDER BY r.at DESC LIMIT 1
)
WHERE id IN (SELECT character_id FROM tribe_readings WHERE character_id IS NOT NULL);

DROP TABLE tribe_readings;
DROP TABLE tribe_lines;
