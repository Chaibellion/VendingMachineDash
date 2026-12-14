'use strict';

const { characterLabel } = require('./characters');
const express = require('express');
const { resolveFilteredFarmIds } = require('./scope');
const { taxRateForChLevel, applyTax } = require('./taxRates');
const { FARM_CH_SQL, CHARACTER_CH_SQL } = require('./chLevel');

const RESOURCES = ['food', 'wood', 'stone', 'gold'];
const DAY_MS = 24 * 60 * 60 * 1000;
const PERIODS_MS = {
  '24h': DAY_MS,
  '48h': 2 * DAY_MS,
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
  '90d': 90 * DAY_MS,
};
// Chart history ranges. `all` = the full retained span.
const RANGE_MS = {
  '24h': DAY_MS,
  '48h': 2 * DAY_MS,
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
  '90d': 90 * DAY_MS,
  all: null,
};
const SERIES_TARGET_BUCKETS = 120;

// docs/reference/BotDaddy_Findings.md §3 (the previous bot) claims the "farm whatever's lowest" fallback gather
// entry has a fixed id (a656c414-2263-4f9c-b840-82e2f6ebd837) constant across
// every account. The actual captured accounts.json (server/ingest/__fixtures__)
// shows a *different* id for that same entry — the doc's specific UUID doesn't
// match direct observation, so this identifies the fallback by config shape
// instead (no "marches" key), which is what's actually distinctive about it.
function isFallbackGatherConfig(configJson) {
  if (!configJson) return false;
  const config = JSON.parse(configJson);
  return config.marches === undefined;
}

// --- Prepared statements ------------------------------------------------------------------

function farmStatements(db) {
  return {
    latestSnapshot: db.prepare(
      `SELECT ts, food, wood, stone, gold FROM resource_snapshots WHERE farm_id = ? ORDER BY ts DESC LIMIT 1`,
    ),
    earliestSnapshotSince: db.prepare(
      `SELECT ts, food, wood, stone, gold FROM resource_snapshots WHERE farm_id = ? AND ts >= ? ORDER BY ts ASC LIMIT 1`,
    ),
    earliestSnapshotEver: db.prepare(
      `SELECT ts, food, wood, stone, gold FROM resource_snapshots WHERE farm_id = ? ORDER BY ts ASC LIMIT 1`,
    ),
    farmInfo: db.prepare(`
    SELECT f.id, f.name, ${FARM_CH_SQL} AS ch_level, f.player_id, p.name as owner_name
    FROM farms f LEFT JOIN players p ON p.id = f.player_id WHERE f.id = ?
  `),
    gatherActions: db.prepare(
      `SELECT source_action_id, config_json FROM farm_actions WHERE farm_id = ? AND action_key = 'gather'`,
    ),
    botGathering: db.prepare(`SELECT gathering_json FROM farms WHERE id = ?`),
    gatherOn: db.prepare(
      `SELECT MAX(enabled) AS on_ FROM farm_actions WHERE farm_id = ? AND action_key = 'gather'`,
    ),
  };
}

function characterStatements(db) {
  return {
    // Two-character split: merged accounts report per character. A farm with no
    // characters rows (the common case) stays a single account-level row.
    charactersForFarm: db.prepare(
      // CH level: Build check, else Resource Count, else the manual entry (chLevel.js).
      `SELECT c.id, c.position, c.name, ${CHARACTER_CH_SQL} AS ch_level FROM active_characters c WHERE c.farm_id = ? ORDER BY c.position`,
    ),
    charLatestSnapshot: db.prepare(
      `SELECT ts, food, wood, stone, gold FROM resource_snapshots WHERE farm_id = ? AND character_id = ? ORDER BY ts DESC LIMIT 1`,
    ),
    charEarliestSnapshotSince: db.prepare(
      `SELECT ts, food, wood, stone, gold FROM resource_snapshots WHERE farm_id = ? AND character_id = ? AND ts >= ? ORDER BY ts ASC LIMIT 1`,
    ),
    charEarliestSnapshotEver: db.prepare(
      `SELECT ts, food, wood, stone, gold FROM resource_snapshots WHERE farm_id = ? AND character_id = ? ORDER BY ts ASC LIMIT 1`,
    ),
  };
}

// --- Chart series -------------------------------------------------------------------------

