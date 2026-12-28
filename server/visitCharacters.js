'use strict';

// Who played each part of a visit. The bot's slot usually says, but two
// slots can point to one character for a while, and the visit would then count twice for it and
// not at all for the other. So every visit is settled when it ends: no character gets two parts
// while another active one got none. Nothing is merged here and slots never change; only
// a reading of an in-game ID does that (characterStore.js).

const { characterStore } = require('./characterStore');
const { actionResults } = require('./actionResults');

// character_routines.unsure
const KNOWN = 0;
const BY_ELIMINATION = 1; // the only one(s) left, or kept because the slot said so: not certain
const UNKNOWN = 2; // more than one it could be

const PROGRESS_TABLES = [
  ['progress_build', 'checked_at'],
  ['progress_research', 'checked_at'],
  ['progress_training', 'checked_at'],
  ['progress_history', 'at'],
];

// --- Pure steps ---------------------------------------------------------------------------

// The parts of a visit, oldest first, from its finished routines and the routine starts noted
// along the way. A start followed by another one in the same slot was a retry (the game was
// restarted) and belongs to the part that came of it. Starts that never finished are a part without
// a routine. A part: { slot, characterId, routineId, endedAt, windows: [[from, to], …] }.
function visitParts(routines, starts, visitEnd, characterIn) {
  const parts = routines.map((r) => ({
    slot: r.slot,
    characterId: r.character_id,
    routineId: r.id,
    endedAt: r.ended_at,
    windows: [[r.started_at, r.ended_at]],
  }));
  const unfinished = new Map(); // slot -> windows
  starts.forEach((start, i) => {
    const window = [start.ts, i + 1 < starts.length ? starts[i + 1].ts - 1 : visitEnd];
    const done = parts.find((p) => p.slot === start.slot && p.endedAt >= start.ts);
    if (!done) unfinished.set(start.slot, [...(unfinished.get(start.slot) ?? []), window]);
    else if (starts.slice(i + 1).some((s) => s.slot === start.slot && s.ts <= done.endedAt))
      done.windows.push(window);
  });
  for (const [slot, windows] of unfinished) {
    const characterId = characterIn(slot);
    if (characterId !== null)
      parts.push({ slot, characterId, routineId: null, endedAt: windows.at(-1)[1], windows });
  }
  return parts.sort((a, b) => a.endedAt - b.endedAt);
}

// The parts of one character: one unit per slot, as a slot played again after a restart is the same
// character again. All in one slot (or slots not known, before migration 032): one unit per part.
function unitsOf(parts) {
  const slots = new Set(parts.map((p) => p.slot));
  if (slots.size < 2 || slots.has(null)) return parts.map((p) => [p]);
  return [...slots].map((slot) => parts.filter((p) => p.slot === slot));
}

// Decides who played each part: sets `characterId` and `unsure` on it.
//   activeIds  the farm's active characters, in order
//   readOf     slot -> { at, characterId } of the last in-game ID read there, or null
//   visit      { startedAt, aborted }
function assignCharacters(parts, activeIds, readOf, { startedAt = 0, aborted = false } = {}) {
  for (const p of parts) p.unsure = KNOWN;
  const played = new Set(parts.map((p) => p.characterId));
  const free = activeIds.filter((id) => !played.has(id));
  if (!free.length) return parts; // everyone played: one was simply played again

  const keepers = [];
  const displaced = [];
  for (const id of played) {
    const units = unitsOf(parts.filter((p) => p.characterId === id));
    if (units.length < 2 || !activeIds.includes(id)) continue;
    // One slot played again in a visit that was cut short: the bot never got to the other one.
    const oneSlot = units.every((u) => u[0].slot === units[0][0].slot);
    if (aborted && oneSlot) continue;
    const readAt = (unit) => readOf(unit[0].slot)?.at ?? -Infinity;
    // Its ID was read in this visit, after the slot's part before it.
    let from = startedAt;
    const sure = units.filter((unit) => {
      const read = readOf(unit[0].slot);
      const to = unit.at(-1).endedAt;
      const inTime = read !== null && read.characterId === id && read.at >= from && read.at <= to;
      if (oneSlot) from = to;
      return inTime;
    });
    const isSure = sure.length === 1; // two: one ID read for both, so one of them was misread
    const keeper = isSure ? sure[0] : units.reduce((a, b) => (readAt(b) > readAt(a) ? b : a));
    keepers.push({ unit: keeper, isSure });
    displaced.push(...units.filter((u) => u !== keeper));
  }

  if (!keepers.length) return parts;

  const certain = displaced.length === 1 && free.length === 1 && keepers[0].isSure;
  const fits = displaced.length === free.length;
  for (const { unit, isSure } of keepers) for (const p of unit) p.unsure = isSure ? KNOWN : BY_ELIMINATION;
  displaced.forEach((unit, i) => {
    for (const p of unit) {
      if (fits) p.characterId = free[i];
      p.unsure = certain ? KNOWN : fits ? BY_ELIMINATION : UNKNOWN;
    }
  });
  return parts;
}

