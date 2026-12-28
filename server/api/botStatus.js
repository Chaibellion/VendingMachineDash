'use strict';

// Home's System card, the part that comes from the bot's log: its version, since when it runs, when
// data last came in, and what went wrong with emulators in the last 24 hours.

const DAY_MS = 24 * 60 * 60 * 1000;

// "Windows … · 127.9 GB memory, … · MuMu 6.8.15.0 · 1881.1 GB free on D:" -> "6.8.15.0". The bot
// writes this line when it starts, so its memory and disk figures are old; pcLive.js has those.
const mumuVersion = (summary) => String(summary || '').match(/(?:^|· )MuMu ([\d.]+)/)?.[1] ?? null;

function buildBotStatus(db) {
  const latestServer = db.prepare(
    'SELECT id, bot_running, last_ingest_at FROM servers ORDER BY last_ingest_at DESC LIMIT 1',
  );
  const pcLine = db.prepare('SELECT summary FROM pc_status WHERE server_id = ?');
  const lastStart = db.prepare(
    `SELECT ts, message FROM log_events WHERE server_id = ? AND type = 'session_start' ORDER BY ts DESC LIMIT 1`,
  );
  const trouble = db.prepare(
    `SELECT COALESCE(SUM(type = 'instance_restart'), 0) AS restarts, COALESCE(SUM(type = 'recovery'), 0) AS recoveries
     FROM log_events WHERE server_id = ? AND ts >= ?`,
  );
  const freedSince = db.prepare(
    `SELECT COUNT(DISTINCT instance) AS instances, COALESCE(SUM(freed_mb), 0) AS mb
     FROM reclaim_events WHERE server_id = ? AND ts >= ?`,
  );
  return function botStatus(now) {
    const server = latestServer.get();
    if (!server) return { bot: null, last_ingest_at: null };
    const start = lastStart.get(server.id);
    const { restarts, recoveries } = trouble.get(server.id, now - DAY_MS);
    const freed = freedSince.get(server.id, now - DAY_MS);
    return {
      bot: start
        ? {
            version: start.message.match(/ (\d[\w.-]*) started$/)?.[1] ?? null,
            running: !!server.bot_running,
            started_at: start.ts,
          }
        : null,
      last_ingest_at: server.last_ingest_at,
      mumu_version: mumuVersion(pcLine.get(server.id)?.summary),
      restarts_24h: restarts,
      recoveries_24h: recoveries,
      freed_mb_24h: freed.mb,
      reclaimed_instances_24h: freed.instances,
    };
  };
}

module.exports = { mumuVersion, buildBotStatus };
