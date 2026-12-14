-- Lets the dashboard show a filtered warnings/errors feed straight from
-- BotDaddy's own log, without re-parsing every raw line on every request.
-- Populated by logProcessor.js as it processes each line; NULL for lines
-- ingested before this migration (they won't retroactively appear).
ALTER TABLE raw_log_lines ADD COLUMN level TEXT;
CREATE INDEX idx_raw_log_lines_level ON raw_log_lines(level) WHERE level IN ('WARNING', 'ERROR');
