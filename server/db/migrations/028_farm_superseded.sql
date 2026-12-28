-- A farm record replaced by a newer record for the same bot instance.
-- A farm is inst-<n> until the bot knows its IGG ID, then igg-<id>; the old record then stays
-- active and can hold its tab's round open. ingest hides it and sets superseded_by to the new id.
-- keep_visible = 1 means an operator chose to show it again, so ingest never hides it again.
ALTER TABLE farms ADD COLUMN superseded_by TEXT;
ALTER TABLE farms ADD COLUMN keep_visible INTEGER NOT NULL DEFAULT 0;
