'use strict';

// Files Vending Machine's Build, Research and Training rows (POST /ingest/progress) into the
// progress_* tables (migration 014). The numbers built on them are in
// server/api/progressCalc.js.
//
// The shipper sends the bot's rows unchanged (its own column names: Character, CheckedAtUtc,
// …). Only the columns listed here are read; anything else in a row is ignored.
//
// For each row:
//   - it is matched to a dashboard farm by the "<Farm>" part of its key, through the farm
//     names and the renames the log reader has learned, and to a character by its slot "<c>"
//     (server/characterStore.js);
//   - it replaces the stored row only if the bot checked it more recently;
//   - a number that changed (CH level, a research level, troops trained) adds a
//     progress_history row, so rates and ETAs can be worked out later;
//   - research rows teach research names ("Started Food Gathering I 4→5") and max levels.

const { learnedAliases } = require('./vending');
const { characterStore } = require('../characterStore');
const { visitCharacters } = require('../visitCharacters');

const TROOPS = ['infantry', 'pikemen', 'archer', 'porter']; // the bot's Troop 0..3
const HISTORY_DAYS = 90;
// A row waits at most this long for its visit to end (its log lines may never come).
const HOLD_MAX_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// The bot writes UTC times as "2026-12-08 02:32:51.7778268" (and ISO with "Z" inside
// builder cards). Returns epoch ms, or null.
function botTime(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value;
  const m = String(value).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?Z?$/);
  const t = m
    ? Date.parse(`${m[1]}T${m[2]}.${(m[3] || '0').padEnd(3, '0').slice(0, 3)}Z`)
    : Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

// "Tadpole 27+Tadpole 37/1" -> { farmName: "Tadpole 27+Tadpole 37", c: 1 }
function splitKey(key) {
  if (typeof key !== 'string') return null;
  const i = key.lastIndexOf('/');
  if (i <= 0) return null;
  const c = Number(key.slice(i + 1));
  if (!Number.isInteger(c) || c < 0) return null;
  return { farmName: key.slice(0, i).trim(), c };
}

