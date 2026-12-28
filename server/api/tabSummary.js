'use strict';

// Per-tab cycle figures for the Home "Server cycle by tab" card.
//
// A tab's farms are the switched-on, not-hidden farms whose farms.tab is that tab. Only a
// farm's visits since it joined the tab (farms.tab_since) count, and only real visits
// (aborted/skipped turns are left out, as elsewhere).
//
//   this cycle      median gap between a farm's own consecutive visit starts, over the gaps
//                   that ended in the last 24 h, or 2× the usual cycle if that is longer
//   usual           the same gaps over 7 days (needs MIN_GAPS)
//   expected        sum of each farm's average visit, boot included ÷ the tab's workers: a
//                   forecast for a tab that hasn't finished a round yet (farms with no visits yet
//                   count at the tab's average visit length). Averages, not medians: a round has
//                   to fit the long visits too
//   round           a real lap that resets: it starts at 0, each farm counts once the bot has
//                   had a turn at it (a skipped turn counts: the bot reached it), and it ends
//                   when every farm in the tab has been reached; the next starts with the next
//                   turn. A farm the bot never gets to would hold a round open for ever, so a
//                   round older than ROUND_CAP × the cycle (at least 12 h) closes at its last newly reached
//                   farm and the rest are listed as not reached.
//   status          on time / slow (>10% over usual) / late (>25% over usual) / new / idle
const { median } = require('./statusCalculator');

const HOUR = 60 * 60 * 1000;
const WEEK = 7 * 24 * HOUR;
const MIN_GAPS = 3;
const SLOW_RATIO = 1.1;
const LATE_RATIO = 1.25;
const WORKER_CHANGE_SHOWN_FOR = 24 * HOUR;
const ROUND_CAP = 2;
const ROUND_CAP_MIN = 12 * HOUR;

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const minutes = (ms) => (ms == null ? null : Math.round(ms / 60000));

// Walks a tab's turns (oldest first, each { farm_id, started_at }) into rounds.
// Returns the round in progress and the last finished one.
function walkRounds(turns, memberIds, capMs) {
  const total = memberIds.size;
  let last = null;
  let i = 0;
  while (i < turns.length) {
    const start = turns[i].started_at;
    const seen = new Set();
    let lastNewAt = start;
    let closed = false;
    for (; i < turns.length; i++) {
      const t = turns[i];
      if (capMs && seen.size && t.started_at - start > capMs) {
        // Stalled: close at the last farm reached for the first time, restart right after it.
        last = { started: start, ended: lastNewAt, reached: seen, complete: false };
        while (i > 0 && turns[i - 1].started_at > lastNewAt) i--;
        closed = true;
        break;
      }
      if (!seen.has(t.farm_id)) {
        seen.add(t.farm_id);
        lastNewAt = t.started_at;
      }
      if (seen.size === total) {
        last = { started: start, ended: t.started_at, reached: seen, complete: true };
        i++;
        closed = true;
        break;
      }
    }
    if (!closed) return { current: { started: start, reached: seen }, last };
  }
  return { current: { started: last ? last.ended : null, reached: new Set() }, last };
}

