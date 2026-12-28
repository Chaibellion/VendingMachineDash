'use strict';

const { buildStatusCalculator } = require('./statusCalculator');
const { buildRallyAlerts } = require('./rallyAlerts');
const { characterStore } = require('../characterStore');
const { dashboardSettings } = require('../dashboardSettings');

const DAY_MS = 24 * 60 * 60 * 1000;

// Dashboard-calculated alerts — state checks, meant to be
// re-run whenever fresh data comes in (called after each ingest) rather than
// computed lazily per page view, so "when was this created" stays meaningful.
function buildAlertsEngine(db) {
  const { computeForFarm } = buildStatusCalculator(db);
  // "late" and "slow" alerts are off until the farm list and cycle times settle;
  // they will be reworked for Vending Machine, then switched back on with CYCLE_ALERTS=on in .env.
  // The farm status on Home (running / slow / late) is not affected.
  const cycleAlerts = process.env.CYCLE_ALERTS === 'on';

  const allFarms = db.prepare(`SELECT id, active FROM visible_farms`);
  // Newest alert of a type regardless of acknowledge state. One underlying episode
  // (a slow run, a continuous late stretch, ...) must alert the operator exactly
  // once — acknowledging it must not re-arm it on the next ~5-minute ingest tick.
  const newestAlertOfType = db.prepare(
    `SELECT created_at FROM alerts WHERE farm_id = ? AND type = ? ORDER BY created_at DESC LIMIT 1`,
  );
  const insertAlert = db.prepare(
    `INSERT INTO alerts (farm_id, server_id, type, message, level, source, created_at) VALUES (?, ?, ?, ?, ?, 'dashboard', ?)`,
  );
  const recoveriesInWindow = db.prepare(
    `SELECT COUNT(*) as n FROM recovery_events WHERE farm_id = ? AND occurred_at >= ?`,
  );
  const settings = dashboardSettings(db);
  // Auto Rally's own checks (rallyAlerts.js).
  const checkRallyAlerts = buildRallyAlerts(db);

  function generateStateAlerts(serverId = 'main', now = Date.now()) {
    const recoveryLimit = settings.get('recovery_alert_count');
    for (const farm of allFarms.all()) {
      // Inactive farms are intentionally off — nothing to check on, so they never
      // generate late/slow alerts regardless of what the underlying numbers say.
      if (farm.active && cycleAlerts) {
        const calc = computeForFarm(farm.id, now);

        if (calc.status === 'late') {
          // One alert per continuous late stretch. While the farm's last activity
          // has not moved, this same stretch has already been reported — even if
          // the operator marked it read. Fresh activity moves lastActivityAt
          // forward, so the next late stretch alerts again.
          const lastLate = newestAlertOfType.get(farm.id, 'late');
          const alreadyReported =
            lastLate && calc.lastActivityAt != null && lastLate.created_at >= calc.lastActivityAt;
          if (!alreadyReported) {
            const gapMin = calc.turnGapMedian ? Math.round(calc.turnGapMedian / 60000) : null;
            const sinceMin = calc.lastActivityAt ? Math.round((now - calc.lastActivityAt) / 60000) : null;
            insertAlert.run(
              farm.id,
              serverId,
              'late',
              `No activity for ${sinceMin}m` +
                (gapMin ? ` — usually gets a turn again within ~${gapMin}m` : ''),
              'error',
              now,
            );
          }
        }

        if (calc.status === 'slow' && calc.slowRun) {
          // One alert per triggering run. A bad cycle stays in the last-5 window
          // for several cycles, so acknowledging its alert must not make it fire
          // again on the next tick. A genuinely new slow run has a later
          // started_at and therefore alerts again.
          const lastSlow = newestAlertOfType.get(farm.id, 'slow');
          const alreadyReported =
            lastSlow && calc.slowRun.started_at != null && lastSlow.created_at >= calc.slowRun.started_at;
          if (!alreadyReported) {
            const slowMin = Math.round(calc.slowRun.duration_seconds / 60);
            const usualMin = calc.cycleDurationMedian ? Math.round(calc.cycleDurationMedian / 60) : null;
            const detail =
              usualMin != null
                ? `A recent visit took ${slowMin}m, above its usual ~${usualMin}m`
                : `Recent visits are longer than this farm's own usual`;
            insertAlert.run(farm.id, serverId, 'slow', detail, 'warning', now);
          }
        }
      }

      const recoveries = recoveriesInWindow.get(farm.id, now - DAY_MS).n;
      if (recoveries >= recoveryLimit) {
        // At most one per farm in 24 hours, even after acknowledge, so no recovery counts twice.
        const lastSpike = newestAlertOfType.get(farm.id, 'abort_spike');
        if (!lastSpike || lastSpike.created_at <= now - DAY_MS) {
          insertAlert.run(
            farm.id,
            serverId,
            'abort_spike',
            `${recoveries} recoveries in the last 24 hours (alerts from ${recoveryLimit})`,
            'warning',
            now,
          );
        }
      }
    }

    checkRallyAlerts(serverId, now);
    characterStore(db).settleDoubles(now);
    characterStore(db).retireUnseen(now);
    // "No data" can't be noticed here, where data has just come in: serverDown.js.
  }

  return { generateStateAlerts };
}

module.exports = { buildAlertsEngine };
