'use strict';

const { buildStatusCalculator } = require('./statusCalculator');
const { buildRallyAlerts } = require('./rallyAlerts');

// How many aborted turns in an hour raise an alert. Set from .env (ABORT_SPIKE_THRESHOLD)
// so it can be tuned without a code change; 5 until real data says otherwise.
const ABORT_SPIKE_THRESHOLD = Number(process.env.ABORT_SPIKE_THRESHOLD) || 5;
const SERVER_DOWN_MS = 30 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

// Dashboard-calculated alerts (Section 13, stream 1) — state checks, meant to be
// re-run whenever fresh data comes in (called after each ingest) rather than
// computed lazily per page view, so "when was this created" stays meaningful.
function buildAlertsEngine(db) {
  const { computeForFarm } = buildStatusCalculator(db);
  // "late" and "slow" alerts are off until the farm list and cycle times settle (owner, 2026-12-05);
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
  const newestServerAlertOfType = db.prepare(
    `SELECT created_at FROM alerts WHERE farm_id IS NULL AND type = ? ORDER BY created_at DESC LIMIT 1`,
  );
  const insertAlert = db.prepare(
    `INSERT INTO alerts (farm_id, server_id, type, message, level, source, created_at) VALUES (?, ?, ?, ?, ?, 'dashboard', ?)`,
  );
  const recoveriesInWindow = db.prepare(
    `SELECT COUNT(*) as n FROM recovery_events WHERE farm_id = ? AND occurred_at >= ?`,
  );
  const serverRowStmt = db.prepare(`SELECT * FROM servers WHERE id = ?`);
  // Auto Rally's own checks (rallyAlerts.js).
  const checkRallyAlerts = buildRallyAlerts(db);

  function generateStateAlerts(serverId = 'main', now = Date.now()) {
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
                ? calc.slowRun.openRun
                  ? `Current run is already ${slowMin}m in, past its usual ~${usualMin}m`
                  : `A recent cycle took ${slowMin}m, above its usual ~${usualMin}m`
                : `Recent cycle time is above this farm's own usual pace`;
            insertAlert.run(farm.id, serverId, 'slow', detail, 'warning', now);
          }
        }
      }

      const recoveries = recoveriesInWindow.get(farm.id, now - ONE_HOUR_MS).n;
      if (recoveries > ABORT_SPIKE_THRESHOLD) {
        // At most one spike alert per rolling hour, even after acknowledge.
        const lastSpike = newestAlertOfType.get(farm.id, 'abort_spike');
        if (!lastSpike || lastSpike.created_at <= now - ONE_HOUR_MS) {
          insertAlert.run(
            farm.id,
            serverId,
            'abort_spike',
            `${recoveries} recoveries in the last hour (threshold: ${ABORT_SPIKE_THRESHOLD})`,
            'warning',
            now,
          );
        }
      }
    }

    checkRallyAlerts(serverId, now);

    const server = serverRowStmt.get(serverId);
    if (server && server.last_ingest_at && now - server.last_ingest_at > SERVER_DOWN_MS) {
      // One alert per outage. last_ingest_at freezes while the server is down, so
      // any alert already created after it covers this same outage; when ingest
      // resumes last_ingest_at moves past the alert and a later outage alerts again.
      const lastDown = newestServerAlertOfType.get('server_down');
      if (!lastDown || lastDown.created_at < server.last_ingest_at) {
        insertAlert.run(
          null,
          serverId,
          'server_down',
          `No data received from the server in over 30 minutes`,
          'error',
          now,
        );
      }
    }
  }

  return { generateStateAlerts, ABORT_SPIKE_THRESHOLD };
}

module.exports = { buildAlertsEngine };