function buildTabSummary(db) {
  const tabsStmt = db.prepare(`SELECT name, kind, workers, sort FROM bot_tabs ORDER BY sort`);
  const farmsStmt = db.prepare(
    `SELECT id, name, tab, COALESCE(tab_since, 0) AS tab_since FROM visible_farms WHERE active = 1 AND tab IS NOT NULL`,
  );
  // Every turn the bot had at a farm, skipped ones included, for the round.
  const turnsStmt = db.prepare(
    `SELECT farm_id, started_at FROM farm_runs WHERE started_at >= ? ORDER BY started_at, id`,
  );
  // Real visits, the one in progress included: its start counts for gaps and round %, its
  // (not yet known) length doesn't count for the expected round.
  const runsStmt = db.prepare(
    `SELECT farm_id, started_at, duration_seconds, boot_seconds FROM farm_runs
     WHERE status != 'aborted' AND (duration_seconds IS NOT NULL OR ended_at IS NULL) AND started_at >= ?
     ORDER BY started_at`,
  );
  const charCountsStmt = db.prepare(`SELECT farm_id, COUNT(*) AS n FROM active_characters GROUP BY farm_id`);
  const workerHistoryStmt = db.prepare(
    `SELECT ts, workers FROM tab_worker_history WHERE tab = ? ORDER BY ts DESC LIMIT 2`,
  );

  // farmIds: null = every farm (operator); a Set limits the tabs and figures to those farms.
  return function tabSummary(now = Date.now(), farmIds = null) {
    const tabs = tabsStmt.all();
    const known = new Set(tabs.map((t) => t.name));
    const farms = farmsStmt.all().filter((f) => !farmIds || farmIds.has(f.id));
    // A farm in a tab the latest push didn't list (older shipper, renamed tab) still shows.
    for (const f of farms) {
      if (!known.has(f.tab)) {
        known.add(f.tab);
        tabs.push({ name: f.tab, kind: 'Farms', workers: null, sort: tabs.length });
      }
    }
    const farmById = new Map(farms.map((f) => [f.id, f]));
    const chars = new Map(charCountsStmt.all().map((r) => [r.farm_id, r.n]));

    // Each farm's visits since it joined its tab, oldest first.
    const visits = new Map();
    for (const r of runsStmt.all(now - WEEK)) {
      const f = farmById.get(r.farm_id);
      if (!f || r.started_at < f.tab_since) continue;
      if (!visits.has(r.farm_id)) visits.set(r.farm_id, []);
      visits.get(r.farm_id).push(r);
    }
    const turns = turnsStmt.all(now - WEEK).filter((r) => {
      const f = farmById.get(r.farm_id);
      return f && r.started_at >= f.tab_since;
    });

    const out = [];
    for (const tab of tabs) {
      const members = farms.filter((f) => f.tab === tab.name);
      if (farmIds && !members.length) continue; // a player only sees tabs holding their farms

      const gaps = [];
      const visitMeans = [];
      for (const f of members) {
        const v = visits.get(f.id) || [];
        for (let i = 1; i < v.length; i++)
          gaps.push({ ms: v[i].started_at - v[i - 1].started_at, at: v[i].started_at });
        const lengths = v
          .filter((r) => r.duration_seconds != null)
          .map((r) => r.duration_seconds + (r.boot_seconds ?? 0));
        if (lengths.length) visitMeans.push(mean(lengths));
      }

      const usualMs = gaps.length >= MIN_GAPS ? median(gaps.map((g) => g.ms)) : null;
      const windowMs = Math.max(24 * HOUR, usualMs ? 2 * usualMs : 0);
      const recent = gaps.filter((g) => g.at >= now - windowMs).map((g) => g.ms);
      const currentMs = recent.length ? median(recent) : null;

      let expectedMs = null;
      if (tab.workers > 0 && members.length && visitMeans.length) {
        // A farm without a visit yet counts at the average, so the sum is average × farms.
        expectedMs = (mean(visitMeans) * members.length * 1000) / tab.workers;
      }

      // Rounds start once the tab's line-up last changed (a farm joining starts a fresh round).
      const memberIds = new Set(members.map((f) => f.id));
      const lineupSince = Math.max(now - WEEK, ...members.map((f) => f.tab_since));
      const tabTurns = turns.filter((r) => memberIds.has(r.farm_id) && r.started_at >= lineupSince);
      const capRef = Math.max(usualMs || 0, expectedMs || 0);
      const capMs = capRef ? Math.max(ROUND_CAP * capRef, ROUND_CAP_MIN) : 0;
      const { current, last } = walkRounds(tabTurns, memberIds, capMs);
      const roundPct =
        members.length && tab.workers !== 0
          ? Math.round((100 * current.reached.size) / members.length)
          : null;
      const lastRound = last
        ? {
            minutes: minutes(last.ended - last.started),
            ended_at: last.ended,
            complete: last.complete,
            not_reached: members.filter((f) => !last.reached.has(f.id)).map((f) => f.name),
          }
        : null;

      let status;
      if (!members.length || tab.workers === 0) status = 'idle';
      else if (usualMs == null || currentMs == null) status = 'new';
      else if (currentMs > usualMs * LATE_RATIO) status = 'late';
      else if (currentMs > usualMs * SLOW_RATIO) status = 'slow';
      else status = 'on_time';

      const [latest, before] = workerHistoryStmt.all(tab.name);
      const workersChanged =
        latest && before && latest.workers !== before.workers && now - latest.ts <= WORKER_CHANGE_SHOWN_FOR
          ? { from: before.workers, to: latest.workers, at: latest.ts }
          : null;

      out.push({
        name: tab.name,
        kind: tab.kind,
        workers: tab.workers,
        farms: members.length,
        characters: members.reduce((n, f) => n + (chars.get(f.id) || 1), 0),
        current_cycle_minutes: minutes(currentMs),
        usual_cycle_minutes: minutes(usualMs),
        expected_cycle_minutes: minutes(expectedMs),
        round_pct: roundPct,
        round_done: current.reached.size,
        round_started_at: current.started,
        last_round: lastRound,
        status,
        workers_changed: workersChanged,
      });
    }
    return out;
  };
}

module.exports = { buildTabSummary };
