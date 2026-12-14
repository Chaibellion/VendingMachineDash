-- One-off: turns the bot skipped before skipped turns were recognised (docs/Tab_Cycle_Plan.md §6)
-- were stored as successful visits. The bot writes "<Farm>: Instance N: turn done" and, on the
-- very next line, "<Farm>: skipped this turn (reason)". From now on the log reader marks such a
-- visit aborted; this does the same for the visits already stored, using the raw log lines kept
-- in raw_log_lines. The visit is the farm's run that ended exactly at the "turn done" line.
CREATE TEMP TABLE skipped_turns AS
SELECT
  f.id AS farm_id,
  CAST(strftime('%s', substr(p.line, 1, 19)) AS INTEGER) * 1000 + CAST(substr(p.line, 21, 3) AS INTEGER) AS ended_at,
  CASE
    WHEN s.line LIKE '%another device%' THEN 'skipped_played_elsewhere'
    WHEN s.line LIKE '%IGG ID was not found%' OR s.line LIKE '%not confirmed%' THEN 'skipped_igg_id_not_found'
    WHEN s.line LIKE '%still stuck%' THEN 'skipped_stuck'
    ELSE 'skipped'
  END AS reason
FROM raw_log_lines s
JOIN raw_log_lines p ON p.id = s.id - 1
JOIN farms f ON substr(s.line, 1, length(f.name) + 2) = f.name || ': '
WHERE s.line LIKE '%: skipped this turn%'
  AND s.line NOT LIKE '20%'
  AND p.line LIKE '%: turn done%';

UPDATE farm_runs
SET status = 'aborted',
    abort_reason = (
      SELECT t.reason FROM skipped_turns t
      WHERE t.farm_id = farm_runs.farm_id AND t.ended_at = farm_runs.ended_at
      LIMIT 1
    )
WHERE status != 'aborted'
  AND EXISTS (
    SELECT 1 FROM skipped_turns t WHERE t.farm_id = farm_runs.farm_id AND t.ended_at = farm_runs.ended_at
  );

DROP TABLE skipped_turns;