// The snapshots behind the chart. Merged accounts plot per character: each character is its
// own series entity, so a farm's two characters are summed separately instead of blending
// into one snapshot.
function seriesRows(db, s, farmIds, now) {
  const placeholders = farmIds.map(() => '?').join(',');
  const mergedIds = new Set();
  for (const farmId of farmIds) if (s.charactersForFarm.all(farmId).length) mergedIds.add(farmId);
  return db
    .prepare(
      `SELECT farm_id, character_id, ts, food, wood, stone, gold FROM resource_snapshots WHERE farm_id IN (${placeholders}) AND ts <= ? ORDER BY ts ASC`,
    )
    .all(...farmIds, now)
    .filter((row) => (mergedIds.has(row.farm_id) ? row.character_id != null : row.character_id == null));
}

// A coherent fleet total over time is NOT the sum of snapshots that happen to
// share an exact millisecond. Each farm reports on its own schedule (in practice
// ~1 row per distinct timestamp), so summing by exact `ts` just plots individual
// farms at random moments — a spiky, meaningless line. Instead, bucket the range
// into ~120 even time bins and, in each bin, sum every farm's most recent
// snapshot at or before the bin's end (carry-forward / as-of resampling).
// `rows` are oldest first; returns { food: [[ts, total], …], wood: …, … }.
function bucketSeries(rows, now, range) {
  const out = {};
  for (const r of RESOURCES) out[r] = [];
  if (rows.length === 0) return out;

  const rangeMs = range && Object.prototype.hasOwnProperty.call(RANGE_MS, range) ? RANGE_MS[range] : null;
  const cutoff = rangeMs == null ? null : now - rangeMs;
  // Don't render leading dead space before the first snapshot actually exists.
  const t0 = cutoff == null ? rows[0].ts : Math.max(cutoff, rows[0].ts);
  const span = Math.max(now - t0, 1);
  const buckets = Math.min(SERIES_TARGET_BUCKETS, Math.max(2, Math.floor(span / 60000) || 2));
  const bucketMs = span / buckets;

  const latest = new Map(); // farm_id -> its current snapshot row
  const running = { food: 0, wood: 0, stone: 0, gold: 0 };
  let ri = 0;
  for (let b = 1; b <= buckets; b++) {
    const edge = t0 + bucketMs * b;
    while (ri < rows.length && rows[ri].ts <= edge) {
      const row = rows[ri++];
      const key = row.character_id != null ? `${row.farm_id}:${row.character_id}` : row.farm_id;
      const prev = latest.get(key);
      if (prev) for (const r of RESOURCES) running[r] -= prev[r] || 0;
      latest.set(key, row);
      for (const r of RESOURCES) running[r] += row[r] || 0;
    }
    const ts = Math.round(edge);
    for (const r of RESOURCES) out[r].push([ts, running[r]]);
  }
  return out;
}

function buildSeriesPoints(db, s, farmIds, now, range) {
  if (farmIds.length === 0) return {};
  return bucketSeries(seriesRows(db, s, farmIds, now), now, range);
}

// --- Rates --------------------------------------------------------------------------------

// Per-day change between two snapshots, per resource (null where it can't be worked out).
function rateBetween(latest, earliest) {
  if (!latest || !earliest || earliest.ts >= latest.ts) {
    return { food: null, wood: null, stone: null, gold: null };
  }
  const days = (latest.ts - earliest.ts) / DAY_MS;
  const rates = {};
  for (const r of RESOURCES)
    rates[r] = latest[r] != null && earliest[r] != null ? Math.round((latest[r] - earliest[r]) / days) : null;
  return rates;
}

function rateForPeriod(s, farmId, periodMs, now) {
  const latest = s.latestSnapshot.get(farmId);
  const earliest =
    periodMs === null
      ? s.earliestSnapshotEver.get(farmId)
      : s.earliestSnapshotSince.get(farmId, now - periodMs);
  return rateBetween(latest, earliest);
}

function rateForCharacter(s, farmId, characterId, periodMs, now) {
  const latest = s.charLatestSnapshot.get(farmId, characterId);
  const earliest =
    periodMs === null
      ? s.charEarliestSnapshotEver.get(farmId, characterId)
      : s.charEarliestSnapshotSince.get(farmId, characterId, now - periodMs);
  return rateBetween(latest, earliest);
}

