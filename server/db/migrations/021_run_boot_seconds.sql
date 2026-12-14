-- A visit's boot time (owner, 2026-12-13): Home's "Last cycle" and "Avg cycle" show a visit from
-- the emulator's launch to its close, so each visit keeps how long its emulator took to boot:
-- "<Farm>: Launching MuMu instance N" to "<Farm>: farming starts on instance N" (MuMu boot and
-- ADB connect). NULL when the visit's own launch wasn't seen (the instance was already running,
-- as for the second and later accounts on a multi-ID instance). The log reader fills it from
-- now on (server/ingest/vending); this fills it for the visits already stored, from the raw
-- lines kept in raw_log_lines, by the same rule: a "farming starts" takes the latest launch of
-- the same name in the 10 minutes before it, unless an earlier "farming starts" of that name came
-- after that launch, or the launch only restarted an instance mid-visit ("Restarting MuMu
-- instance N" first). Lines are matched by the name the log used at the time (farms get renamed),
-- and a visit by its start time.
ALTER TABLE farm_runs ADD COLUMN boot_seconds INTEGER;

-- Lines read "YYYY-MM-DD HH:MM:SS.mmm +00:00 [LVL] <Farm>: <message>"; the message starts at 38.
CREATE TEMP TABLE boot_lines AS
SELECT
  id AS seq,
  substr(line, 38, instr(substr(line, 38), ': ') - 1) AS name,
  CAST(strftime('%s', substr(line, 1, 19)) AS INTEGER) * 1000 + CAST(substr(line, 21, 3) AS INTEGER) AS at,
  CASE
    WHEN line LIKE '%: Launching MuMu instance %' THEN 'launch'
    WHEN line LIKE '%: Restarting MuMu instance %' THEN 'restart'
    WHEN line LIKE '%: farming starts on instance %' THEN 'start'
    ELSE 'opens'
  END AS kind
FROM raw_log_lines
WHERE line LIKE '____-__-__ __:__:__.___ +00:00 [___] %: Launching MuMu instance %'
   OR line LIKE '____-__-__ __:__:__.___ +00:00 [___] %: Restarting MuMu instance %'
   OR line LIKE '____-__-__ __:__:__.___ +00:00 [___] %: farming starts on instance %'
   OR line LIKE '____-__-__ __:__:__.___ +00:00 [___] %: Instance % opens in % s%';
CREATE INDEX temp.boot_lines_name ON boot_lines(name, seq);

-- A launch whose farm's latest line before it (of these) is a restart only brings the instance
-- back for the visit under way. "Instance N opens in …", a launch or "farming starts" ends a
-- restart, as in the log reader.
CREATE TEMP TABLE boot_restart_launches AS
SELECT l.seq FROM boot_lines l
WHERE l.kind = 'launch'
  AND (
    SELECT p.kind FROM boot_lines p
    WHERE p.name = l.name AND p.seq < l.seq
    ORDER BY p.seq DESC
    LIMIT 1
  ) = 'restart';
DELETE FROM boot_lines WHERE seq IN (SELECT seq FROM boot_restart_launches);
DROP TABLE boot_restart_launches;
DELETE FROM boot_lines WHERE kind IN ('restart', 'opens');

-- Each "farming starts" with its own launch: the latest of the 10 minutes before it, not
-- already used by an earlier "farming starts".
CREATE TEMP TABLE boot_starts AS
SELECT s.at AS at, CAST(ROUND((s.at - l.at) / 1000.0) AS INTEGER) AS boot_seconds
FROM boot_lines s
JOIN boot_lines l ON l.rowid = (
  SELECT x.rowid FROM boot_lines x
  WHERE x.name = s.name AND x.kind = 'launch' AND x.at <= s.at AND x.at >= s.at - 600000
  ORDER BY x.at DESC
  LIMIT 1
)
WHERE s.kind = 'start'
  AND NOT EXISTS (
    SELECT 1 FROM boot_lines p
    WHERE p.name = s.name AND p.kind = 'start' AND p.at > l.at AND p.at < s.at
  );
CREATE INDEX temp.boot_starts_at ON boot_starts(at);

-- A visit starts at its "farming starts" line.
UPDATE farm_runs
SET boot_seconds = (SELECT b.boot_seconds FROM boot_starts b WHERE b.at = farm_runs.started_at LIMIT 1)
WHERE started_at IN (SELECT at FROM boot_starts);

DROP TABLE boot_starts;
DROP TABLE boot_lines;
