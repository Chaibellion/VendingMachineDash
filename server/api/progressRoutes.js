'use strict';

const { characterFields } = require('./characters');
// GET /api/progress (and /p/:token/api/progress for player links): where every character is
// up to in building, research and training. One row per
// character, with all three tabs, plus the summary cards.
// The numbers come from progressCalc.js. Honours players[]/farms[] and player scope like the
// other filterable pages.

const express = require('express');
const { resolveFilteredFarmIds } = require('./scope');
const { buildStatusCalculator } = require('./statusCalculator');
const { computeBuild, computeResearch, computeTraining } = require('./progressCalc');
const { chLevelTimes, WINDOW_DAYS, MIN_LEVEL_UPS } = require('./chLevelTimes');

const ALERT_LEVELS = new Set(['alert']);
const TAB_ACTION = { build: 'build', research: 'research', training: 'train' }; // tab -> farm action key

function buildProgressRouter(db) {
  const router = express.Router();
  const { computeForFarm } = buildStatusCalculator(db);

  const stmt = {
    farms: db.prepare(`
      SELECT f.id, f.name, f.instance_id, f.player_id, f.active, f.build_profile,
             f.research_profile, p.name AS owner_name
      FROM visible_farms f LEFT JOIN players p ON p.id = f.player_id`),
    characters: db.prepare(
      'SELECT id, farm_id, position, name, game_id, new_since FROM active_characters ORDER BY farm_id, position',
    ),
    actions: db.prepare(
      `SELECT farm_id, action_key FROM farm_actions WHERE enabled = 1 AND action_key IN ('build', 'research', 'train')`,
    ),
    profiles: db.prepare('SELECT kind, name, is_default, goals_json FROM progress_profiles'),
    names: db.prepare('SELECT key, name, max_level, max_seen_on FROM research_names'),
    build: db.prepare('SELECT * FROM progress_build WHERE farm_id IS NOT NULL'),
    // Every character whose building is on, for the time each CH level takes.
    builders: db.prepare(`
      SELECT b.farm_id, b.character_id, b.checked_at, f.build_profile
      FROM progress_build b JOIN visible_farms f ON f.id = b.farm_id AND f.active = 1
      WHERE EXISTS (SELECT 1 FROM farm_actions a WHERE a.farm_id = b.farm_id AND a.action_key = 'build' AND a.enabled = 1)`),
    research: db.prepare('SELECT * FROM progress_research WHERE farm_id IS NOT NULL'),
    training: db.prepare('SELECT * FROM progress_training WHERE farm_id IS NOT NULL'),
    history: db.prepare(
      'SELECT farm_id, character_id, kind, subject, value, at FROM progress_history WHERE farm_id IS NOT NULL ORDER BY at, id',
    ),
  };

  const charKey = (farmId, characterId) => `${farmId}#${characterId ?? 0}`;

  // Keeps the newest row per key: after a rename the bot leaves a row under the old name.
  function newestBy(rows, keyOf) {
    const out = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      const have = out.get(k);
      if (!have || (r.checked_at ?? 0) > (have.checked_at ?? 0)) out.set(k, r);
    }
    return out;
  }

  // How long each CH level takes, over all farms whatever the filter: more level-ups, better averages.
  function levelTimes(now, historyRows, targetOf) {
    const points = new Map();
    for (const h of historyRows) {
      if (h.kind !== 'ch_level') continue;
      const k = charKey(h.farm_id, h.character_id);
      if (!points.has(k)) points.set(k, []);
      points.get(k).push({ value: h.value, at: h.at });
    }
    const builders = newestBy(stmt.builders.all(), (r) => charKey(r.farm_id, r.character_id));
    const characters = [...builders]
      .filter(([k]) => points.has(k))
      .map(([k, r]) => ({ points: points.get(k), until: r.checked_at, target: targetOf(r.build_profile) }));
    return chLevelTimes(characters, now);
  }

  // Every row in the request's scope (optionally one farm only), with each row's history.
  function computeRows(req, now, onlyFarmId = null) {
    const inScope = new Set(resolveFilteredFarmIds(db, req));
    const farms = stmt.farms.all().filter((f) => inScope.has(f.id) && (!onlyFarmId || f.id === onlyFarmId));
    const farmIds = new Set(farms.map((f) => f.id));
    const mine = (r) => farmIds.has(r.farm_id);

    // Profiles: the farm's own, else the bot's default for that kind.
    const profiles = { build: new Map(), research: new Map(), training: new Map() };
    const defaults = {};
    for (const p of stmt.profiles.all()) {
      const parsed = { name: p.name, ...JSON.parse(p.goals_json) };
      profiles[p.kind]?.set(p.name, parsed);
      if (p.is_default) defaults[p.kind] = parsed;
    }
    const profileFor = (kind, name) => (name && profiles[kind].get(name)) || defaults[kind] || null;
    const names = new Map(stmt.names.all().map((n) => [n.key, n]));

    const actionsOn = new Map();
    for (const a of stmt.actions.all()) {
      if (!actionsOn.has(a.farm_id)) actionsOn.set(a.farm_id, new Set());
      actionsOn.get(a.farm_id).add(a.action_key);
    }
    const charsByFarm = new Map();
    for (const c of stmt.characters.all()) {
      if (!charsByFarm.has(c.farm_id)) charsByFarm.set(c.farm_id, []);
      charsByFarm.get(c.farm_id).push(c);
    }

    const builds = newestBy(stmt.build.all().filter(mine), (r) => charKey(r.farm_id, r.character_id));
    const researches = newestBy(stmt.research.all().filter(mine), (r) => charKey(r.farm_id, r.character_id));
    const troopRows = newestBy(
      stmt.training.all().filter(mine),
      (r) => `${charKey(r.farm_id, r.character_id)}#${r.troop}`,
    );
    const trainingByChar = new Map();
    for (const r of troopRows.values()) {
      const k = charKey(r.farm_id, r.character_id);
      if (!trainingByChar.has(k)) trainingByChar.set(k, []);
      trainingByChar.get(k).push(r);
    }

    // History: character -> kind -> subject -> points (in time order). Renamed rows already
    // point at the same character, so their history merges here.
    const historyRows = stmt.history.all();
    const chTimes = levelTimes(now, historyRows, (name) => profileFor('build', name)?.ch_target ?? null);
    const chAverages = new Map(
      chTimes.filter((l) => l.average_days !== null).map((l) => [l.level, l.average_days]),
    );
    const history = new Map();
    for (const h of historyRows) {
      if (!farmIds.has(h.farm_id)) continue;
      const k = charKey(h.farm_id, h.character_id);
      if (!history.has(k)) history.set(k, { ch_level: [], research_level: new Map(), trained: new Map() });
      const bucket = history.get(k);
      const point = { value: h.value, at: h.at };
      if (h.kind === 'ch_level') bucket.ch_level.push(point);
      else {
        const m = bucket[h.kind];
        if (!m) continue;
        if (!m.has(h.subject)) m.set(h.subject, []);
        m.get(h.subject).push(point);
      }
    }

    const order = (a, b) =>
      (a.instance_id === null) - (b.instance_id === null) ||
      (a.instance_id ?? 0) - (b.instance_id ?? 0) ||
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

    const rows = [];
    for (const f of farms.sort(order)) {
      const turnGapMs = computeForFarm(f.id, now).turnGapMedian;
      const on = actionsOn.get(f.id) || new Set();
      const chars = charsByFarm.get(f.id) || [];
      const slots = chars.length ? chars : [null];
      for (const c of slots) {
        const k = charKey(f.id, c?.id ?? null);
        const h = history.get(k) || { ch_level: [], research_level: new Map(), trained: new Map() };
        const b = builds.get(k);
        const r = researches.get(k);
        const t = trainingByChar.get(k);
        const row = {
          row_key: c ? `${f.id}:${c.id}` : f.id,
          farm_id: f.id,
          farm_name: f.name,
          name: f.name,
          character_id: null,
          character_position: null,
          character_count: 0,
          ...(c ? characterFields(c, chars, f.name, now) : {}),
          instance_id: f.instance_id,
          player_id: f.player_id,
          owner_name: f.owner_name,
          active: !!f.active,
          actions: { build: on.has('build'), research: on.has('research'), train: on.has('train') },
          build: b
            ? computeBuild(b, {
                now,
                turnGapMs,
                profile: profileFor('build', f.build_profile),
                chHistory: h.ch_level,
                chAverages,
              })
            : null,
          research: r
            ? computeResearch(r, {
                now,
                turnGapMs,
                profile: profileFor('research', f.research_profile),
                names,
                history: h.research_level,
              })
            : null,
          training: t
            ? computeTraining(t, {
                now,
                turnGapMs,
                profile: profileFor('training', null),
                history: h.trained,
              })
            : null,
        };
        // How the bot is organised: not for player links.
        if (!req.scope.isOperator) {
          for (const part of [row.build, row.research, row.training]) if (part) delete part.profile;
        }
        // Characters that need a person: an alert-level blocker on any tab.
        // Only where that action is on: a farm with build switched off keeps its old build row.
        row.needs_you = Object.entries(TAB_ACTION).some(
          ([tab, action]) => row.actions[action] && ALERT_LEVELS.has(row[tab]?.blocker?.level),
        );
        rows.push({ row, history: h });
      }
    }
    return { rows, chTimes };
  }

  // Total research levels over time, replayed from each research's own history.
  function levelsDoneSeries(researchHistory) {
    const events = [];
    for (const [key, points] of researchHistory) for (const p of points) events.push({ key, ...p });
    events.sort((a, b) => a.at - b.at);
    const current = new Map();
    const series = [];
    for (const e of events) {
      current.set(e.key, e.value);
      const value = [...current.values()].reduce((n, v) => n + v, 0);
      if (series.length && series.at(-1).at === e.at) series.at(-1).value = value;
      else series.push({ at: e.at, value });
    }
    return series;
  }

  // The list: research paths stay in the detail view, to keep the page light.
  router.get('/progress', (req, res) => {
    const now = Date.now();
    const computed = computeRows(req, now);
    const rows = computed.rows.map(({ row }) =>
      row.research ? { ...row, research: { ...row.research, path: undefined } } : row,
    );

    // Summary cards, over the rows in view whose action is on.
    const summary = {
      need_you: rows.filter((r) => r.needs_you).length,
      waiting: { builders: 0, research: 0, troops: 0 }, // idle until the bot's next visit
      blocked: { builders: 0, research: 0, troops: 0 }, // idle, and a visit alone won't fix it
      reached_goal: { build: 0, research: 0, training: 0 },
      moving_7d: { ch_levels: 0, research_levels: 0, troops_trained: 0 },
    };
    const addIdle = (what, { waiting, blocked }) => {
      summary.waiting[what] += waiting;
      summary.blocked[what] += blocked;
    };
    for (const r of rows) {
      if (r.build && r.actions.build) {
        if (!r.build.stale) addIdle('builders', r.build.idle_builders);
        if (r.build.goal_reached) summary.reached_goal.build++;
        summary.moving_7d.ch_levels += Math.max(0, r.build.levels_7d);
      }
      if (r.research && r.actions.research) {
        if (!r.research.stale && r.research.idle) summary[r.research.idle_reason].research++;
        if (r.research.goal_reached) summary.reached_goal.research++;
        summary.moving_7d.research_levels += r.research.levels_7d;
      }
      if (r.training && r.actions.train) {
        if (!r.training.stale) addIdle('troops', r.training.idle_troops);
        if (r.training.goal_reached) summary.reached_goal.training++;
        summary.moving_7d.troops_trained += r.training.trained_7d;
      }
    }

    res.json({
      generated_at: now,
      summary,
      rows,
      // Operator only: these numbers are about every farm, not one player's.
      ...(req.scope.isOperator
        ? { ch_level_times: { days: WINDOW_DAYS, min_level_ups: MIN_LEVEL_UPS, levels: computed.chTimes } }
        : {}),
    });
  });

  // One row in full, for the detail panel: the research path, plus history for the
  // sparklines (CH level, total research levels, troops trained per troop).
  router.get('/progress/row/:rowKey', (req, res) => {
    const now = Date.now();
    const farmId = String(req.params.rowKey).split(':')[0];
    const found = computeRows(req, now, farmId).rows.find(({ row }) => row.row_key === req.params.rowKey);
    if (!found) return res.status(404).json({ error: 'not found' });
    const h = found.history;
    res.json({
      generated_at: now,
      row: found.row,
      history: {
        ch_level: h.ch_level,
        research_levels_done: levelsDoneSeries(h.research_level),
        trained: Object.fromEntries(h.trained),
      },
    });
  });

  return router;
}

module.exports = { buildProgressRouter };
