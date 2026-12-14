-- Operator-controlled "hide from dashboard" flag. A farm that the operator does
-- not want cluttering the dashboard (e.g. a throwaway profile instance) is kept
-- in the DB — so ingest keeps working and history is preserved — but excluded
-- from every read endpoint. Default 0 keeps every existing farm visible.
-- Deliberately NOT touched by the /ingest/profile upsert, so the flag survives
-- the shipper's every-5-minute profile push instead of being reset.
ALTER TABLE farms ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
