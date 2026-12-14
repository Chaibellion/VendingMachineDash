'use strict';

const { characterLabel } = require('./characters');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { buildStatusCalculator, median } = require('./statusCalculator');
const { resolveFilteredFarmIds } = require('./scope');
const { buildTabSummary } = require('./tabSummary');
const { FARM_CH_SQL, CHARACTER_CH_SQL } = require('./chLevel');
const { requestTimeZone, startOfDay } = require('./timeZone');

// The bot watchdog's own status file (scripts/watchdog/watchdog.js, docs/Bot_Watchdog_Plan.md),
// for the Status card: on / paused / stopped, dry run or live. Not checked in 5 minutes = off.
const WATCHDOG_STATUS = path.join(__dirname, '..', '..', 'data', 'watchdog', 'status.json');
function readWatchdogStatus(now, file = WATCHDOG_STATUS) {
  let s;
  try {
    s = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  const stale = !s.checked_at || now - s.checked_at > 5 * 60 * 1000;
  return {
    state: stale ? 'not_running' : s.state,
    mode: s.mode === 'live' ? 'live' : 'dry-run',
    paused_until: s.paused_until || null,
    last_restart: s.last_restart || null,
  };
}

// Groups rows into a Map of key -> [rows], keeping their order.
function groupBy(rows, key) {
  const m = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

const HOUR_MS = 60 * 60 * 1000;
const VISIT_WINDOW_MS = 7 * 24 * HOUR_MS; // "Avg cycle": the median visit of the last 7 days

// --- Prepared statements ------------------------------------------------------------------

function farmStatements(db) {
  // Instance order (the bot's own account order), not alphabetical.
  // instance_id is nullable (older/never-launched accounts may not have one yet),
  // so those sort last instead of interleaving at the top under a NULL-first default.
  const FARM_ORDER = 'ORDER BY (f.instance_id IS NULL), f.instance_id, f.name COLLATE NOCASE';
  return {
    farmsForOperator: db.prepare(`
    SELECT f.id, f.name, ${FARM_CH_SQL} AS ch_level, f.player_id, f.active, f.instance_id, f.notes, p.name as owner_name,
      (SELECT t.kind FROM bot_tabs t WHERE t.name = f.tab) AS tab_kind
    FROM visible_farms f LEFT JOIN players p ON p.id = f.player_id
    ${FARM_ORDER}
  `),
    // Home asks a handful of grouped questions for every farm at once (docs/Code_Review.md
    // step 8), not several per farm and per character.
    runsToday: db.prepare(`SELECT farm_id, status FROM farm_runs WHERE started_at >= ?`),
    recoveryRowsToday: db.prepare(
      `SELECT farm_id, occurred_at FROM recovery_events WHERE occurred_at >= ? ORDER BY farm_id, occurred_at`,
    ),
    // Rolling success counts (not calendar "today") — one GROUP BY per window for all farms.
    successSince: db.prepare(
      `SELECT farm_id, COUNT(*) as n FROM farm_runs WHERE status = 'success' AND started_at >= ? GROUP BY farm_id`,
    ),
    // Was hardcoded to id='main' — a leftover from local dev testing (the shipper's
    // example config defaults serverId to "main"), which silently matched nothing
    // once a real server was registered under its own id. Picking the most recently
    // active server instead works regardless of what it's actually named.
    mostRecentServer: db.prepare(`SELECT * FROM servers ORDER BY last_ingest_at DESC LIMIT 1`),
    activeSessions: db.prepare(`SELECT COUNT(*) as n FROM farm_runs WHERE ended_at IS NULL`),
    activeFarmIds: db.prepare(`SELECT id FROM visible_farms WHERE active = 1`),
    // Each farm's newest snapshot, any character: the resource columns of a one-character row
    // (the same figure as the Resources page's total for that farm).
    latestFarmSnapshots: db.prepare(`
    SELECT farm_id, food, wood, stone, gold, MAX(ts) AS ts FROM resource_snapshots GROUP BY farm_id
  `),
    // Real visits of the last 7 days (skipped turns left out), boot included: "Avg cycle".
    visitsSince: db.prepare(`
    SELECT farm_id, duration_seconds, boot_seconds FROM farm_runs
    WHERE status != 'aborted' AND started_at >= ? AND duration_seconds IS NOT NULL
  `),
  };
}

function characterStatements(db) {
  return {
    // Two-character farms (docs/Characters.md): a farm whose one emulator instance plays two
    // in-game characters gets one row per character, named by /ingest/profile and the log.
    // A farm with no active characters rows stays a single account-level row.
    allCharacters: db.prepare(
      // CH level: Build check, else Resource Count, else the manual entry (chLevel.js).
      `SELECT c.id, c.farm_id, c.position, c.name, ${CHARACTER_CH_SQL} AS ch_level FROM active_characters c ORDER BY c.farm_id, c.position`,
    ),
    // Each character's newest resource snapshot (SQLite takes the other columns from the
    // row with MAX(ts)).
    latestCharSnapshots: db.prepare(`
    SELECT farm_id, character_id, food, wood, stone, gold, MAX(ts) AS ts
    FROM resource_snapshots WHERE character_id IS NOT NULL GROUP BY farm_id, character_id
  `),
    // recovery_events has no character_id, so attribute each recovery to whichever
    // character was last active at that moment (per-character recoveries on Home).
    characterAtTime: db.prepare(
      `SELECT character_id FROM action_timings WHERE farm_id = ? AND character_id IS NOT NULL AND ts <= ? ORDER BY ts DESC LIMIT 1`,
    ),
    // Each character's routines inside its farm's finished visits (migration 013), with the
    // visit around them, to split a visit between its characters (characterShares).
    routinesInVisitsSince: db.prepare(`${ROUTINES_IN_VISITS} WHERE r.started_at >= ? ${ROUTINES_ORDER}`),
    routinesInVisit: db.prepare(`${ROUTINES_IN_VISITS} WHERE r.id = ? ${ROUTINES_ORDER}`),
    // A character idle for over a week: its newest visit.
    lastVisitOfCharacter: db.prepare(
      `SELECT cr.run_id FROM character_routines cr JOIN farm_runs r ON r.id = cr.run_id
       WHERE cr.character_id = ? AND r.ended_at IS NOT NULL ORDER BY cr.ended_at DESC LIMIT 1`,
    ),
  };
}

const ROUTINES_IN_VISITS = `
  SELECT cr.run_id, cr.character_id, cr.ended_at AS routine_ended_at,
         r.started_at, r.ended_at, r.boot_seconds, r.status
  FROM character_routines cr JOIN farm_runs r ON r.id = cr.run_id`;
const ROUTINES_ORDER = 'AND r.ended_at IS NOT NULL ORDER BY cr.run_id, cr.ended_at, cr.id';

// Everything Home needs, for every farm at once. "Today" (uptime, recoveries) starts at
// midnight in the viewer's time zone, `tz`.
function loadHomeData(s, computeForFarms, allFarms, now, tz) {
  const todayStart = startOfDay(now, tz);
  const successSince = (ms) => new Map(s.successSince.all(now - ms).map((r) => [r.farm_id, r.n]));
  return {
    success12h: successSince(12 * HOUR_MS),
    success24h: successSince(24 * HOUR_MS),
    statusOf: computeForFarms(
      allFarms.map((f) => f.id),
      now,
    ),
    runsToday: groupBy(s.runsToday.all(todayStart), 'farm_id'),
    recoveriesToday: groupBy(s.recoveryRowsToday.all(todayStart), 'farm_id'),
    charactersOf: groupBy(s.allCharacters.all(), 'farm_id'),
    charSnapshot: new Map(s.latestCharSnapshots.all().map((r) => [`${r.farm_id}:${r.character_id}`, r])),
    farmSnapshot: new Map(s.latestFarmSnapshots.all().map((r) => [r.farm_id, r])),
    visitMedian: visitMedians(s.visitsSince.all(now - VISIT_WINDOW_MS)),
    sharesOf: groupBy(characterShares(s.routinesInVisitsSince.all(now - VISIT_WINDOW_MS)), 'character_id'),
  };
}

// A two-character visit split between its characters (owner, 2026-12-13), in the order they
// played: the first from the emulator's launch to the end of its routine (boot, game load, IGG
// check, its actions), each next one from there to the end of its own routine (the switch, its
// actions), and the last one on to the visit's close. The shares add up to the whole visit.
// `rows`: routines with their visit (ROUTINES_IN_VISITS), ordered by visit, then routine end.
// Returns [{ character_id, ended_at, seconds, status }], one per routine.
function characterShares(rows) {
  const out = [];
  for (const [, routines] of groupBy(rows, 'run_id')) {
    const visit = routines[0];
    let from = visit.started_at - (visit.boot_seconds ?? 0) * 1000;
    routines.forEach((r, i) => {
      const to = i === routines.length - 1 ? visit.ended_at : r.routine_ended_at;
      out.push({
        character_id: r.character_id,
        ended_at: to,
        seconds: Math.round((to - from) / 1000),
        status: visit.status,
      });
      from = to;
    });
  }
  return out;
}

// A character's Last cycle / Avg cycle / vs median from its shares of the last 7 days (oldest
// first; `last` its newest share, maybe older). Without any share yet, an even split of the
// farm's visit over its `n` characters.
function characterTimes(base, n, recent, last) {
  if (!last) {
    const split = (v) => (v == null ? null : Math.round(v / n));
    return {
      last_run_duration_seconds: split(base.last_run_duration_seconds),
      farm_cycle_7d_median_seconds: split(base.farm_cycle_7d_median_seconds),
      vs_median_seconds: split(base.vs_median_seconds),
    };
  }
  const med = median(recent.filter((r) => r.status !== 'aborted').map((r) => r.seconds));
  return {
    last_run_ended_at: last.ended_at,
    last_run_duration_seconds: last.seconds,
    farm_cycle_7d_median_seconds: med,
    vs_median_seconds: med == null ? null : last.seconds - med,
  };
}

// A visit from the emulator's launch to its close (owner, 2026-12-13): the turn itself
// ("farming starts" … "turn done") plus its boot (migration 021), when the visit booted its
// own emulator. Null for a visit with no length yet.
function visitSeconds(run) {
  if (!run || run.duration_seconds == null) return null;
  return run.duration_seconds + (run.boot_seconds ?? 0);
}

// Each farm's median visit (boot included) -> Map farm id -> seconds.
function visitMedians(rows) {
  const out = new Map();
  for (const [farmId, runs] of groupBy(rows, 'farm_id')) out.set(farmId, median(runs.map(visitSeconds)));
  return out;
}

// --- Rows (pure) --------------------------------------------------------------------------

const resourceColumns = (snap) => ({
  food: snap ? snap.food : null,
  wood: snap ? snap.wood : null,
  stone: snap ? snap.stone : null,
  gold: snap ? snap.gold : null,
});

// Today's visits: how many succeeded, as a percentage with one decimal (null with none).
function uptimePercent(runs) {
  const successToday = runs.filter((r) => r.status === 'success').length;
  return runs.length ? Math.round((successToday / runs.length) * 1000) / 10 : null;
}

// A farm in the Auto Rally tab (docs/Auto_Rally_Plan.md) stays in one long visit for 10 minutes
// to several hours and logs its one action only at the end, so "slow" means nothing there:
// it is running while a visit is open, else idle (or late, if it hasn't had a visit for long).
function rallyStatus(calc) {
  if (calc.openRun) return 'running';
  return calc.status === 'slow' ? 'idle' : calc.status;
}

function makeFarmRow(d, f) {
  const calc = d.statusOf.get(f.id);
  const last = calc.lastRun;
  const lastSeconds = visitSeconds(last);
  const med = d.visitMedian.get(f.id) ?? null;
  const rally = f.tab_kind === 'Rally';
  return {
    farm_id: f.id,
    instance_id: f.instance_id,
    name: f.name,
    account_name: f.name,
    owner_name: f.owner_name,
    player_id: f.player_id,
    ch_level: f.ch_level,
    active: !!f.active,
    // The bot tab's kind (Farms, Rally, …): a Rally farm's long visits stay out of the
    // Status card's "Avg farm cycle".
    tab_kind: f.tab_kind ?? null,
    // Inactive farms are intentionally off — never show slow/late alert styling
    // for an account that isn't supposed to be running.
    status: !f.active ? 'idle' : rally ? rallyStatus(calc) : calc.status,
    last_run_ended_at: last ? last.ended_at : null,
    // "Last cycle" / "Avg cycle" / "vs median": whole visits, launch to close (visitSeconds).
    last_run_duration_seconds: lastSeconds,
    farm_cycle_7d_median_seconds: med,
    vs_median_seconds: lastSeconds != null && med != null ? lastSeconds - med : null,
    // The farm's whole median visit, also on its character rows (the Status card's average).
    visit_7d_median_seconds: med,
    recovery_count_today: (d.recoveriesToday.get(f.id) || []).length,
    uptime_pct_today: uptimePercent(d.runsToday.get(f.id) || []),
    success_count_12h: d.success12h.get(f.id) || 0,
    success_count_24h: d.success24h.get(f.id) || 0,
    notes: f.notes,
    // Character-level fields — filled in by expandCharacters for merged accounts.
    is_character: false,
    character_id: null,
    character_position: null,
    character_name: null,
    character_count: 0,
    row_key: f.id,
    // The farm's newest resource snapshot (a character row replaces these with its own).
    ...resourceColumns(d.farmSnapshot.get(f.id)),
  };
}

function characterRow(base, c, n, snap, times, recoveries) {
  return {
    ...base,
    row_key: `${base.farm_id}:${c.id}`,
    is_character: true,
    character_id: c.id,
    character_position: c.position,
    character_name: c.name,
    character_count: n,
    name: characterLabel(c, base.name),
    ch_level: c.ch_level != null ? c.ch_level : base.ch_level,
    ...times,
    recovery_count_today: recoveries,
    ...resourceColumns(snap),
  };
}

// --- Character rows -----------------------------------------------------------------------

// Today's recoveries of one farm, counted per character (by who was active at the time).
function recoveryCountsByCharacter(s, d, farmId) {
  const counts = new Map();
  for (const r of d.recoveriesToday.get(farmId) || []) {
    const at = s.characterAtTime.get(farmId, r.occurred_at);
    const owner = at ? at.character_id : null;
    counts.set(owner, (counts.get(owner) || 0) + 1);
  }
  return counts;
}

// One farm row becomes N character rows for a merged account (N = its characters
// rows), else stays a single account-level row. The character's own CH (the two
// cities differ) overrides the account-level ch_level. Each character shows its own share of
// the visits (characterShares); uptime and success counts stay shared, as a visit
// (farm_runs) covers both characters.
function expandCharacters(s, d, base) {
  const chars = d.charactersOf.get(base.farm_id) || [];
  if (!chars.length) return [base];
  const n = chars.length;
  const ownTimes = (characterId) => {
    const recent = d.sharesOf.get(characterId) || [];
    return characterTimes(
      base,
      n,
      recent,
      recent.length ? recent[recent.length - 1] : lastShare(s, characterId),
    );
  };
  const recoveryCounts = recoveryCountsByCharacter(s, d, base.farm_id);
  return chars.map((c) => {
    const snap = d.charSnapshot.get(`${base.farm_id}:${c.id}`);
    return characterRow(base, c, n, snap, ownTimes(c.id), recoveryCounts.get(c.id) || 0);
  });
}

// The newest share of a character with none in the last 7 days, from its own query.
function lastShare(s, characterId) {
  const visit = s.lastVisitOfCharacter.get(characterId);
  if (!visit) return undefined;
  const shares = characterShares(s.routinesInVisit.all(visit.run_id));
  return shares.filter((r) => r.character_id === characterId).pop();
}

// --- Server summary -----------------------------------------------------------------------

function statusTally(rows) {
  const c = { running: 0, idle: 0, slow: 0, late: 0, unknown: 0 };
  for (const row of rows) c[row.status] = (c[row.status] || 0) + 1;
  return c;
}

// Fleet-wide rotation pace — always computed across every active farm regardless
// of the current request's player/farm filter. Each farm's own turn-gap (median
// time between ITS OWN consecutive run starts) already reflects the real observed
// rotation rate, so the fleet number is just an aggregate of those. In ms, or null.
function fleetCycles(activeCalcs, now) {
  const usualGaps = activeCalcs.map((c) => c.turnGapMedian).filter((v) => v != null);
  const oneDayAgo = now - 24 * HOUR_MS;
  const recentGapValues = [];
  for (const c of activeCalcs) {
    for (const g of c.turnGaps) {
      if (g.atTs >= oneDayAgo) recentGapValues.push(g.gapMs);
    }
  }
  return {
    usualMs: usualGaps.length ? median(usualGaps) : null,
    currentMs: recentGapValues.length ? median(recentGapValues) : null,
  };
}

// Per-tab cycles (docs/Tab_Cycle_Plan.md). With tabs known, the Status card's single
// "Server cycle" is the main tab's (owner, 2026-12-11), since one figure across tabs
// mixes a ~5 h tab with a ~30 h one; without tab data it stays fleet-wide.
function serverCycle(mainTab, fleet) {
  const fromTab = mainTab && (mainTab.current_cycle_minutes != null || mainTab.usual_cycle_minutes != null);
  const minutes = (ms) => (ms != null ? Math.round(ms / 60000) : null);
  return {
    usual_server_cycle_minutes: fromTab ? mainTab.usual_cycle_minutes : minutes(fleet.usualMs),
    current_server_cycle_minutes: fromTab ? mainTab.current_cycle_minutes : minutes(fleet.currentMs),
    server_cycle_tab: fromTab ? mainTab.name : null,
  };
}

// Farm Status counts characters (docs/Characters.md): a two-character farm counts twice,
// and both its characters share the farm's status. The accounts behind them are counted too.
function statusCounts(allFarmRows, allRows, summaryIds) {
  const activatedRows = allFarmRows.filter(
    (row) => row.active && (!summaryIds || summaryIds.has(row.farm_id)),
  );
  const activatedIds = new Set(activatedRows.map((row) => row.farm_id));
  const characterRows = allRows.filter((row) => activatedIds.has(row.farm_id));
  const counts = statusTally(activatedRows);
  const characterCounts = statusTally(characterRows);
  return {
    farms_total: activatedRows.length,
    farms_running: counts.running,
    farms_idle: counts.idle,
    farms_slow: counts.slow,
    farms_late: counts.late,
    characters_total: characterRows.length,
    characters_running: characterCounts.running,
    characters_idle: characterCounts.idle,
    characters_slow: characterCounts.slow,
    characters_late: characterCounts.late,
  };
}

function buildServerSummary(s, req, now, { statusOf, mainTab, statusCountsOf }) {
  const server = s.mostRecentServer.get();
  const activeSessions = s.activeSessions.get().n;
  const fleet = fleetCycles(
    s.activeFarmIds.all().map((row) => statusOf.get(row.id)),
    now,
  );
  return {
    bot_running: !!(server && server.bot_running),
    active_sessions: activeSessions,
    ...statusCountsOf,
    ...serverCycle(mainTab, fleet),
    watchdog: req.scope.isOperator ? readWatchdogStatus(now) : null,
    last_ingest_at: server ? server.last_ingest_at : null,
  };
}

// The top bar's Tabs filter narrows the card to the chosen tabs (the Status card stays
// server-wide, like Players/Farms).
function filterTabs(req, allTabs) {
  const tabsFilter = req.scope.isOperator ? [].concat(req.query.tabs ?? []).map(String) : [];
  return tabsFilter.length ? allTabs.filter((t) => tabsFilter.includes(t.name)) : allTabs;
}

// --- Route --------------------------------------------------------------------------------

function buildOverviewRouter(db) {
  const router = express.Router();
  const { computeForFarms } = buildStatusCalculator(db);
  const tabSummary = buildTabSummary(db);
  const s = { ...farmStatements(db), ...characterStatements(db) };

  router.get('/overview', (req, res) => {
    const now = Date.now();
    const allFarms = s.farmsForOperator.all();
    // Table rows honour the players[]/farms[] query params (same shared filter as
    // resources/actions/timing) AND player scope. The server_summary below stays
    // global for operators (server-wide health) but is scoped to the player's own
    // farms for player-scoped requests — a player shouldn't see fleet-wide counts.
    const filteredIds = new Set(resolveFilteredFarmIds(db, req));
    const summaryIds = req.scope.isOperator ? null : filteredIds;
    const d = loadHomeData(s, computeForFarms, allFarms, now, requestTimeZone(req));

    const allFarmRows = allFarms.map((f) => makeFarmRow(d, f));
    const allRows = allFarmRows.flatMap((base) => expandCharacters(s, d, base));
    const farm_rows = allRows.filter((row) => filteredIds.has(row.farm_id));

    const allTabs = tabSummary(now, summaryIds);
    const mainTab = allTabs.find((t) => t.farms > 0 && t.kind === 'Farms') || null;
    const server_summary = buildServerSummary(s, req, now, {
      statusOf: d.statusOf,
      mainTab,
      statusCountsOf: statusCounts(allFarmRows, allRows, summaryIds),
    });
    res.json({ server_summary, farm_rows, tab_summary: filterTabs(req, allTabs) });
  });

  return router;
}

module.exports = {
  buildOverviewRouter,
  uptimePercent,
  visitSeconds,
  visitMedians,
  characterShares,
  characterTimes,
  statusTally,
  fleetCycles,
  serverCycle,
  statusCounts,
};
