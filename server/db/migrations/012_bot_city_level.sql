-- The city (Chief's Hall) level as Vending Machine reads it on each resource count
-- ("… city level 23, tribe [SAGE], Tribe Hall 23."). Stored apart from the hand-entered
-- ch_level (whose CHECKs only allow the tax table's range) because real readings run from
-- about 10 to 30. The tax and Home pages use COALESCE(city_level, ch_level): the bot's
-- reading when there is one, else the manual entry. Characters get their own reading
-- (two-character farms have two cities).
ALTER TABLE farms ADD COLUMN city_level INTEGER;
ALTER TABLE farms ADD COLUMN city_level_at INTEGER;
ALTER TABLE characters ADD COLUMN city_level INTEGER;
ALTER TABLE characters ADD COLUMN city_level_at INTEGER;
