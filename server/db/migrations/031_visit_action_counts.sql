-- How many actions each visit ran and how many of them failed, all its characters together: Uptime %
-- and Success 12h / 24h judge a visit by them (server/api/visitOutcome.js).
-- The log reader counts them from now on (server/ingest/vending); this fills them for the visits
-- already stored: an action that ran has one row in action_timings, and a failed one also has an
-- "action_failed" event of the same farm at the same moment. Skipped actions are in neither.
-- NULL = not counted: a visit filed by an older version of the dashboard, after going back to one.
ALTER TABLE farm_runs ADD COLUMN actions_ran INTEGER;
ALTER TABLE farm_runs ADD COLUMN actions_failed INTEGER;

CREATE TEMP TABLE visit_counts AS
SELECT t.run_id, COUNT(*) AS ran, COUNT(e.ts) AS failed
FROM action_timings t
LEFT JOIN (SELECT DISTINCT farm_id, ts FROM log_events WHERE type = 'action_failed') e
  ON e.farm_id = t.farm_id AND e.ts = t.ts
WHERE t.run_id IS NOT NULL
GROUP BY t.run_id;
CREATE UNIQUE INDEX temp.visit_counts_run ON visit_counts(run_id);

UPDATE farm_runs SET
  actions_ran = COALESCE((SELECT v.ran FROM visit_counts v WHERE v.run_id = farm_runs.id), 0),
  actions_failed = COALESCE((SELECT v.failed FROM visit_counts v WHERE v.run_id = farm_runs.id), 0);

DROP TABLE visit_counts;