function parseJson(text, fallback) {
  if (typeof text !== 'string' || text === '') return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

// "Started Food Gathering IV 6→7: 65 h 25 min in total" -> "Food Gathering IV"
function researchNameFrom(result) {
  const m = typeof result === 'string' && result.match(/^Started (.+?) \d+→\d+/);
  return m ? m[1] : null;
}

// "Started 600 (Tier I): 1 h 56 min per batch" -> { size: 600, minutes: 116 }
function batchFrom(result) {
  const m =
    typeof result === 'string' &&
    result.match(/^Started ([\d,]+) \(Tier [IVX]+\): (?:(\d+) h )?(\d+) min per batch/);
  if (!m) return null;
  return { size: Number(m[1].replace(/,/g, '')), minutes: Number(m[2] || 0) * 60 + Number(m[3]) };
}

// Profile goals, trimmed to what the pages need (no speedup settings).
function trimProfile(kind, p) {
  if (kind === 'build') {
    const builders = (Array.isArray(p.Builders) ? p.Builders : [p.Builder1, p.Builder2]).filter(Boolean);
    const ch = builders.find((b) => b.IsChiefsHall);
    return {
      ch_target: ch?.ChiefsHallTarget ?? p.ChiefsHallTarget ?? null,
      builders: builders.map((b) => ({
        kind: b.Kind ?? null,
        ch_target: b.IsChiefsHall ? (b.ChiefsHallTarget ?? null) : null,
        goals: (b.Goals || []).map((g) => ({ building: g.Building, level: g.Level })),
      })),
    };
  }
  if (kind === 'research') {
    return { goals: (p.Goals || []).map((g) => ({ target: g.Target, mode: g.Mode })) };
  }
  return {
    barracks: (p.Barracks || []).map((b) => ({
      troop: typeof b.Troop === 'string' ? b.Troop.toLowerCase() : b.Troop,
      train: Boolean(b.Train),
      tier: b.Tier ?? null,
      target: b.Target ?? null,
    })),
  };
}

// --- Prepared statements ------------------------------------------------------------------

function profileStatements(db) {
  return {
    farms: db.prepare('SELECT id, name, research_profile FROM farms'),
    bumpLastIngest: db.prepare('UPDATE servers SET last_ingest_at = ? WHERE id = ?'),

    upsertProfile: db.prepare(`
      INSERT INTO progress_profiles (kind, name, is_default, goals_json, updated_at)
      VALUES (@kind, @name, @is_default, @goals_json, @updated_at)
      ON CONFLICT(kind, name) DO UPDATE SET
        is_default = excluded.is_default, goals_json = excluded.goals_json, updated_at = excluded.updated_at`),
    profilesOf: db.prepare('SELECT name FROM progress_profiles WHERE kind = ?'),
    deleteProfile: db.prepare('DELETE FROM progress_profiles WHERE kind = ? AND name = ?'),
    researchGoals: db.prepare(
      `SELECT name, is_default, goals_json FROM progress_profiles WHERE kind = 'research'`,
    ),
  };
}

function progressRowStatements(db) {
  return {
    getBuild: db.prepare('SELECT * FROM progress_build WHERE bot_key = ?'),
    putBuild: db.prepare(`
      INSERT OR REPLACE INTO progress_build (bot_key, farm_id, character_id, checked_at, city_level,
        requirements_met_for, result, q1_building, q1_finish_at, q2_building, q2_finish_at, builders_json,
        builder_status, status_since, speedups_out_since, updated_at)
      VALUES (@bot_key, @farm_id, @character_id, @checked_at, @city_level, @requirements_met_for, @result,
        @q1_building, @q1_finish_at, @q2_building, @q2_finish_at, @builders_json, @builder_status,
        @status_since, @speedups_out_since, @updated_at)`),

    getResearch: db.prepare('SELECT * FROM progress_research WHERE bot_key = ?'),
    putResearch: db.prepare(`
      INSERT OR REPLACE INTO progress_research (bot_key, farm_id, character_id, checked_at, state, state_since,
        result, finish_at, next_check_at, goal_key, node_key, levels_json, speedups_out_since, updated_at)
      VALUES (@bot_key, @farm_id, @character_id, @checked_at, @state, @state_since, @result, @finish_at,
        @next_check_at, @goal_key, @node_key, @levels_json, @speedups_out_since, @updated_at)`),

    getTraining: db.prepare('SELECT * FROM progress_training WHERE bot_key = ? AND troop = ?'),
    putTraining: db.prepare(`
      INSERT OR REPLACE INTO progress_training (bot_key, troop, farm_id, character_id, checked_at, tier, target,
        trained, state, state_since, result, batch_size, batch_minutes, finish_at, next_check_at, updated_at)
      VALUES (@bot_key, @troop, @farm_id, @character_id, @checked_at, @tier, @target, @trained, @state,
        @state_since, @result, @batch_size, @batch_minutes, @finish_at, @next_check_at, @updated_at)`),
  };
}

function historyAndNameStatements(db) {
  return {
    history: db.prepare(`
      INSERT INTO progress_history (bot_key, farm_id, character_id, kind, subject, value, at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`),
    // The last value recorded for a character, whatever the bot key.
    lastValue: db
      .prepare(
        `SELECT value FROM progress_history WHERE farm_id = ? AND character_id = ? AND kind = ? AND subject IS ?
         ORDER BY at DESC, id DESC LIMIT 1`,
      )
      .pluck(),
    hold: db.prepare('INSERT INTO progress_held (farm_id, kind, row_json) VALUES (?, ?, ?)'),
    held: db.prepare('SELECT * FROM progress_held ORDER BY id'),
    release: db.prepare('DELETE FROM progress_held'),
    // Each value's newest old point stays: it is what the value was when the kept history begins.
    pruneHistory: db.prepare(`
      DELETE FROM progress_history AS old WHERE at < @before AND EXISTS (
        SELECT 1 FROM progress_history newer
        WHERE newer.bot_key = old.bot_key AND newer.kind = old.kind AND newer.subject IS old.subject
          AND newer.character_id IS old.character_id AND newer.at > old.at AND newer.at < @before)`),

    getName: db.prepare('SELECT * FROM research_names WHERE key = ?'),
    putName: db.prepare(`
      INSERT INTO research_names (key, name, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at
      WHERE research_names.name IS NOT excluded.name`),
    newMax: db.prepare(`
      INSERT INTO research_names (key, max_level, max_seen_on, updated_at) VALUES (?, ?, 1, ?)
      ON CONFLICT(key) DO UPDATE SET max_level = excluded.max_level, max_seen_on = 1,
        updated_at = excluded.updated_at`),
    confirmMax: db.prepare(
      'UPDATE research_names SET max_seen_on = max_seen_on + 1, updated_at = ? WHERE key = ?',
    ),
  };
}

// Rows with no farm (or no character yet) are matched again on every push: the farm may
// have arrived through /ingest/profile, or the log reader may have learned a rename since.
function rematchStatements(db) {
  const unmatchedSql = (table, at) =>
    `SELECT rowid AS id, bot_key, farm_id, character_id, ${at} AS at FROM ${table}
     WHERE farm_id IS NULL OR character_id IS NULL`;
  const rematch = [
    ['progress_build', 'checked_at'],
    ['progress_research', 'checked_at'],
    ['progress_training', 'checked_at'],
    ['progress_history', 'at'],
  ].map(([table, at]) => ({
    rows: db.prepare(unmatchedSql(table, at)),
    set: db.prepare(`UPDATE ${table} SET farm_id = ?, character_id = ? WHERE rowid = ?`),
  }));
  const countUnmatched = db.prepare(`
    SELECT COUNT(*) AS n FROM (
      SELECT bot_key FROM progress_build WHERE farm_id IS NULL
      UNION SELECT bot_key FROM progress_research WHERE farm_id IS NULL
      UNION SELECT bot_key FROM progress_training WHERE farm_id IS NULL)`);
  return { rematch, countUnmatched };
}

// --- Pure steps ---------------------------------------------------------------------------

// A bot key -> its farm and character, from the farms table and learned renames; `characterIn`
// (farm id, slot) gives the character. A row checked during a settled visit belongs to whoever
// played then (`playedAt`, visitCharacters.js), which is nobody when that isn't certain.
function makeMatcher(aliases, farms, characterIn, playedAt = () => undefined) {
  const byName = new Map();
  for (const [name, id] of aliases) byName.set(name, id);
  for (const f of farms) byName.set(f.name.toLowerCase(), f.id); // the farms table wins over an alias
  const researchProfile = new Map(farms.map((f) => [f.id, f.research_profile]));
  return {
    match(botKey, at = null) {
      const k = splitKey(botKey);
      const farmId = k ? (byName.get(k.farmName.toLowerCase()) ?? null) : null;
      const inSlot = farmId ? characterIn(farmId, k.c) : null;
      const played = inSlot !== null && at !== null ? playedAt(farmId, at) : undefined;
      return { farmId, characterId: played === undefined ? inSlot : played };
    },
    researchProfileOf: (farmId) => researchProfile.get(farmId) ?? null,
  };
}

// Max levels are learned only where the profile maxes the way to this goal: a "Rush"
// goal moves on before a research is maxed.
function profileMaxesTheWay(researchProfiles, profileName, goalKey) {
  const profile =
    researchProfiles.find((p) => p.name === profileName) || researchProfiles.find((p) => p.is_default);
  if (!profile || !goalKey) return false;
  const goals = (parseJson(profile.goals_json, {}).goals || []).filter((g) => g.target === goalKey);
  return goals.length > 0 && goals.every((g) => g.mode === 'MaxTheWay');
}

function buildRecord(row, prev, ids, checked, now) {
  const cards = parseJson(row.Builders, []);
  const status = Array.isArray(cards) ? cards.map((c) => c?.Status ?? 'Unknown').join(',') : null;
  return {
    bot_key: row.Character,
    farm_id: ids.farmId,
    character_id: ids.characterId,
    checked_at: checked,
    city_level: Number.isInteger(row.CityLevel) ? row.CityLevel : null,
    requirements_met_for: row.RequirementsMetFor ?? null,
    result: row.Result ?? null,
    q1_building: row.Queue1Building ?? null,
    q1_finish_at: botTime(row.Queue1FinishUtc),
    q2_building: row.Queue2Building ?? null,
    q2_finish_at: botTime(row.Queue2FinishUtc),
    builders_json: typeof row.Builders === 'string' ? row.Builders : null,
    builder_status: status,
    status_since: prev && prev.builder_status === status ? prev.status_since : checked,
    speedups_out_since: botTime(row.SpeedupsOutSinceUtc),
    updated_at: now,
  };
}

function researchRecord(row, prev, ids, checked, now) {
  return {
    bot_key: row.Character,
    farm_id: ids.farmId,
    character_id: ids.characterId,
    checked_at: checked,
    state: row.State,
    state_since: prev && prev.state === row.State ? prev.state_since : checked,
    result: row.Result ?? null,
    finish_at: botTime(row.FinishUtc),
    next_check_at: botTime(row.NextCheckUtc),
    goal_key: row.Goal || null,
    node_key: row.Node || null,
    levels_json: typeof row.Levels === 'string' ? row.Levels : null,
    speedups_out_since: botTime(row.SpeedupsOutSinceUtc),
    updated_at: now,
  };
}

// Research levels that changed since the stored row: [key, level] pairs.
function changedLevels(levels, prevLevels) {
  return Object.entries(levels).filter(
    ([key, value]) => Number.isInteger(value) && prevLevels[key] !== value,
  );
}

// Max level: the bot was running X, and on this visit it has moved on to another research.
// Maxing the way, it only leaves X once X is maxed, so X's level now is its max. Returns the
// node X whose level may be its max, or null (the profile check is done by the caller).
function leftResearchNode(prev, row, levels) {
  if (!prev || prev.state !== 1 || !prev.node_key || !row.Node || row.Node === prev.node_key) return null;
  return Number.isInteger(levels[prev.node_key]) ? prev.node_key : null;
}

// "Ordered, not visited yet" training rows have no check time: skip them while nothing changes.
function trainingUnchanged(prev, row, checked) {
  if (prev && checked !== null && prev.checked_at !== null && prev.checked_at >= checked) return true;
  return Boolean(
    prev &&
    checked === null &&
    prev.checked_at === null &&
    prev.state === row.State &&
    prev.trained === (row.Trained ?? 0) &&
    prev.target === (row.Target ?? null),
  );
}

function trainingRecord(row, prev, ids, troop, checked, now) {
  const batch = batchFrom(row.Result);
  return {
    bot_key: row.Character,
    troop,
    farm_id: ids.farmId,
    character_id: ids.characterId,
    checked_at: checked,
    tier: row.Tier ?? null,
    target: row.Target ?? null,
    trained: Number.isInteger(row.Trained) ? row.Trained : 0,
    state: row.State,
    state_since: prev && prev.state === row.State ? prev.state_since : (checked ?? now),
    result: row.Result ?? null,
    batch_size: batch ? batch.size : (prev?.batch_size ?? null),
    batch_minutes: batch ? batch.minutes : (prev?.batch_minutes ?? null),
    finish_at: botTime(row.FinishUtc),
    next_check_at: botTime(row.NextCheckUtc),
    updated_at: now,
  };
}

// --- One push, step by step (`p` = { stmt, m, now }) ---------------------------------------

// Profiles first: learning max levels needs the research profiles' modes.
function ingestProfiles(p, profiles) {
  let count = 0;
  for (const kind of ['build', 'research', 'training']) {
    const list = profiles?.[kind];
    if (!Array.isArray(list)) continue;
    const names = new Set();
    for (const prof of list) {
      if (!prof || typeof prof.Name !== 'string') continue;
      names.add(prof.Name);
      const goals = JSON.stringify(trimProfile(kind, prof));
      const isDefault = prof.IsDefault ? 1 : 0;
      p.stmt.upsertProfile.run({
        kind,
        name: prof.Name,
        is_default: isDefault,
        goals_json: goals,
        updated_at: p.now,
      });
      count++;
    }
    for (const { name } of p.stmt.profilesOf.all(kind)) {
      if (!names.has(name)) p.stmt.deleteProfile.run(kind, name); // removed in the bot
    }
  }
  return count;
}

// Each kind's row step returns 'invalid', 'skipped' (not newer, or nobody's), 'held' or 'stored'.
function ingestRows(rows, step) {
  const tally = { received: 0, stored: 0, invalid: 0 };
  for (const row of rows || []) {
    tally.received++;
    const outcome = step(row);
    if (outcome === 'invalid') tally.invalid++;
    else if (outcome === 'stored') tally.stored++;
  }
  return tally;
}

// The bot's CharacterProfiles: the in-game ID and name it read in each slot. Oldest first, so a
// slot's story replays in order; readings the dashboard already has change nothing.
function ingestCharacters(p, store, rows) {
  const readings = (rows || [])
    .map((row) => ({ ...splitKey(row?.Character), at: botTime(row?.ReadAtUtc), row }))
    .filter((r) => r.farmName && r.at !== null && /^\d+$/.test(r.row.GameId ?? ''))
    .sort((a, b) => a.at - b.at);
  for (const { c, at, row } of readings) {
    const { farmId } = p.m.match(row.Character);
    if (farmId) store.identify(farmId, c, row.GameId, row.Name?.trim() || null, at);
  }
  return readings.length;
}

// Whose row this is, or why it can't be stored: `outcome` 'held' while its visit isn't settled
// (visitCharacters.js), 'skipped' when it isn't certain who played. The row stored before stays then,
// so a page goes on showing the last certain one.
function placeRow(p, kind, row, checked) {
  const ids = p.m.match(row.Character, checked);
  if (ids.farmId === null || checked === null) return { ids };
  if (p.now - checked < HOLD_MAX_MS && p.visits.isUndecided(ids.farmId, checked)) {
    p.stmt.hold.run(ids.farmId, kind, JSON.stringify(row));
    return { ids, outcome: 'held' };
  }
  if (p.visits.playedAt(ids.farmId, checked) === null) return { ids, outcome: 'skipped' };
  return { ids };
}

// Whether a value belongs in the character's history. Normally `changed` (against the row stored
// before) says so; when that row was nobody's or another character's, its own last value does.
function isNews(p, prev, ids, kind, subject, value, changed) {
  if (!prev || ids.characterId === null || prev.character_id === ids.characterId) return changed;
  return p.stmt.lastValue.get(ids.farmId, ids.characterId, kind, subject) !== value;
}

function ingestBuildRow(p, row) {
  const checked = botTime(row?.CheckedAtUtc);
  if (!splitKey(row?.Character) || checked === null) return 'invalid';
  const prev = p.stmt.getBuild.get(row.Character);
  if (prev && prev.checked_at >= checked) return 'skipped';
  const { ids, outcome } = placeRow(p, 'build', row, checked);
  if (outcome) return outcome;
  const record = buildRecord(row, prev, ids, checked, p.now);
  p.stmt.putBuild.run(record);
  const cityLevel = record.city_level;
  const changed = !prev || prev.city_level !== cityLevel;
  if (cityLevel !== null && isNews(p, prev, ids, 'ch_level', null, cityLevel, changed)) {
    p.stmt.history.run(row.Character, ids.farmId, ids.characterId, 'ch_level', null, cityLevel, checked);
  }
  return 'stored';
}

function learnMax(p, key, level) {
  const row = p.stmt.getName.get(key);
  if (!row || row.max_level === null || level > row.max_level) p.stmt.newMax.run(key, level, p.now);
  else if (level === row.max_level) p.stmt.confirmMax.run(p.now, key);
}

function ingestResearchRow(p, row) {
  const checked = botTime(row?.CheckedAtUtc);
  if (!splitKey(row?.Character) || checked === null || !Number.isInteger(row.State)) return 'invalid';
  const prev = p.stmt.getResearch.get(row.Character);
  if (prev && prev.checked_at >= checked) return 'skipped';
  const { ids, outcome } = placeRow(p, 'research', row, checked);
  if (outcome) return outcome;
  const levels = parseJson(row.Levels, {});
  p.stmt.putResearch.run(researchRecord(row, prev, ids, checked, p.now));

  const prevLevels = prev ? parseJson(prev.levels_json, {}) : {};
  const sameOwner = !prev || ids.characterId === null || prev.character_id === ids.characterId;
  for (const [key, value] of changedLevels(levels, sameOwner ? prevLevels : {})) {
    if (!isNews(p, prev, ids, 'research_level', key, value, true)) continue;
    p.stmt.history.run(row.Character, ids.farmId, ids.characterId, 'research_level', key, value, checked);
  }

  // "Started Food Gathering I 4→5" names the node it started.
  const name = researchNameFrom(row.Result);
  if (name && row.Node) p.stmt.putName.run(row.Node, name, p.now);

  const left = leftResearchNode(prev, row, levels);
  if (
    left &&
    profileMaxesTheWay(p.stmt.researchGoals.all(), p.m.researchProfileOf(ids.farmId), prev.goal_key)
  ) {
    learnMax(p, left, levels[left]);
  }
  return 'stored';
}

function ingestTrainingRow(p, row) {
  const troop = TROOPS[row?.Troop];
  if (!splitKey(row?.Character) || !troop || !Number.isInteger(row.State)) return 'invalid';
  const checked = botTime(row.CheckedAtUtc);
  const prev = p.stmt.getTraining.get(row.Character, troop);
  if (trainingUnchanged(prev, row, checked)) return 'skipped';
  const { ids, outcome } = placeRow(p, 'training', row, checked);
  if (outcome) return outcome;
  const record = trainingRecord(row, prev, ids, troop, checked, p.now);
  p.stmt.putTraining.run(record);
  const changed = !prev || prev.trained !== record.trained;
  if (isNews(p, prev, ids, 'trained', troop, record.trained, changed)) {
    p.stmt.history.run(
      row.Character,
      ids.farmId,
      ids.characterId,
      'trained',
      troop,
      record.trained,
      checked ?? p.now,
    );
  }
  return 'stored';
}

const ROW_STEPS = { build: ingestBuildRow, research: ingestResearchRow, training: ingestTrainingRow };

// Rows whose visit has been settled since are filed now; the others are held again.
function releaseHeld(p) {
  const held = p.stmt.held.all();
  if (held.length) p.stmt.release.run();
  for (const { kind, row_json } of held) ROW_STEPS[kind](p, JSON.parse(row_json));
}

function rematchUnmatched(p, rematch) {
  for (const { rows, set } of rematch) {
    for (const row of rows.all()) {
      const { farmId, characterId } = p.m.match(row.bot_key, row.at);
      const changed = farmId !== row.farm_id || characterId !== row.character_id;
      if (farmId && changed) set.run(farmId, characterId, row.id);
    }
  }
}

function buildProgressIngest(db) {
  const stmt = { ...profileStatements(db), ...progressRowStatements(db), ...historyAndNameStatements(db) };
  const { rematch, countUnmatched } = rematchStatements(db);

  function ingest(serverId, body) {
    const now = Date.now();
    const store = characterStore(db);
    const visits = visitCharacters(db);
    const m = makeMatcher(learnedAliases(db), stmt.farms.all(), store.lookup, visits.playedAt);
    const p = { stmt, m, visits, now };
    const counts = {};
    counts.profiles = ingestProfiles(p, body.profiles);
    counts.characters = ingestCharacters(p, store, body.characters); // first: the rows below ask for them
    releaseHeld(p); // before the newer rows
    for (const [kind, step] of Object.entries(ROW_STEPS))
      counts[kind] = ingestRows(body[kind], (row) => step(p, row));
    rematchUnmatched(p, rematch);
    stmt.pruneHistory.run({ before: now - HISTORY_DAYS * DAY_MS });
    stmt.bumpLastIngest.run(now, serverId);
    counts.unmatched = countUnmatched.get().n;
    return counts;
  }

  return { ingest: db.transaction(ingest) };
}

module.exports = {
  buildProgressIngest,
  botTime,
  splitKey,
  batchFrom,
  researchNameFrom,
  makeMatcher,
  profileMaxesTheWay,
  changedLevels,
  leftResearchNode,
  trainingUnchanged,
};
