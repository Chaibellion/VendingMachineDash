-- The group each farm is in on the bot itself (settings.json Instances[].Group, e.g.
-- "Chief Hall 17"), sent by the shipper's /ingest/profile push. NULL = no group. Not the same as
-- the dashboard's player (farms.player_id), which is assigned on the Players page.
ALTER TABLE farms ADD COLUMN bot_group TEXT;
