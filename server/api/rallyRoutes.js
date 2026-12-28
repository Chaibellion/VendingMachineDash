'use strict';

// GET /api/rally (and /p/:token/api/rally): the Auto Rally page and Home's Auto Rally
// card. Everything comes from rally_events (the log, rally.js), farm_runs
// (the visits) and rally_state (rally.json). A rally farm is any farm with rally lines; the
// request's players[]/farms[]/tabs[] filter and player scope apply as on the other pages.
//
//   started   own rallies started ("Rally started on …: level 16 Niflung Leader …")
//   joined    rallies the game's Auto Rally joined, summed from the count resets (each reset
//             clears the count, so a joined rally is counted once, at the reset after it)
// Both are given in total (since the first rally line held) and for the last 24 h, 12 h and 1 h.

const express = require('express');
const { resolveFilteredFarmIds } = require('./scope');

const HOUR = 60 * 60 * 1000;
const WINDOWS = { h24: 24 * HOUR, h12: 12 * HOUR, h1: HOUR };
const VISITS_SHOWN = 30;
const PROBLEMS_SHOWN = 40;

// What each problem code means, in plain words, for the page.
const PROBLEM_LABELS = {
  broken_rendering: "MuMu isn't drawing the map",
  war_not_opened: 'Tribe → War did not open',
  panel_not_opened: 'Auto Rally did not open',
  reset_missing: 'Count reset not offered',
  no_setup: 'Rally opened no setup',
  presets_out: 'Every preset is out',
  map_no_zoom: "Map didn't zoom onto the target",
  title_unread: 'Target title unreadable',
};

const IN_FARMS = `farm_id IN (SELECT value FROM json_each(?))`;

function statements(db) {
  return {
    rallyFarms: db.prepare(`
      SELECT f.id, f.name, f.active, f.instance_id FROM visible_farms f
      WHERE EXISTS (SELECT 1 FROM rally_events e WHERE e.farm_id = f.id)
      ORDER BY f.name COLLATE NOCASE`),
    counts: db.prepare(`
      SELECT
        COUNT(CASE WHEN kind = 'own_started' THEN 1 END) AS started,
        COALESCE(SUM(CASE WHEN kind = 'joined_reset' THEN joined END), 0) AS joined,
        COUNT(CASE WHEN kind = 'no_target' THEN 1 END) AS no_target,
        COUNT(CASE WHEN kind = 'own_failed' THEN 1 END) AS own_failed,
        COUNT(CASE WHEN kind = 'problem' THEN 1 END) AS problems,
        MIN(ts) AS first_ts
      FROM rally_events WHERE ${IN_FARMS} AND ts >= ? AND ts <= ?`),
    hourly: db.prepare(`
      SELECT CAST((ts - ?) / ${HOUR} AS INTEGER) AS slot,
        COUNT(CASE WHEN kind = 'own_started' THEN 1 END) AS started,
        COALESCE(SUM(CASE WHEN kind = 'joined_reset' THEN joined END), 0) AS joined
      FROM rally_events WHERE ${IN_FARMS} AND ts >= ? AND ts <= ? GROUP BY slot`),
    levels: db.prepare(`
      SELECT level, COUNT(*) AS n FROM rally_events
      WHERE ${IN_FARMS} AND kind = 'own_started' AND ts >= ? AND ts <= ? GROUP BY level ORDER BY level`),
    problemCounts: db.prepare(`
      SELECT code, COUNT(*) AS n, MAX(ts) AS last_ts FROM rally_events
      WHERE ${IN_FARMS} AND kind = 'problem' AND ts >= ? AND ts <= ? GROUP BY code ORDER BY n DESC`),
    recentProblems: db.prepare(`
      SELECT farm_id, ts, code, detail FROM rally_events
      WHERE ${IN_FARMS} AND kind = 'problem' AND ts <= ? ORDER BY ts DESC LIMIT ${PROBLEMS_SHOWN}`),
    lastOfKind: db.prepare(`
      SELECT ts, joined, cap, level, preset, detail, code, own FROM rally_events
      WHERE farm_id = ? AND kind = ? AND ts <= ? ORDER BY ts DESC LIMIT 1`),
    lastAny: db.prepare(
      `SELECT ts, kind FROM rally_events WHERE farm_id = ? AND ts <= ? ORDER BY ts DESC LIMIT 1`,
    ),
    openRun: db.prepare(
      `SELECT id, started_at, boot_seconds FROM farm_runs WHERE farm_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1`,
    ),
    visits: db.prepare(`
      SELECT id, farm_id, started_at, ended_at, duration_seconds, boot_seconds, status, abort_reason FROM farm_runs
      WHERE ${IN_FARMS} AND started_at <= ? ORDER BY started_at DESC LIMIT ${VISITS_SHOWN}`),
    inVisit: db.prepare(`
      SELECT
        COUNT(CASE WHEN kind = 'own_started' THEN 1 END) AS started,
        COALESCE(SUM(CASE WHEN kind = 'joined_reset' THEN joined END), 0) AS joined,
        COUNT(CASE WHEN kind = 'problem' THEN 1 END) AS problems
      FROM rally_events WHERE farm_id = ? AND ts >= ? AND ts <= ?`),
    visitEnd: db.prepare(`
      SELECT code, own, detail FROM rally_events
      WHERE farm_id = ? AND kind = 'visit_result' AND ts >= ? AND ts <= ? ORDER BY ts DESC LIMIT 1`),
    state: db.prepare(`SELECT * FROM rally_state WHERE farm_id = ? ORDER BY character LIMIT 1`),
    // Workers of the bot's Auto Rally tab(s); no row at all until the shipper has sent the tabs.
    tabWorkers: db.prepare(
      `SELECT SUM(CASE WHEN kind = 'Rally' THEN workers ELSE 0 END) AS workers FROM bot_tabs`,
    ),
    server: db.prepare(`SELECT bot_running FROM servers ORDER BY last_ingest_at DESC LIMIT 1`),
  };
}