// Every period's rate (PERIODS_MS, then `all`), from a function of the period length.
function ratesByPeriod(rateFor) {
  const rates = {};
  for (const [label, ms] of Object.entries(PERIODS_MS)) rates[label] = rateFor(ms);
  rates.all = rateFor(null);
  return rates;
}

// --- Gathering ----------------------------------------------------------------------------

// Vending Machine's own setting, in plain words: "Gather lowest", "Gather lowest except gold",
// "Priority: Food › Wood › Stone".
function describeBotGathering(g) {
  const order = (g.resources || []).filter((r) => !(g.no_gold && /^gold$/i.test(r)));
  if (/^lowest$/i.test(g.mode)) return g.no_gold ? 'Gather lowest except gold' : 'Gather lowest';
  if (/prio/i.test(g.mode)) return `Priority: ${order.join(' › ')}`;
  return `${g.mode}${g.no_gold ? ', no gold' : ''}`;
}

// The previous bot's gather actions (still in older profile data), in plain words ("3× Food, rest: lowest"); null with none.
function describeGatherActions(rows) {
  if (rows.length === 0) return null;
  const fallback = rows.find((r) => isFallbackGatherConfig(r.config_json));
  const primary = rows.find((r) => !isFallbackGatherConfig(r.config_json)) || rows[0];
  const config = primary.config_json ? JSON.parse(primary.config_json) : {};
  let primaryLabel;
  if (config.farm_lowest) {
    primaryLabel = 'lowest';
  } else {
    const resource = RESOURCES.find((r) => config[r] === true);
    primaryLabel = resource ? resource[0].toUpperCase() + resource.slice(1) : 'unknown';
  }
  const marchesPrefix = config.marches ? `${config.marches}× ` : '';
  return fallback ? `${marchesPrefix}${primaryLabel}, rest: lowest` : `${marchesPrefix}${primaryLabel}`;
}

// Null when the bot hasn't sent its setting (older shipper).
function vendingGathering(s, farmId) {
  const row = s.botGathering.get(farmId);
  if (!row || !row.gathering_json) return null;
  if (s.gatherOn.get(farmId).on_ === 0) return 'Gather off';
  return describeBotGathering(JSON.parse(row.gathering_json));
}

function gatheringSummary(s, farmId) {
  return vendingGathering(s, farmId) || describeGatherActions(s.gatherActions.all(farmId));
}

// --- Totals and rows ----------------------------------------------------------------------

const snapshotTotals = (snap) => ({
  food: snap?.food ?? null,
  wood: snap?.wood ?? null,
  stone: snap?.stone ?? null,
  gold: snap?.gold ?? null,
});

const afterTax = (chLevel, totals) =>
  RESOURCES.reduce((acc, r) => ({ ...acc, [r]: applyTax(chLevel, totals[r]) }), {});

// What one farm counts as in the fleet / after-tax / player totals: one entity, or each
// character of a merged account (so the totals equal the sum of the displayed rows).
function farmEntities(s, f, now) {
  if (!f.chars.length) return [{ ch_level: f.info.ch_level, totals: f.totals, rate7d: f.dailyRates['7d'] }];
  return f.chars.map((c) => ({
    ch_level: c.ch_level != null ? c.ch_level : f.info.ch_level,
    totals: snapshotTotals(s.charLatestSnapshot.get(f.farmId, c.id)),
    rate7d: rateForCharacter(s, f.farmId, c.id, PERIODS_MS['7d'], now),
  }));
}

function addToFleetTotals(acc, entities) {
  for (const e of entities) {
    for (const r of RESOURCES) if (e.totals[r] != null) acc.totals[r] += e.totals[r];
    if (taxRateForChLevel(e.ch_level) === null) {
      acc.excludedFarmCount += 1;
    } else {
      for (const r of RESOURCES) {
        const after = applyTax(e.ch_level, e.totals[r]);
        if (after != null) acc.afterTaxTotals[r] += after;
      }
    }
  }
}

