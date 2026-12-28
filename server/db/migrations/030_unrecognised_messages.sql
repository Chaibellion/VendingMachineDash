-- Bot messages no rule knows, and lines that couldn't be filed under a farm, one row per message
-- (server/ingest/vending/unrecognised.js): the card on the Players page. Filled from now on; older
-- lines are not looked at again. Bounded: the least recently seen go first.
CREATE TABLE unrecognised_messages (
  id INTEGER PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES servers(id),
  kind TEXT NOT NULL,          -- 'message' or 'farm'
  pattern TEXT NOT NULL,       -- names and numbers taken out
  level TEXT,
  example TEXT NOT NULL,       -- the newest such line, e-mails masked
  count INTEGER NOT NULL DEFAULT 1,
  bot_version TEXT,            -- the bot that wrote the newest one
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  dismissed_at INTEGER,
  UNIQUE (server_id, kind, pattern)
);

-- The newest log upload of each server, to recognise one that is sent again because its answer
-- got lost (server/ingest/resentLines.js).
CREATE TABLE ingest_last_upload (
  server_id TEXT PRIMARY KEY REFERENCES servers(id),
  file TEXT NOT NULL,
  from_offset INTEGER NOT NULL,
  line_count INTEGER NOT NULL,
  fingerprint TEXT NOT NULL,
  received_at INTEGER NOT NULL
);
