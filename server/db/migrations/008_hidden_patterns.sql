-- Auto-hide patterns. A farm whose name matches any pattern (glob syntax, same
-- matcher as bulk-assign: * = any run, ? = one char, case-insensitive, whole-name)
-- is hidden automatically — both for farms seen for the first time by the next
-- /ingest/profile push and, retroactively, for farms that already exist when the
-- pattern is added. This is what lets a throwaway instance stop appearing without
-- anyone clicking Hide.
--
-- Removing a pattern deliberately does NOT un-hide the farms it matched: a manual
-- "Restore" on the Admin page must always stick, and ingest never re-hides a farm
-- that already exists (see ingest/routes.js upsertFarm — `hidden` is set on INSERT
-- only, never in the ON CONFLICT update).
CREATE TABLE hidden_patterns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pattern TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