// --- Database -----------------------------------------------------------------------------

function statements(db) {
  return {
    activeIds: db.prepare('SELECT id FROM active_characters WHERE farm_id = ? ORDER BY position').pluck(),
    // Those the farm already had at a visit: one found later can't be the one it missed.
    activeAt: db
      .prepare(
        `SELECT id FROM active_characters WHERE farm_id = ? AND COALESCE(first_seen_at, 0) <= ? ORDER BY position`,
      )
      .pluck(),
    run: db.prepare('SELECT * FROM farm_runs WHERE id = ?'),
    newestRun: db.prepare(
      'SELECT started_at, ended_at FROM farm_runs WHERE farm_id = ? ORDER BY started_at DESC, id DESC LIMIT 1',
    ),
    routines: db.prepare('SELECT * FROM character_routines WHERE run_id = ? ORDER BY ended_at, id'),
    readings: db.prepare('SELECT * FROM visit_readings WHERE run_id = ? ORDER BY ts, id'),
    addReading: db.prepare(
      'INSERT INTO visit_readings (run_id, farm_id, slot, kind, value, ts) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    dropReadings: db.prepare('DELETE FROM visit_readings WHERE run_id = ?'),
    // The character with the ID last read in a slot (not always the one the slot holds).
    slotRead: db.prepare(
      `SELECT s.read_at AS at, c.id AS characterId FROM character_slots s
       LEFT JOIN characters c ON c.farm_id = s.farm_id AND c.game_id = s.read_id
       WHERE s.farm_id = ? AND s.slot = ? AND s.read_at IS NOT NULL`,
    ),
    setRoutine: db.prepare('UPDATE character_routines SET character_id = ?, unsure = ? WHERE id = ?'),
    moveTimings: db.prepare(
      'UPDATE action_timings SET character_id = ? WHERE farm_id = ? AND run_id = ? AND ts BETWEEN ? AND ?',
    ),
    moveResources: db.prepare(
      'UPDATE resource_snapshots SET character_id = ? WHERE farm_id = ? AND ts BETWEEN ? AND ?',
    ),
    moveProgress: PROGRESS_TABLES.map(([table, at]) =>
      db.prepare(`UPDATE ${table} SET character_id = ? WHERE farm_id = ? AND ${at} BETWEEN ? AND ?`),
    ),
    // Newest reading wins; an older log line replayed later never overwrites it.
    cityLevel: db.prepare(
      `UPDATE characters SET city_level = ?, city_level_at = ?
       WHERE id = ? AND (city_level_at IS NULL OR city_level_at <= ?)`,
    ),
    tribe: db.prepare(
      `UPDATE characters SET tribe = ?, tribe_at = ? WHERE id = ? AND (tribe_at IS NULL OR tribe_at <= ?)`,
    ),
    playedAt: db.prepare(
      `SELECT character_id, started_at, unsure FROM character_routines
       WHERE farm_id = ? AND ended_at >= ? ORDER BY ended_at LIMIT 1`,
    ),
    addWindow: db.prepare(
      'INSERT INTO visit_windows (farm_id, character_id, started_at, ended_at) VALUES (?, ?, ?, ?)',
    ),
    windowAt: db.prepare(
      'SELECT character_id FROM visit_windows WHERE farm_id = ? AND ended_at >= ? AND started_at <= ? LIMIT 1',
    ),
    unsettled: db
      .prepare(
        `SELECT DISTINCT cr.run_id FROM character_routines cr JOIN farm_runs r ON r.id = cr.run_id
         WHERE cr.unsure IS NULL AND r.ended_at IS NOT NULL ORDER BY cr.run_id`,
      )
      .pluck(),
  };
}

function buildVisits(db) {
  const s = statements(db);
  const store = characterStore(db);
  const results = actionResults(db);

  function apply(kind, characterId, value, ts) {
    if (kind === 'city_level') s.cityLevel.run(Number(value), ts, characterId, ts);
    else s.tribe.run(value, ts, characterId, ts);
  }

  // Files what was recorded during a part under its character. Not certain whose it was: the time
  // it took still counts for the likely one, but its resources and progress are nobody's.
  function moveData(run, part) {
    const owner = part.unsure === UNKNOWN ? null : part.characterId;
    const certainOwner = part.unsure === KNOWN ? part.characterId : null;
    for (const [from, to] of part.windows) {
      s.moveTimings.run(owner, run.farm_id, run.id, from, to);
      s.moveResources.run(certainOwner, run.farm_id, from, to);
      for (const move of s.moveProgress) move.run(certainOwner, run.farm_id, from, to);
    }
    // The routine itself says who played; these windows have none.
    for (const [from, to] of part.windows.slice(part.routineId === null ? 0 : 1))
      s.addWindow.run(run.farm_id, certainOwner, from, to);
  }

  // Whose something held back during the visit is: whoever played that part, null when in doubt.
  function ownerOf(run, parts, { slot, ts }) {
    const inside = (p) => p.windows.some(([from, to]) => ts >= from && ts <= to);
    const part = parts.find((p) => p.slot === slot && inside(p)) ?? parts.findLast((p) => p.slot === slot);
    if (!part) return store.lookup(run.farm_id, slot);
    return part.unsure === KNOWN ? part.characterId : null;
  }

  // The CH levels, tribes and action results held back during the visit.
  function applyHeld(run, parts, readings) {
    for (const r of readings) {
      const characterId = r.kind === 'start' ? null : ownerOf(run, parts, r);
      if (characterId !== null) apply(r.kind, characterId, r.value, r.ts);
    }
    s.dropReadings.run(run.id);
    for (const r of results.held(run.id)) {
      const characterId = ownerOf(run, parts, r);
      if (characterId !== null) results.record(characterId, r.action_key, r);
    }
    results.dropHeld(run.id);
  }

  function settle(runId) {
    const run = s.run.get(runId);
    if (!run || run.ended_at === null) return;
    const readings = s.readings.all(runId);
    const starts = readings.filter((r) => r.kind === 'start');
    const lookup = (slot) => store.lookup(run.farm_id, slot);
    const parts = visitParts(s.routines.all(runId), starts, run.ended_at, lookup);
    const before = new Map(parts.map((p) => [p, p.characterId]));
    const readOf = (slot) => (slot === null ? null : (s.slotRead.get(run.farm_id, slot) ?? null));
    assignCharacters(parts, s.activeAt.all(run.farm_id, run.ended_at), readOf, {
      startedAt: run.started_at,
      aborted: run.status === 'aborted',
    });
    for (const part of parts) {
      if (part.routineId !== null) s.setRoutine.run(part.characterId, part.unsure, part.routineId);
      const moved = part.characterId !== before.get(part);
      if (moved) store.touch(part.characterId, part.endedAt);
      if (moved || part.unsure !== KNOWN) moveData(run, part);
    }
    applyHeld(run, parts, readings);
  }

  // A CH level or tribe the bot read in a slot: held until the visit ends when the farm has several
  // characters, written straight away when it can only be the one.
  function record(kind, farmId, runId, slot, value, ts) {
    if (runId !== null && s.activeIds.all(farmId).length > 1)
      s.addReading.run(runId, farmId, slot, kind, value === null ? null : String(value), ts);
    else apply(kind, store.characterFor(farmId, slot, ts), value, ts);
  }

  return {
    settle,

    routineStarted(farmId, runId, slot, ts) {
      if (s.activeIds.all(farmId).length > 1) s.addReading.run(runId, farmId, slot, 'start', null, ts);
    },
    cityLevel: (farmId, runId, slot, value, ts) => record('city_level', farmId, runId, slot, value, ts),
    tribe: (farmId, runId, slot, value, ts) => record('tribe', farmId, runId, slot, value, ts),
    // How an action went ({ result, reason, ts }), held in the same way. Never makes a character.
    actionResult(farmId, runId, slot, key, result) {
      if (s.activeIds.all(farmId).length > 1) {
        results.hold(runId, slot, key, result);
        return;
      }
      const characterId = store.lookup(farmId, slot);
      if (characterId !== null) results.record(characterId, key, result);
    },

    // Who was playing a farm at a moment of a settled visit: a character id, null when that isn't
    // certain, undefined when no settled visit covers it.
    playedAt(farmId, at) {
      const r = s.playedAt.get(farmId, at);
      if (r && r.started_at <= at && r.unsure !== null) return r.unsure === KNOWN ? r.character_id : null;
      return s.windowAt.get(farmId, at, at)?.character_id;
    },

    // Whether it is too early to say who was playing: the farm has several characters and its visit
    // at that moment hasn't ended yet, or the log lines about it haven't come in.
    isUndecided(farmId, at) {
      const run = s.newestRun.get(farmId);
      if (!run || at < run.started_at || (run.ended_at !== null && at <= run.ended_at)) return false;
      return s.activeIds.all(farmId).length > 1;
    },

    // Ended visits not settled yet: those migration 032 left, and any an older version of the
    // dashboard filed after it. Run at each start; returns how many.
    settleAll: db.transaction(() => {
      const runs = s.unsettled.all();
      for (const id of runs) settle(id);
      return runs.length;
    }),
  };
}

const built = new WeakMap();
function visitCharacters(db) {
  if (!built.has(db)) built.set(db, buildVisits(db));
  return built.get(db);
}

module.exports = { visitCharacters, visitParts, assignCharacters, KNOWN, BY_ELIMINATION, UNKNOWN };
