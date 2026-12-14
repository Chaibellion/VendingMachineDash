'use strict';

// Product Spec Section 8 — status is computed fresh on every read, never stored.
//
// Redesigned 2026-09-10 after the operator caught a real problem with the original design
// (and the spec it came from): "late" was based on time-since-activity vs. that farm's
// own CYCLE DURATION (how long one pass takes). With many farms sharing few concurrent
// worker slots, how often a specific farm gets a turn is driven by queue depth, not its
// own cycle length — confirmed against real data, one farm's own two completions were
// 462 minutes apart despite a ~7 minute cycle. Cycle duration and turn frequency are
// different things; this file now tracks both separately.
const RUNNING_WINDOW_MS = 10 * 60 * 1000;
const SLOW_MULTIPLIER = 3.0; // 1.5 -> 2.0 (2026-09-14) -> 3.0 (2026-09-21) -- still firing too often
const SLOW_FLOOR_SECONDS = 5 * 60; // ignore anything under median + 5m even if the ratio trips
const LATE_GAP_MULTIPLIER = 2;
const MIN_SAMPLES = 3;
const CYCLE_DURATION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const TURN_GAP_RUN_COUNT = 15; // rolling window, not a fixed day count — adapts quickly if concurrency changes
const SLOW_CHECK_RUN_COUNT = 5;

