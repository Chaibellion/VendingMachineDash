-- Characters by their in-game ID, any number per farm (server/characterStore.js).
-- Every farm has character rows now, one-character farms included.

ALTER TABLE characters ADD COLUMN game_id TEXT;
ALTER TABLE characters ADD COLUMN name_at INTEGER; -- when the bot read the name
ALTER TABLE characters ADD COLUMN first_seen_at INTEGER;
ALTER TABLE characters ADD COLUMN last_seen_at INTEGER;
-- Set when a character is found on a known farm: "New" for 48 hours, NULL once dismissed.
ALTER TABLE characters ADD COLUMN new_since INTEGER;
ALTER TABLE characters ADD COLUMN retired_at INTEGER;
CREATE UNIQUE INDEX idx_characters_game_id ON characters(farm_id, game_id) WHERE game_id IS NOT NULL;

-- How many starred characters the game itself counts ("… (the game counts 2)"), as a cross-check.
ALTER TABLE farms ADD COLUMN starred_count INTEGER;
-- farms.character_count (the bot's SecondCharacter setting) is no longer used.

-- "<Farm>/<slot>" in the bot's lines and database -> the character there, with the in-game ID last
-- read in that slot. `position` in characters is only the order they are shown in.
CREATE TABLE character_slots (
  farm_id TEXT NOT NULL REFERENCES farms(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  read_id TEXT,
  read_at INTEGER,
  PRIMARY KEY (farm_id, slot)
);
CREATE INDEX idx_character_slots_character ON character_slots(character_id);

-- Farms kept at farm level until now: their data goes to one character row (position 1).
CREATE TEMP TABLE solo_farms AS
  SELECT f.id FROM farms f WHERE NOT EXISTS (SELECT 1 FROM active_characters c WHERE c.farm_id = f.id);
INSERT INTO characters (farm_id, position, updated_at)
  SELECT s.id, 1, f.updated_at FROM solo_farms s JOIN farms f ON f.id = s.id
  WHERE NOT EXISTS (SELECT 1 FROM characters c WHERE c.farm_id = s.id AND c.position = 1);
UPDATE characters SET active = 1 WHERE position = 1 AND farm_id IN (SELECT id FROM solo_farms);
CREATE TEMP TABLE solo AS
  SELECT c.farm_id, c.id AS character_id FROM characters c JOIN solo_farms s ON s.id = c.farm_id
  WHERE c.position = 1;
CREATE UNIQUE INDEX temp.solo_farm ON solo(farm_id);

UPDATE action_timings SET character_id = (SELECT character_id FROM solo WHERE solo.farm_id = action_timings.farm_id)
  WHERE character_id IS NULL AND farm_id IN (SELECT farm_id FROM solo);
UPDATE resource_snapshots SET character_id = (SELECT character_id FROM solo WHERE solo.farm_id = resource_snapshots.farm_id)
  WHERE character_id IS NULL AND farm_id IN (SELECT farm_id FROM solo);
-- Progress rows name their slot; another slot's are matched again on the next push.
UPDATE progress_build SET character_id = (SELECT character_id FROM solo WHERE solo.farm_id = progress_build.farm_id)
  WHERE character_id IS NULL AND bot_key LIKE '%/0' AND farm_id IN (SELECT farm_id FROM solo);
UPDATE progress_research SET character_id = (SELECT character_id FROM solo WHERE solo.farm_id = progress_research.farm_id)
  WHERE character_id IS NULL AND bot_key LIKE '%/0' AND farm_id IN (SELECT farm_id FROM solo);
UPDATE progress_training SET character_id = (SELECT character_id FROM solo WHERE solo.farm_id = progress_training.farm_id)
  WHERE character_id IS NULL AND bot_key LIKE '%/0' AND farm_id IN (SELECT farm_id FROM solo);
UPDATE progress_history SET character_id = (SELECT character_id FROM solo WHERE solo.farm_id = progress_history.farm_id)
  WHERE character_id IS NULL AND bot_key LIKE '%/0' AND farm_id IN (SELECT farm_id FROM solo);

-- What the bot read about the city. The hand-entered CH stays on the farm.
UPDATE characters SET (city_level, city_level_at) = (SELECT city_level, city_level_at FROM farms f WHERE f.id = characters.farm_id)
  WHERE id IN (SELECT character_id FROM solo)
    AND COALESCE(city_level_at, 0) <= COALESCE((SELECT city_level_at FROM farms f WHERE f.id = characters.farm_id), 0);
UPDATE characters SET (tribe, tribe_at) = (SELECT tribe, tribe_at FROM farms f WHERE f.id = characters.farm_id)
  WHERE id IN (SELECT character_id FROM solo)
    AND COALESCE(tribe_at, 0) <= COALESCE((SELECT tribe_at FROM farms f WHERE f.id = characters.farm_id), 0);
UPDATE characters SET tribe_manual = COALESCE(tribe_manual, (SELECT tribe_manual FROM farms f WHERE f.id = characters.farm_id))
  WHERE id IN (SELECT character_id FROM solo);
UPDATE farms SET city_level = NULL, city_level_at = NULL, tribe = NULL, tribe_at = NULL, tribe_manual = NULL;

UPDATE characters SET
  first_seen_at = COALESCE((SELECT MIN(ts) FROM action_timings t WHERE t.character_id = characters.id), updated_at),
  last_seen_at = COALESCE((SELECT MAX(ts) FROM action_timings t WHERE t.character_id = characters.id), updated_at);

-- Until now a slot was simply position - 1.
INSERT INTO character_slots (farm_id, slot, character_id) SELECT farm_id, position - 1, id FROM characters;

DROP TABLE solo;
DROP TABLE solo_farms;
