'use strict';

const { characterFields } = require('./characters');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { buildStatusCalculator, median } = require('./statusCalculator');
const { resolveFilteredFarmIds, toArray } = require('./scope');
const { buildTabSummary } = require('./tabSummary');
const { FARM_CH_SQL, CHARACTER_CH_SQL } = require('./chLevel');
const { tribeFields } = require('./tribe');
const { successCount, uptimePercent } = require('./visitOutcome');
const { KNOWN, UNKNOWN } = require('../visitCharacters');

// The bot watchdog's own status file (scripts/watchdog/watchdog.js),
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
const VISIT_WINDOW_MS = 7 * 24 * HOUR_MS; // "Visit length": the median visit of the last 7 days

// --- Prepared statements ------------------------------------------------------------------

function farmStatements(db) {
  // Instance order (the bot's own account order), not alphabetical.
  // instance_id is nullable (older/never-launched accounts may not have one yet),
  // so those sort last instead of interleaving at the top under a NULL-first default.
  const FARM_ORDER = 'ORDER BY (f.instance_id IS NULL), f.instance_id, f.name COLLATE NOCASE';
  return {
    farmsForOperator: db.prepare(`
    SELECT f.id, f.name, ${FARM_CH_SQL} AS ch_level, f.tribe, f.tribe_at, f.tribe_manual, f.tab, f.bot_group, f.player_id, f.active, f.instance_id, f.starred_count, p.name as owner_name,
      f.device_id, f.game_version, f.last_logout_reason, f.device_info_at,
      (SELECT t.kind FROM bot_tabs t WHERE t.name = f.tab) AS tab_kind
    FROM visible_farms f LEFT JOIN players p ON p.id = f.player_id
    ${FARM_ORDER}
  `),
    // Hidden farms count too: their emulator logs the others out all the same.
    deviceIds: db.prepare(
      `SELECT id, instance_id, device_id FROM farms WHERE active = 1 AND device_id IS NOT NULL`,
    ),
    // Home asks a handful of grouped questions for every farm at once, not several per farm
    // and per character.
    // Visits by start time, for Uptime % and Success 12h / 24h (visitOutcome.js).
    visitsStartedSince: db.prepare(
      `SELECT farm_id, started_at, ended_at, status, abort_reason, actions_ran, actions_failed
       FROM farm_runs WHERE started_at >= ?`,
    ),
    recoveriesSince: db.prepare(
      `SELECT farm_id, occurred_at FROM recovery_events WHERE occurred_at >= ? ORDER BY farm_id, occurred_at`,
    ),
    // Was hardcoded to id='main' — a leftover from local dev testing (the shipper's
    // example config defaults serverId to "main"), which silently matched nothing
    // once a real server was registered under its own id. Picking the most recently
    // active server instead works regardless of what it's actually named.
    mostRecentServer: db.prepare(`SELECT * FROM servers ORDER BY last_ingest_at DESC LIMIT 1`),
    activeSessions: db.prepare(`SELECT COUNT(*) as n FROM farm_runs WHERE ended_at IS NULL`),
    // The Groups filter's choices, whatever the current filter; NULL = farms without a group.
    botGroups: db.prepare(
      `SELECT bot_group AS name, COUNT(*) AS farms FROM visible_farms
       GROUP BY bot_group ORDER BY (bot_group IS NULL), bot_group COLLATE NOCASE`,
    ),
    activeFarmIds: db.prepare(`SELECT id FROM visible_farms WHERE active = 1`),
    // Each farm's newest snapshot, any character: the resource columns of a one-character row
    // (the same figure as the Resources page's total for that farm).
    latestFarmSnapshots: db.prepare(`
    SELECT farm_id, food, wood, stone, gold, MAX(ts) AS ts FROM resource_snapshots GROUP BY farm_id
  `),
    // Real visits of the last 7 days (skipped turns left out), boot included: "Visit length".
    visitsSince: db.prepare(`
    SELECT farm_id, duration_seconds, boot_seconds FROM farm_runs
    WHERE status != 'aborted' AND started_at >= ? AND duration_seconds IS NOT NULL
  `),
  };
}

