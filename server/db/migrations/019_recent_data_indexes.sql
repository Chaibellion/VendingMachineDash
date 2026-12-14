-- Indexes for reading recent data for all farms at once (docs/Code_Review.md step 8): Home
-- and Resources ask a few grouped questions about the last weeks instead of thousands of
-- per-farm ones, and these keep those grouped questions fast as history grows.
CREATE INDEX IF NOT EXISTS idx_farm_runs_started_at ON farm_runs(started_at);
-- Visits still in progress (few at a time; a partial index stays tiny).
CREATE INDEX IF NOT EXISTS idx_farm_runs_open ON farm_runs(farm_id, started_at) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_character_routines_ended_at ON character_routines(ended_at);
