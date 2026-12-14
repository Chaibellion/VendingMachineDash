-- Vending Machine's tabs (docs/Tab_Cycle_Plan.md §3.2), for the Home tab cycle card.
--
-- farms.tab is the bot tab the farm's instance farms in (settings.json Instances[].Tab, empty
-- = the main tab), sent by the shipper's /ingest/profile push. farms.tab_since is when the
-- farm joined that tab: set when tab changes, so a moved farm's old visits don't count
-- towards its new tab's cycle.
ALTER TABLE farms ADD COLUMN tab TEXT;
ALTER TABLE farms ADD COLUMN tab_since INTEGER;

-- The bot's tab list from the latest profile push: the main tab first, then the others in
-- the bot's order (sort). A tab gone from settings.json is removed.
CREATE TABLE bot_tabs (
  name TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  workers INTEGER NOT NULL,
  sort INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Each "Scheduler starts with N instance(s) at a time: Main 8 for 155 farm(s), …" log line,
-- one row per tab: a dated record of every worker split.
CREATE TABLE tab_worker_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  tab TEXT NOT NULL,
  workers INTEGER NOT NULL,
  instances INTEGER,
  UNIQUE (ts, tab)
);
CREATE INDEX idx_tab_worker_history_tab_ts ON tab_worker_history(tab, ts);