function characterStatements(db) {
  return {
    // One row per character. A farm the bot hasn't listed or played yet has
    // none and stays a single account-level row.
    allCharacters: db.prepare(
      // CH level: Build check, else Resource Count, else the manual entry (chLevel.js).
      `SELECT c.id, c.farm_id, c.position, c.name, c.game_id, c.new_since, ${CHARACTER_CH_SQL} AS ch_level, c.tribe, c.tribe_at, c.tribe_manual FROM active_characters c ORDER BY c.farm_id, c.position`,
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
       WHERE cr.character_id = ? AND COALESCE(cr.unsure, ${KNOWN}) <> ${UNKNOWN} AND r.ended_at IS NOT NULL
       ORDER BY cr.ended_at DESC LIMIT 1`,
    ),
  };
}

const ROUTINES_IN_VISITS = `
  SELECT cr.run_id, cr.farm_id, cr.character_id, cr.unsure, cr.ended_at AS routine_ended_at,
         r.started_at, r.ended_at, r.boot_seconds, r.status
  FROM character_routines cr JOIN farm_runs r ON r.id = cr.run_id`;
const ROUTINES_ORDER = 'AND r.ended_at IS NOT NULL ORDER BY cr.run_id, cr.ended_at, cr.id';

// Everything Home needs, for every farm at once. Uptime, successes and recoveries count back from
// now (24 or 12 hours), never from midnight.
function loadHomeData(s, computeForFarms, allFarms, now, isOperator) {
  const dayAgo = now - 24 * HOUR_MS;
  const recentVisits = s.visitsStartedSince.all(dayAgo);
  const routines = s.routinesInVisitsSince.all(now - VISIT_WINDOW_MS);
  return {
    now,
    isOperator,
    visits12h: groupBy(
      recentVisits.filter((r) => r.started_at >= now - 12 * HOUR_MS),
      'farm_id',
    ),
    visits24h: groupBy(recentVisits, 'farm_id'),
    statusOf: computeForFarms(
      allFarms.map((f) => f.id),
      now,
    ),
    recoveries24h: groupBy(s.recoveriesSince.all(dayAgo), 'farm_id'),
    charactersOf: groupBy(s.allCharacters.all(), 'farm_id'),
    charSnapshot: new Map(s.latestCharSnapshots.all().map((r) => [`${r.farm_id}:${r.character_id}`, r])),
    farmSnapshot: new Map(s.latestFarmSnapshots.all().map((r) => [r.farm_id, r])),
    visitLengths: visitLengths(s.visitsSince.all(now - VISIT_WINDOW_MS)),
    deviceSharedWith: sharedDeviceCounts(s.deviceIds.all()),
    sharesOf: groupBy(characterShares(routines), 'character_id'),
    unsureFarms: unsureFarms(routines),
  };
}

// A visit split between its characters, however many, in the order they
// played: the first from the emulator's launch to the end of its routine (boot, game load, IGG
// check, its actions), each next one from there to the end of its own routine (the switch, its
// actions), and the last one on to the visit's close. The shares add up to the whole visit.
// `rows`: routines with their visit (ROUTINES_IN_VISITS), ordered by visit, then routine end.
// Returns [{ character_id, ended_at, seconds, status }], one per character and visit (a character
// played twice in a visit gets both parts). A part that could be any of several characters'
// (UNKNOWN, visitCharacters.js) is nobody's: its time is left out.
function characterShares(rows) {
  const out = [];
  for (const [, routines] of groupBy(rows, 'run_id')) {
    const visit = routines[0];
    let from = visit.started_at - (visit.boot_seconds ?? 0) * 1000;
    const shares = new Map();
    routines.forEach((r, i) => {
      const to = i === routines.length - 1 ? visit.ended_at : r.routine_ended_at;
      if (r.unsure !== UNKNOWN) {
        const before = shares.get(r.character_id)?.seconds ?? 0;
        shares.set(r.character_id, {
          character_id: r.character_id,
          ended_at: to,
          seconds: before + Math.round((to - from) / 1000),
          status: visit.status,
        });
      }
      from = to;
    });
    out.push(...shares.values());
  }
  return out;
}

// The farms whose newest visit couldn't be split between their characters for certain -> Map farm id
// -> the characters known to have played it all the same. The others get a "?" on Home.
function unsureFarms(rows) {
  const newest = new Map();
  for (const [, routines] of groupBy(rows, 'run_id')) newest.set(routines[0].farm_id, routines);
  const out = new Map();
  for (const [farmId, routines] of newest) {
    if (!routines.some((r) => r.unsure)) continue;
    const known = routines.filter((r) => r.unsure === KNOWN).map((r) => r.character_id);
    out.set(farmId, new Set(known));
  }
  return out;
}

// A character's Last visit / Visit length / vs usual from its shares of the last 7 days (oldest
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

// A visit from the emulator's launch to its close: the turn itself
// ("farming starts" … "turn done") plus its boot (migration 021), when the visit booted its
// own emulator. Null for a visit with no length yet.
function visitSeconds(run) {
  if (!run || run.duration_seconds == null) return null;
  return run.duration_seconds + (run.boot_seconds ?? 0);
}

// Each farm's visits (boot included) -> Map farm id -> { median, count, total } in seconds. The
// median is the farm's usual visit; count and total are for the average over all visits.
function visitLengths(rows) {
  const out = new Map();
  for (const [farmId, runs] of groupBy(rows, 'farm_id')) {
    const seconds = runs.map(visitSeconds);
    out.set(farmId, {
      median: median(seconds),
      count: seconds.length,
      total: seconds.reduce((a, b) => a + b, 0),
    });
  }
  return out;
}

// How many farms on other instances have the same device ID -> Map farm id -> count (only farms
// with any). Farms on one instance share its ID by design and don't count.
function sharedDeviceCounts(rows) {
  const out = new Map();
  for (const [, farms] of groupBy(rows, 'device_id')) {
    const perInstance = groupBy(farms, 'instance_id');
    if (perInstance.size < 2) continue;
    for (const f of farms) out.set(f.id, farms.length - perInstance.get(f.instance_id).length);
  }
  return out;
}

// --- Rows (pure) --------------------------------------------------------------------------

const resourceColumns = (snap) => ({
  food: snap ? snap.food : null,
  wood: snap ? snap.wood : null,
  stone: snap ? snap.stone : null,
  gold: snap ? snap.gold : null,
});

// A farm in the Auto Rally tab stays in one long visit for 10 minutes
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
  const visits = d.visitLengths.get(f.id);
  const med = visits?.median ?? null;
  const rally = f.tab_kind === 'Rally';
  return {
    farm_id: f.id,
    instance_id: f.instance_id,
    name: f.name,
    account_name: f.name,
    owner_name: f.owner_name,
    player_id: f.player_id,
    ch_level: f.ch_level,
    ...tribeFields(f),
    // Operator only: players aren't told how the bot is organised.
    ...(d.isOperator ? { tab: f.tab, bot_group: f.bot_group } : {}),
    active: !!f.active,
    // The bot tab's kind (Farms, Rally, …): a Rally farm's long visits stay out of the
    // Status card's "Avg visit length".
    tab_kind: f.tab_kind ?? null,
    // Inactive farms are intentionally off — never show slow/late alert styling
    // for an account that isn't supposed to be running.
    status: !f.active ? 'idle' : rally ? rallyStatus(calc) : calc.status,
    last_run_ended_at: last ? last.ended_at : null,
    // "Last visit" / "Visit length" / "vs usual": whole visits, launch to close (visitSeconds).
    last_run_duration_seconds: lastSeconds,
    farm_cycle_7d_median_seconds: med,
    vs_median_seconds: lastSeconds != null && med != null ? lastSeconds - med : null,
    // The farm's whole visits, also on its character rows (the Status card's average).
    visits_7d_count: visits?.count ?? 0,
    visits_7d_seconds: visits?.total ?? 0,
    recovery_count_24h: (d.recoveries24h.get(f.id) || []).length,
    uptime_pct_24h: uptimePercent(d.visits24h.get(f.id) || []),
    success_count_12h: successCount(d.visits12h.get(f.id) || []),
    success_count_24h: successCount(d.visits24h.get(f.id) || []),
    // From the bot's line at the start of each turn (bot 1.1 on); the same for both characters.
    device_id: f.device_id,
    device_shared_with: d.deviceSharedWith.get(f.id) || 0,
    game_version: f.game_version,
    last_logout_reason: f.last_logout_reason,
    device_info_at: f.device_info_at,
    starred_count: f.starred_count,
    // Character-level fields, filled in by expandCharacters.
    is_new: false,
    visit_unsure: false,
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

function characterRow(base, fields, c, snap, times, recoveries) {
  return {
    ...base,
    ...fields,
    row_key: `${base.farm_id}:${c.id}`,
    ch_level: c.ch_level != null ? c.ch_level : base.ch_level,
    ...tribeFields(c), // its own only: a farm's characters can be in different tribes
    ...times,
    recovery_count_24h: recoveries,
    ...resourceColumns(snap),
  };
}

// --- Character rows -----------------------------------------------------------------------

// One farm's recoveries of the last 24 hours, counted per character (by who was active at the time).
function recoveryCountsByCharacter(s, d, farmId) {
  const counts = new Map();
  for (const r of d.recoveries24h.get(farmId) || []) {
    const at = s.characterAtTime.get(farmId, r.occurred_at);
    const owner = at ? at.character_id : null;
    counts.set(owner, (counts.get(owner) || 0) + 1);
  }
  return counts;
}

// One farm row becomes one row per character. The character's own CH (each has its own city)
// overrides the hand-entered one. With several, each shows its own share of the visits
// (characterShares); an only character has the whole visit. Uptime and success counts stay
// shared, as a visit (farm_runs) covers them all.
function expandCharacters(s, d, base) {
  const chars = d.charactersOf.get(base.farm_id) || [];
  if (!chars.length) return [base];
  const n = chars.length;
  const alone = n === 1;
  const ownTimes = (characterId) => {
    if (alone) return {};
    const recent = d.sharesOf.get(characterId) || [];
    return characterTimes(
      base,
      n,
      recent,
      recent.length ? recent[recent.length - 1] : lastShare(s, characterId),
    );
  };
  const recoveryCounts = alone ? null : recoveryCountsByCharacter(s, d, base.farm_id);
  return chars.map((c) => {
    const snap = d.charSnapshot.get(`${base.farm_id}:${c.id}`);
    const recoveries = alone ? base.recovery_count_24h : recoveryCounts.get(c.id) || 0;
    const fields = characterFields(c, chars, base.account_name, d.now);
    const known = d.unsureFarms.get(base.farm_id);
    const row = characterRow(base, fields, c, snap, ownTimes(c.id), recoveries);
    return { ...row, visit_unsure: !alone && known !== undefined && !known.has(c.id) };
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

// Per-tab cycles. With tabs known, the Status card's single
// "Server cycle" is the main tab's, since one figure across tabs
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

// Farm Status counts characters: a farm counts once per character, and
// they all share the farm's status. The accounts behind them are counted too.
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
  const cycle = serverCycle(mainTab, fleet);
  return {
    bot_running: !!(server && server.bot_running),
    active_sessions: activeSessions,
    ...statusCountsOf,
    ...cycle,
    server_cycle_tab: req.scope.isOperator ? cycle.server_cycle_tab : null,
    watchdog: req.scope.isOperator ? readWatchdogStatus(now) : null,
    last_ingest_at: server ? server.last_ingest_at : null,
  };
}

// The tab cycle card's tiles: none for a player link. The top bar's Tabs filter narrows them to
// the chosen tabs (the Status card stays server-wide, like Players/Farms).
function filterTabs(req, allTabs) {
  if (!req.scope.isOperator) return [];
  const tabsFilter = toArray(req.query.tabs).map(String);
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
    const { isOperator } = req.scope;
    const allFarms = s.farmsForOperator.all();
    // Table rows honour the players[]/farms[] query params (same shared filter as
    // resources/actions/timing) AND player scope. The server_summary below stays
    // global for operators (server-wide health) but is scoped to the player's own
    // farms for player-scoped requests — a player shouldn't see fleet-wide counts.
    const filteredIds = new Set(resolveFilteredFarmIds(db, req));
    const summaryIds = isOperator ? null : filteredIds;
    const d = loadHomeData(s, computeForFarms, allFarms, now, isOperator);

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
    res.json({
      server_summary,
      farm_rows,
      tab_summary: filterTabs(req, allTabs),
      // A player link's menu and Home follow the pages it shows (server/playerPages.js).
      ...(isOperator ? { bot_groups: s.botGroups.all() } : { pages: req.scope.pages }),
    });
  });

  return router;
}

module.exports = {
  buildOverviewRouter,
  visitSeconds,
  visitLengths,
  sharedDeviceCounts,
  characterShares,
  unsureFarms,
  characterTimes,
  statusTally,
  fleetCycles,
  serverCycle,
  statusCounts,
};
