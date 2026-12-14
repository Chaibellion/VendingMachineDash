-- Two-character farms follow the bot's own setting (docs/Characters.md).
-- farms.character_count: 1 or 2, from the bot's SecondCharacter (sent by the shipper); NULL until
-- the shipper sends it, when the "First+Second" farm name decides as before.
ALTER TABLE farms ADD COLUMN character_count INTEGER;

-- A farm that drops back to one character keeps its character rows (and their history) but
-- switches them off.
ALTER TABLE characters ADD COLUMN active INTEGER NOT NULL DEFAULT 1;

-- Every reader uses this view, so the same rule reaches every screen.
CREATE VIEW active_characters AS SELECT * FROM characters WHERE active = 1;