function median(numbers) {
  if (numbers.length === 0) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

// Gaps between consecutive run starts, ascending input -> [{ gapMs, atTs }], atTs being
// the later run's start (so a caller can filter "gaps observed in the last 24h" etc.)
function computeGaps(ascendingStartTimes) {
  const gaps = [];
  for (let i = 1; i < ascendingStartTimes.length; i++) {
    gaps.push({ gapMs: ascendingStartTimes[i] - ascendingStartTimes[i - 1], atTs: ascendingStartTimes[i] });
  }
  return gaps;
}

function buildStatusCalculator(db) {
  const lastCompletedActionAt = db.prepare(
    `SELECT MAX(last_completed_at) as ts FROM farm_actions WHERE farm_id = ? AND enabled = 1`,
  );
  const lastRunEndedAt = db.prepare(
    `SELECT MAX(ended_at) as ts FROM farm_runs WHERE farm_id = ? AND ended_at IS NOT NULL`,
  );
  const lastActionTimingAt = db.prepare(`SELECT MAX(ts) as ts FROM action_timings WHERE farm_id = ?`);
  const recentDurations = db.prepare(
    `SELECT duration_seconds FROM farm_runs
     WHERE farm_id = ? AND status != 'aborted' AND started_at >= ? AND duration_seconds IS NOT NULL`,
  );
  const recentRunStarts = db.prepare(
    `SELECT started_at FROM farm_runs
     WHERE farm_id = ? AND status != 'aborted' AND duration_seconds IS NOT NULL
     ORDER BY started_at DESC LIMIT ?`,
  );
  // id/started_at come along so the alerts engine can tell whether a given slow
  // run has already been reported (one alert per triggering run, not per tick).
  const lastNDurations = db.prepare(
    `SELECT id, started_at, duration_seconds FROM farm_runs
     WHERE farm_id = ? AND status != 'aborted' AND duration_seconds IS NOT NULL
     ORDER BY started_at DESC LIMIT ?`,
  );
  const completedCountStmt = db.prepare(
    `SELECT COUNT(*) as n FROM farm_runs WHERE farm_id = ? AND status != 'aborted' AND duration_seconds IS NOT NULL`,
  );
  const openRunStmt = db.prepare(
    `SELECT id, started_at FROM farm_runs WHERE farm_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1`,
  );
  const lastCompletedRunStmt = db.prepare(
    `SELECT * FROM farm_runs WHERE farm_id = ? AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1`,
  );

  // One farm, read with its own small queries.
  function computeForFarm(farmId, now = Date.now()) {
    return evaluate(
      {
        sampleCount: completedCountStmt.get(farmId).n,
        durations: recentDurations.all(farmId, now - CYCLE_DURATION_WINDOW_MS).map((r) => r.duration_seconds),
        recentStartsDesc: recentRunStarts.all(farmId, TURN_GAP_RUN_COUNT).map((r) => r.started_at),
        signals: [
          lastCompletedActionAt.get(farmId).ts,
          lastRunEndedAt.get(farmId).ts,
          lastActionTimingAt.get(farmId).ts,
        ],
        openRun: openRunStmt.get(farmId),
        lastRun: lastCompletedRunStmt.get(farmId),
        lastNDesc: () => lastNDurations.all(farmId, SLOW_CHECK_RUN_COUNT),
      },
      now,
    );
  }

  // Many farms at once (Home, Progress): a few grouped questions about the last RECENT_DAYS
  // of visits for every farm, then the same evaluate() as computeForFarm. A farm whose recent
  // visits don't hold everything needed (an idle farm, fewer than 15 recent visits) falls back
  // to its own exact queries, so the results are always identical to computeForFarm's.
  const RECENT_MS = 60 * 24 * 60 * 60 * 1000;
  const recentRunsStmt = db.prepare(
    `SELECT * FROM farm_runs WHERE started_at >= ? ORDER BY farm_id, started_at DESC`,
  );
  const completedCountsStmt = db.prepare(
    `SELECT farm_id, COUNT(*) AS n FROM farm_runs
     WHERE status != 'aborted' AND duration_seconds IS NOT NULL GROUP BY farm_id`,
  );
  const openRunsStmt = db.prepare(
    `SELECT id, farm_id, started_at FROM farm_runs WHERE ended_at IS NULL ORDER BY farm_id, started_at DESC`,
  );
  const lastActionsStmt = db.prepare(
    `SELECT farm_id, MAX(last_completed_at) AS ts FROM farm_actions WHERE enabled = 1 GROUP BY farm_id`,
  );

  function computeForFarms(farmIds, now = Date.now()) {
    const cutoff = now - RECENT_MS;
    const recent = new Map();
    for (const r of recentRunsStmt.all(cutoff)) {
      if (!recent.has(r.farm_id)) recent.set(r.farm_id, []);
      recent.get(r.farm_id).push(r);
    }
    const open = new Map();
    for (const r of openRunsStmt.all())
      if (!open.has(r.farm_id)) open.set(r.farm_id, { id: r.id, started_at: r.started_at });
    const lastAction = new Map(lastActionsStmt.all().map((r) => [r.farm_id, r.ts]));
    let completedCount = null; // read once, only if some farm takes the grouped path

    const out = new Map();
    for (const farmId of farmIds) {
      const runs = recent.get(farmId) || [];
      const completed = runs.filter((r) => r.status !== 'aborted' && r.duration_seconds != null);
      // Exact only when the recent window holds 15 completed visits (enough for the turn gap and
      // the slow check); otherwise ask this farm's own history.
      if (completed.length < TURN_GAP_RUN_COUNT) {
        out.set(farmId, computeForFarm(farmId, now));
        continue;
      }
      // Newest finished visit; a visit that finished inside the window but started before it
      // can't be newer than these, since visits last hours, not weeks.
      let lastRun = null;
      for (const r of runs)
        if (r.ended_at != null && (!lastRun || r.ended_at > lastRun.ended_at)) lastRun = r;
      if (!lastRun) {
        out.set(farmId, computeForFarm(farmId, now));
        continue;
      }
      if (!completedCount) completedCount = new Map(completedCountsStmt.all().map((r) => [r.farm_id, r.n]));
      out.set(
        farmId,
        evaluate(
          {
            sampleCount: completedCount.get(farmId),
            durations: completed
              .filter((r) => r.started_at >= now - CYCLE_DURATION_WINDOW_MS)
              .map((r) => r.duration_seconds),
            recentStartsDesc: completed.slice(0, TURN_GAP_RUN_COUNT).map((r) => r.started_at),
            signals: [lastAction.get(farmId) ?? null, lastRun.ended_at, lastActionTimingAt.get(farmId).ts],
            openRun: open.get(farmId),
            lastRun,
            lastNDesc: () =>
              completed
                .slice(0, SLOW_CHECK_RUN_COUNT)
                .map((r) => ({ id: r.id, started_at: r.started_at, duration_seconds: r.duration_seconds })),
          },
          now,
        ),
      );
    }
    return out;
  }

  // The status rules themselves, from a farm's gathered data (both paths above).
  function evaluate(d, now) {
    const { sampleCount, openRun, lastRun } = d;
    const cycleDurationMedian = median(d.durations);

    // Turn-gap: median time between this farm's own consecutive run starts — "how often
    // does this specific farm normally get a turn," self-calibrating to real concurrency
    // without hardcoding active_farms/workers anywhere.
    const starts = [...d.recentStartsDesc].reverse();
    const turnGaps = computeGaps(starts);
    const turnGapMedian = turnGaps.length ? median(turnGaps.map((g) => g.gapMs)) : null;

    const signals = d.signals
      .filter((v) => v != null)
      .map((v) => (typeof v === 'string' ? Date.parse(v) : v));
    const lastActivityAt = signals.length ? Math.max(...signals) : null;

    const base = {
      lastActivityAt,
      cycleDurationMedian,
      turnGapMedian,
      turnGaps,
      lastRun,
      openRun,
      sampleCount,
    };

    if (sampleCount < MIN_SAMPLES && !openRun) {
      return { ...base, status: 'unknown', slowRun: null };
    }
    if (lastActivityAt !== null && now - lastActivityAt <= RUNNING_WINDOW_MS) {
      return { ...base, status: 'running', slowRun: null };
    }

    // Slow: check the last few completed runs individually, not an average — a single
    // bad cycle among otherwise-normal ones should still surface, not get smoothed away.
    // Threshold is the greater of the ratio and an absolute floor (median + 5m), so short
    // cycles don't trip on a few extra minutes.
    let slowRun = null;
    if (cycleDurationMedian !== null) {
      const slowThreshold = Math.max(
        cycleDurationMedian * SLOW_MULTIPLIER,
        cycleDurationMedian + SLOW_FLOOR_SECONDS,
      );
      const recentRuns = d.lastNDesc();
      slowRun = recentRuns.find((r) => r.duration_seconds > slowThreshold) || null;
      if (openRun) {
        const elapsedSeconds = (now - openRun.started_at) / 1000;
        if (elapsedSeconds > slowThreshold) {
          slowRun = slowRun || {
            id: openRun.id,
            started_at: openRun.started_at,
            duration_seconds: Math.round(elapsedSeconds),
            openRun: true,
          };
        }
      }
    }

    // Late: judged against turn-gap, not cycle duration — see file header. Takes
    // priority over slow ("go check it now" beats "trending slower").
    if (
      turnGapMedian !== null &&
      lastActivityAt !== null &&
      now - lastActivityAt > turnGapMedian * LATE_GAP_MULTIPLIER
    ) {
      return { ...base, status: 'late', slowRun };
    }
    if (slowRun) {
      return { ...base, status: 'slow', slowRun };
    }
    if (lastActivityAt === null) {
      return { ...base, status: 'unknown', slowRun: null };
    }
    return { ...base, status: 'idle', slowRun: null };
  }

  return { computeForFarm, computeForFarms };
}

module.exports = { buildStatusCalculator, median };
