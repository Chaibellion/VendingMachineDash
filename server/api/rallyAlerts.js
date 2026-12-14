'use strict';

// Auto Rally alerts (docs/Auto_Rally_Plan.md §5), checked with the other dashboard alerts after
// every ingest. Each one alerts once per episode, so reading it doesn't bring it back on the next
// 5-minute tick. Thresholds can be tuned in .env without a code change.
//
//   rally_quiet      no own rally started and nothing joined for RALLY_QUIET_MINUTES (90) while
//                    the bot runs                                                       error
//   rally_rendering  "MuMu isn't drawing the game's pictures": no target can be found until
//                    MuMu's graphics are fixed and the instance restarted                error
//   rally_war        Tribe → War (or Auto Rally) didn't open on the last 3 tries in a row error
//   rally_presets    every ticked preset was out on the last 3 own-rally tries in a row warning
//   rally_infirmary  rally.json's infirmary at or above RALLY_INFIRMARY_PCT (80) %; at most
//                    once every 6 hours while it stays high                            warning
// Only recent lines count (RECENT_MS), so lines filed late (the backfill) never raise an alert.

const QUIET_MINUTES = Number(process.env.RALLY_QUIET_MINUTES) || 90;
const INFIRMARY_PCT = Number(process.env.RALLY_INFIRMARY_PCT) || 80;
const IN_A_ROW = 3;
const HOUR = 60 * 60 * 1000;
const RECENT_MS = 2 * HOUR;
const INFIRMARY_REPEAT_MS = 6 * HOUR;
const WATCHED_MS = 7 * 24 * HOUR; // a farm with no rally line for a week isn't a rally farm any more

function buildRallyAlerts(db) {
  const s = {
    rallyFarms: db.prepare(`
      SELECT f.id, f.name FROM visible_farms f
      WHERE f.active = 1
        AND EXISTS (SELECT 1 FROM rally_events e WHERE e.farm_id = f.id AND e.ts >= ?)`),
    newestAlert: db.prepare(
      `SELECT created_at FROM alerts WHERE farm_id = ? AND type = ? ORDER BY created_at DESC LIMIT 1`,
    ),
    insertAlert: db.prepare(
      `INSERT INTO alerts (farm_id, server_id, type, message, level, source, created_at) VALUES (?, ?, ?, ?, ?, 'dashboard', ?)`,
    ),
    lastActivity: db.prepare(`
      SELECT MAX(ts) AS ts FROM rally_events
      WHERE farm_id = ? AND (kind = 'own_started' OR (kind = 'joined_reset' AND joined > 0))`),
    firstLine: db.prepare(`SELECT MIN(ts) AS ts FROM rally_events WHERE farm_id = ?`),
    lastProblem: db.prepare(`
      SELECT ts, detail FROM rally_events WHERE farm_id = ? AND kind = 'problem' AND code = ?
      ORDER BY ts DESC LIMIT 1`),
    // The newest tries of one step: which of the given kinds/codes each was, newest first.
    lastTries: db.prepare(`
      SELECT ts, kind, code FROM rally_events
      WHERE farm_id = ? AND (kind = ? OR (kind = 'problem' AND code IN (SELECT value FROM json_each(?))))
      ORDER BY ts DESC LIMIT ${IN_A_ROW}`),
    state: db.prepare(
      `SELECT infirmary_pct, infirmary_limit_pct FROM rally_state WHERE farm_id = ? ORDER BY character LIMIT 1`,
    ),
    server: db.prepare(`SELECT bot_running, last_ingest_at FROM servers WHERE id = ?`),
  };

  const alertedSince = (farmId, type, since) => {
    const last = s.newestAlert.get(farmId, type);
    return Boolean(last && last.created_at >= since);
  };

  // The last IN_A_ROW tries of a step all failed, the newest recently: -> the first failure's time.
  function failedInARow(farmId, okKind, failCodes, now) {
    const tries = s.lastTries.all(farmId, okKind, JSON.stringify(failCodes));
    if (tries.length < IN_A_ROW || tries.some((t) => t.kind !== 'problem')) return null;
    if (now - tries[0].ts > RECENT_MS) return null;
    return tries[tries.length - 1].ts;
  }

  function checkFarm(farm, serverId, now, botRunning) {
    const alert = (type, message, level) => s.insertAlert.run(farm.id, serverId, type, message, level, now);

    // Quiet: measured from the last rally started or joined (or the first line held).
    const last = s.lastActivity.get(farm.id).ts ?? s.firstLine.get(farm.id).ts;
    if (
      botRunning &&
      last != null &&
      now - last >= QUIET_MINUTES * 60000 &&
      !alertedSince(farm.id, 'rally_quiet', last)
    ) {
      const mins = Math.round((now - last) / 60000);
      alert(
        'rally_quiet',
        `No rally started or joined for ${mins}m (alert after ${QUIET_MINUTES}m)`,
        'error',
      );
    }

    const broken = s.lastProblem.get(farm.id, 'broken_rendering');
    if (
      broken &&
      now - broken.ts <= RECENT_MS &&
      !alertedSince(farm.id, 'rally_rendering', broken.ts - RECENT_MS)
    ) {
      alert(
        'rally_rendering',
        "MuMu isn't drawing the game's map (checkered squares), so no rally target can be found. Switch MuMu's graphics rendering (Vulkan / DirectX) or update the graphics driver, then restart the instance.",
        'error',
      );
    }

    const warSince = failedInARow(farm.id, 'check', ['war_not_opened', 'panel_not_opened'], now);
    if (warSince != null && !alertedSince(farm.id, 'rally_war', warSince)) {
      alert('rally_war', `Tribe → War → Auto Rally didn't open ${IN_A_ROW} times in a row`, 'error');
    }

    const presetsSince = failedInARow(farm.id, 'own_started', ['presets_out'], now);
    if (presetsSince != null && !alertedSince(farm.id, 'rally_presets', presetsSince)) {
      alert(
        'rally_presets',
        `Every ticked preset was out on ${IN_A_ROW} own-rally tries in a row`,
        'warning',
      );
    }

    const st = s.state.get(farm.id);
    if (
      st &&
      st.infirmary_pct != null &&
      st.infirmary_pct >= INFIRMARY_PCT &&
      !alertedSince(farm.id, 'rally_infirmary', now - INFIRMARY_REPEAT_MS)
    ) {
      const limit = st.infirmary_limit_pct != null ? ` of its ${st.infirmary_limit_pct} % limit` : '';
      alert(
        'rally_infirmary',
        `Infirmary at ${st.infirmary_pct} %${limit} (alert from ${INFIRMARY_PCT} %)`,
        'warning',
      );
    }
  }

  return function checkRallyAlerts(serverId = 'main', now = Date.now()) {
    const server = s.server.get(serverId);
    const botRunning = !!(server && server.bot_running);
    for (const farm of s.rallyFarms.all(now - WATCHED_MS)) checkFarm(farm, serverId, now, botRunning);
  };
}

module.exports = { buildRallyAlerts, QUIET_MINUTES, INFIRMARY_PCT };
