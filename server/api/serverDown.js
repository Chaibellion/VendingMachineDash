'use strict';

// The "no data" alert: nothing has come in from the shipper for 30 minutes. It runs on its own
// clock, because every other check runs when data comes in, which is exactly what has stopped.

const SERVER_DOWN_MS = 30 * 60 * 1000;
const CHECK_MS = 60 * 1000;

// One alert per outage: last_ingest_at stands still while nothing comes in, so an alert made after
// it covers this outage, read or not. `since` is when the dashboard began watching.
function buildServerDownCheck(db) {
  const servers = db.prepare('SELECT id, last_ingest_at FROM servers WHERE last_ingest_at IS NOT NULL');
  const newest = db.prepare(
    `SELECT MAX(created_at) AS at FROM alerts WHERE server_id = ? AND farm_id IS NULL AND type = 'server_down'`,
  );
  const insert = db.prepare(
    `INSERT INTO alerts (farm_id, server_id, type, message, level, source, created_at)
     VALUES (NULL, ?, 'server_down', 'No data received from the bot PC in over 30 minutes', 'error', 'dashboard', ?)`,
  );
  return (now, since) => {
    for (const { id, last_ingest_at } of servers.all()) {
      if (now - Math.max(last_ingest_at, since) <= SERVER_DOWN_MS) continue;
      const { at } = newest.get(id);
      if (at === null || at < last_ingest_at) insert.run(id, now);
    }
  };
}

// Checks every minute until the returned function is called. The 30 minutes start again when the
// dashboard starts, and when the PC wakes up from sleep (a check that comes far too late).
function watchServerDown(db, { clock = Date.now, every = CHECK_MS } = {}) {
  const check = buildServerDownCheck(db);
  let since = clock();
  let last = since;
  const tick = () => {
    const now = clock();
    if (now - last > 5 * CHECK_MS) since = now;
    last = now;
    try {
      check(now, since);
    } catch (err) {
      console.error(`${new Date(now).toISOString()} no-data check failed:`, err);
    }
  };
  const timer = setInterval(tick, every);
  timer.unref(); // never keeps the program running by itself
  const stop = () => clearInterval(timer);
  stop.tick = tick;
  return stop;
}

module.exports = { buildServerDownCheck, watchServerDown, SERVER_DOWN_MS };