function addToPlayer(byPlayer, info, entities) {
  if (!byPlayer.has(info.player_id)) {
    byPlayer.set(info.player_id, {
      player_id: info.player_id,
      player_name: info.owner_name,
      farm_count: 0,
      totals: { food: 0, wood: 0, stone: 0, gold: 0 },
      daily_rates_7d: { food: 0, wood: 0, stone: 0, gold: 0 },
    });
  }
  const playerAgg = byPlayer.get(info.player_id);
  playerAgg.farm_count += 1;
  for (const e of entities) {
    for (const r of RESOURCES) {
      if (e.totals[r] != null) playerAgg.totals[r] += e.totals[r];
      if (e.rate7d[r] != null) playerAgg.daily_rates_7d[r] += e.rate7d[r];
    }
  }
}

function pushFarmRows(s, acc, f) {
  const { farmId, info } = f;
  const shared = {
    farm_id: farmId,
    row_key: farmId,
    is_character: false,
    name: info.name,
    owner_name: info.owner_name,
    ch_level: info.ch_level,
  };
  const gathering = gatheringSummary(s, farmId);
  acc.farmRows.push({ ...shared, totals: f.totals, daily_rates: f.dailyRates, gathering_summary: gathering });
  acc.afterTaxRows.push({
    ...shared,
    tax_rate: taxRateForChLevel(info.ch_level),
    after_tax: afterTax(info.ch_level, f.totals),
  });
}

function pushCharacterRows(s, acc, f, now) {
  const { farmId, info, chars } = f;
  for (const c of chars) {
    const charTotals = snapshotTotals(s.charLatestSnapshot.get(farmId, c.id));
    const charRates = ratesByPeriod((ms) => rateForCharacter(s, farmId, c.id, ms, now));
    const charChLevel = c.ch_level != null ? c.ch_level : info.ch_level;
    const shared = {
      farm_id: farmId,
      row_key: `${farmId}:${c.id}`,
      is_character: true,
      character_id: c.id,
      character_position: c.position,
      character_name: c.name,
      character_count: chars.length,
      name: characterLabel(c, info.name),
      owner_name: info.owner_name,
      ch_level: charChLevel,
    };
    const gathering = gatheringSummary(s, farmId);
    acc.farmRows.push({
      ...shared,
      totals: charTotals,
      daily_rates: charRates,
      gathering_summary: gathering,
    });
    acc.afterTaxRows.push({
      ...shared,
      tax_rate: taxRateForChLevel(charChLevel),
      after_tax: afterTax(charChLevel, charTotals),
    });
  }
}

function addFarm(s, acc, farmId, now) {
  const info = s.farmInfo.get(farmId);
  const f = {
    farmId,
    info,
    totals: snapshotTotals(s.latestSnapshot.get(farmId)),
    dailyRates: ratesByPeriod((ms) => rateForPeriod(s, farmId, ms, now)),
    chars: s.charactersForFarm.all(farmId),
  };
  const entities = farmEntities(s, f, now);
  addToFleetTotals(acc, entities);
  addToPlayer(acc.byPlayer, info, entities);
  if (f.chars.length === 0) pushFarmRows(s, acc, f);
  else pushCharacterRows(s, acc, f, now);
}

// --- Route --------------------------------------------------------------------------------

function buildResourcesRouter(db) {
  const router = express.Router();
  const s = { ...farmStatements(db), ...characterStatements(db) };

  router.get('/resources', (req, res) => {
    const now = Date.now();
    const farmIds = resolveFilteredFarmIds(db, req);
    const acc = {
      totals: { food: 0, wood: 0, stone: 0, gold: 0 },
      afterTaxTotals: { food: 0, wood: 0, stone: 0, gold: 0 },
      excludedFarmCount: 0,
      byPlayer: new Map(),
      farmRows: [],
      afterTaxRows: [],
    };
    for (const farmId of farmIds) addFarm(s, acc, farmId, now);

    const range = Object.prototype.hasOwnProperty.call(RANGE_MS, req.query.range) ? req.query.range : 'all';
    const pointsByResource = buildSeriesPoints(db, s, farmIds, now, range);
    const series = RESOURCES.map((r) => ({ resource: r, points: pointsByResource[r] || [] }));

    res.json({
      totals: acc.totals,
      after_tax_totals: { ...acc.afterTaxTotals, excluded_farm_count: acc.excludedFarmCount },
      by_player: [...acc.byPlayer.values()],
      farms: acc.farmRows,
      after_tax_farms: acc.afterTaxRows,
      series,
    });
  });

  return router;
}

module.exports = {
  buildResourcesRouter,
  bucketSeries,
  rateBetween,
  describeBotGathering,
  describeGatherActions,
};