// The farm's state right now:
//   rallying   in a visit and its rally routine has started
//   starting   in a visit, still booting / loading the game / checking the account
//   waiting    between visits (the bot pauses about a minute, then boots it again)
//   stopped    the bot isn't running
function farmNow(s, f, now, botRunning) {
  const run = s.openRun.get(f.id);
  const last = s.lastAny.get(f.id, now);
  let status = 'waiting';
  if (!botRunning) status = 'stopped';
  else if (run) status = last && last.ts >= run.started_at ? 'rallying' : 'starting';
  const check = s.lastOfKind.get(f.id, 'check', now);
  const own = s.lastOfKind.get(f.id, 'own_started', now);
  const state = s.state.get(f.id);
  return {
    farm_id: f.id,
    name: f.name,
    active: !!f.active,
    status,
    visit_started_at: run ? run.started_at - (run.boot_seconds ?? 0) * 1000 : null,
    last_event_at: last ? last.ts : null,
    joined_now: check ? { at: check.ts, joined: check.joined, cap: check.cap } : null,
    last_own: own ? { at: own.ts, level: own.level, target: own.detail, preset: own.preset } : null,
    infirmary:
      state && state.infirmary_pct != null
        ? { pct: state.infirmary_pct, limit_pct: state.infirmary_limit_pct, at: state.visited_at }
        : null,
    refreshes: state ? state.refreshes : null,
    last_message: state ? state.message : null,
  };
}

function windowCounts(s, ids, now) {
  const total = s.counts.get(ids, 0, now);
  const out = { since: total.first_ts };
  for (const key of ['started', 'joined', 'no_target', 'own_failed', 'problems'])
    out[key] = { total: total[key] };
  for (const [w, ms] of Object.entries(WINDOWS)) {
    const c = s.counts.get(ids, now - ms, now);
    for (const key of ['started', 'joined', 'no_target', 'own_failed', 'problems']) out[key][w] = c[key];
  }
  return out;
}

// The last 24 hours, one slot per hour, oldest first (the last slot ends now).
function hourly(s, ids, now) {
  const from = now - 24 * HOUR;
  const slots = Array.from({ length: 24 }, (_, i) => ({ start: from + i * HOUR, started: 0, joined: 0 }));
  for (const r of s.hourly.all(from, ids, from, now)) {
    const slot = slots[Math.min(23, r.slot)];
    slot.started += r.started;
    slot.joined += r.joined;
  }
  return slots;
}

// Recent visits, newest first, with what each one did. A visit's lines run from its boot to its
// close (or now, for the one under way).
function visits(s, ids, farmName, now) {
  return s.visits.all(ids, now).map((v) => {
    const from = v.started_at - (v.boot_seconds ?? 0) * 1000;
    const to = v.ended_at ?? now;
    const c = s.inVisit.get(v.farm_id, from, to);
    const end = s.visitEnd.get(v.farm_id, from, to);
    return {
      farm_id: v.farm_id,
      farm: farmName.get(v.farm_id),
      started_at: from,
      ended_at: v.ended_at,
      seconds: Math.round((to - from) / 1000),
      open: v.ended_at == null,
      status: v.status,
      abort_reason: v.abort_reason,
      started: c.started,
      joined: c.joined,
      problems: c.problems,
      result: end ? end.code : null,
      own: end ? end.own : null,
      detail: end ? end.detail : null,
    };
  });
}

function buildRallySummary(db) {
  const s = statements(db);
  // farmIds: the farms in the request's scope (null = all).
  return function rallySummary(now = Date.now(), farmIds = null) {
    const farms = s.rallyFarms.all().filter((f) => !farmIds || farmIds.has(f.id));
    const ids = JSON.stringify(farms.map((f) => f.id));
    const server = s.server.get();
    const botRunning = !!(server && server.bot_running);
    const farmName = new Map(farms.map((f) => [f.id, f.name]));
    const dayAgo = now - 24 * HOUR;
    return {
      now,
      bot_running: botRunning,
      // Off = no worker on the Auto Rally tab: Home then hides its card. Tabs unknown counts as on.
      tab_on: s.tabWorkers.get().workers !== 0,
      farms: farms.map((f) => farmNow(s, f, now, botRunning)),
      counts: windowCounts(s, ids, now),
      hourly: hourly(s, ids, now),
      levels_24h: s.levels.all(ids, dayAgo, now),
      levels_total: s.levels.all(ids, 0, now),
      problems_24h: s.problemCounts
        .all(ids, dayAgo, now)
        .map((p) => ({ ...p, label: PROBLEM_LABELS[p.code] || p.code })),
      recent_problems: s.recentProblems.all(ids, now).map((p) => ({
        ...p,
        farm: farmName.get(p.farm_id),
        label: PROBLEM_LABELS[p.code] || p.code,
      })),
      visits: visits(s, ids, farmName, now),
    };
  };
}

function buildRallyRouter(db) {
  const router = express.Router();
  const summary = buildRallySummary(db);
  router.get('/rally', (req, res) => {
    res.json(summary(Date.now(), new Set(resolveFilteredFarmIds(db, req))));
  });
  return router;
}

module.exports = { buildRallyRouter, buildRallySummary, PROBLEM_LABELS };
