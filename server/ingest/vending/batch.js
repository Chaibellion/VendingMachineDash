'use strict';

// One batch of Vending Machine lines: the farms, open turns and prepared statements it works
// with, and the shared steps the entry handlers use (open/close turns, alerts, characters).
// Everything that must outlive the batch lives in `state` (index.js).

const { characterStore } = require('../../characterStore');
const { visitCharacters } = require('../../visitCharacters');
const { maskEmails } = require('../../maskEmails');
const { FarmResolver } = require('./farmResolver');
const { prepareStatements } = require('./statements');

// Some bot messages name the account's login email. Alerts and activity events can be
// shown through player links, so emails are masked there (the raw line is kept as-is
// in raw_log_lines, which only the operator can read).
const redact = maskEmails;

// A "routine starts" older than this belongs to an earlier, unfinished visit.
const ROUTINE_START_MAX_AGE_MS = 3 * 60 * 60 * 1000;

function fmtDuration(sec) {
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return s === 0 ? `${m}m` : `${m}m ${s}s`;
}

// Why the bot skipped a turn, as a short abort_reason.
function skipReason(text) {
  if (/another device/i.test(text)) return 'skipped_played_elsewhere';
  if (/IGG ID was not found|not confirmed/i.test(text)) return 'skipped_igg_id_not_found';
  if (/still stuck/i.test(text)) return 'skipped_stuck';
  return 'skipped';
}

// When a character's routine began: its own "routine starts" line if that is recent and not
// in the future, else the bot's own minutes counted back from "routine done".
function routineStartedAt(seenStart, doneAt, minutes) {
  return seenStart !== undefined && seenStart <= doneAt && doneAt - seenStart <= ROUTINE_START_MAX_AGE_MS
    ? seenStart
    : doneAt - Math.round(minutes * 60000);
}

// A launch older than this belongs to an earlier visit that never reached "farming starts".
const BOOT_MAX_MS = 10 * 60 * 1000;

// A visit's boot time in seconds: from its "Launching MuMu instance N" to its "farming starts"
// (MuMu boot, ADB connect). Null when the visit's own launch wasn't seen (the instance was
// already running, as for the second and later accounts on a multi-ID instance).
function bootSeconds(launchedAt, startedAt) {
  if (launchedAt === undefined || launchedAt > startedAt || startedAt - launchedAt > BOOT_MAX_MS) return null;
  return Math.round((startedAt - launchedAt) / 1000);
}

function createBatch(db, state) {
  const farms = db.prepare('SELECT id, name, instance_id FROM farms').all();
  const resolver = new FarmResolver(farms);
  if (state.resolver) resolver.restore(state.resolver);
  const stmt = prepareStatements(db);
  // Open turns, by farm. Reloaded every batch so a turn spanning two shipper posts
  // keeps its true start.
  const openRun = new Map(); // farm id -> { id, startedAt }
  for (const r of stmt.openRuns.all()) openRun.set(r.farm_id, { id: r.id, startedAt: r.started_at });
  return {
    db,
    state,
    stmt,
    resolver,
    openRun,
    farmName: new Map(farms.map((f) => [f.id, f.name])),
    farmInstance: new Map(farms.map((f) => [f.id, f.instance_id])),
    characters: characterStore(db),
    visits: visitCharacters(db),
    // The character the current line is about ("<Farm>/<c>: …"), so a warning or alert on a
    // farm with several says which one it was ("Tadpole 38 · Train failed — …").
    lineCharacter: null, // { farmId, character } or null; character = the slot <c>
  };
}

function withCharacter(b, farmId, message) {
  const lc = b.lineCharacter;
  if (!lc || !farmId || lc.farmId !== farmId) return message;
  const name = b.characters.nameInMessage(farmId, lc.character);
  return name === null ? message : `${name} · ${message}`;
}

function logEvent(b, serverId, farmId, type, level, message, ts) {
  b.stmt.insertLogEvent.run(serverId, farmId, type, level, redact(withCharacter(b, farmId, message)), ts, ts);
}

function alert(b, serverId, farmId, type, message, level, ts) {
  const text = redact(withCharacter(b, farmId, message));
  const { lastInsertRowid } = b.stmt.insertAlert.run(farmId, serverId, type, text, level, ts);
  b.state.lastAlertId = lastInsertRowid;
  b.state.lastAlertFarm = farmId;
}

// An alert that one unread copy per farm covers (logCategories.js `once`).
function alertOnce(b, serverId, farmId, type, message, level, ts) {
  if (b.stmt.unreadAlert.get(farmId, type)) b.state.lastAlertId = null;
  else alert(b, serverId, farmId, type, message, level, ts);
}

// An alert at most once per farm in `ms`, read or not (logCategories.js `every`). A line about an
// instance no farm is known for goes by its instance instead.
function alertEvery(b, ms, serverId, farmId, type, message, level, ts) {
  const instance = farmId ? null : message.match(/^Instance \d+:/);
  const like = instance ? `${instance[0]}%` : '%';
  if (b.stmt.recentAlert.get(farmId, type, ts - ms, like)) b.state.lastAlertId = null;
  else alert(b, serverId, farmId, type, message, level, ts);
}

function farmOf(b, name) {
  return b.resolver.farmByName(name);
}

// Instance-level lines name their farm in 1.0.x; 0.9.x lines only give the instance.
function farmOrInstance(b, ev) {
  return (ev.farm && farmOf(b, ev.farm)) || b.resolver.farmByInstance(ev.instance);
}

// The farm a line names in front ("<Farm>: …", "<Farm>/<c>: …", "<Farm>/<c> resources: …").
function prefixFarm(b, message) {
  const m = message.match(/^(.+?)(?:\/\d+)?(?:: | resources: )/);
  return m ? b.resolver.farmByName(m[1]) : null;
}

// Every visit ends here, whatever ended it.
function closeRun(b, farmId, ts, status, reason) {
  const run = b.openRun.get(farmId);
  if (!run) return null;
  const duration = Math.round((ts - run.startedAt) / 1000);
  if (status) b.stmt.closeRun.run(ts, duration, status, reason, run.id);
  else b.stmt.closeRunKeepStatus.run(ts, duration, run.id);
  b.visits.settle(run.id);
  b.openRun.delete(farmId);
  b.state.lastClosedRun = { farmId, id: run.id };
  return duration;
}

function logTurnCompleted(b, serverId, farmId, duration, ts) {
  logEvent(b, serverId, farmId, 'run_completed', 'success', `Turn completed in ${fmtDuration(duration)}`, ts);
}

// A turn with no "turn done" of its own is only found when the farm's next visit
// begins, maybe hours later. It really ended when the farm was last seen in the
// log: as completed if that last line was its "routine done" (the bot just didn't
// write "turn done"), otherwise as interrupted (paused, stopped or updated mid-turn).
function closeUnfinishedRun(b, farmId, serverId, ts) {
  const run = b.openRun.get(farmId);
  if (!run) return;
  const seen = b.state.lastSeen.get(farmId);
  const end = seen !== undefined && seen >= run.startedAt && seen <= ts ? seen : ts;
  if (b.state.routineDoneAt.get(farmId) === end) {
    const duration = closeRun(b, farmId, end, null, null);
    logTurnCompleted(b, serverId, farmId, duration, end);
  } else {
    closeRun(b, farmId, end, 'aborted', 'interrupted');
  }
}

function closeAllRuns(b, ts, reason) {
  for (const farmId of [...b.openRun.keys()]) closeRun(b, farmId, ts, 'aborted', reason);
}

// Several accounts can share one instance: the bot plays them one
// after another, swapping IGG IDs, and writes a single "turn done" at the end, under
// the instance's first account. So the farm playing on an instance is tracked: the
// next account's "farming starts" ends the previous account's visit, and "turn done"
// ends the visit of whichever account is on the instance. After a dashboard restart
// the farms table's instance numbers stand in for the lost tracking. An account whose login
// Cloudflare held up is played last, with no "farming starts" of its own (takeInstance).
function farmOnInstance(b, instance) {
  const tracked = b.state.instanceTurn.get(instance);
  if (tracked && b.openRun.has(tracked)) return tracked;
  for (const farmId of b.openRun.keys()) if (b.farmInstance.get(farmId) === instance) return farmId;
  return null;
}

// A farm starts a routine without a visit under way: it is the one on its instance now, so the
// visit of the account before it ends, and "turn done" will end this one.
function takeInstance(b, farmId, serverId, ts) {
  const instance = b.farmInstance.get(farmId) ?? null;
  if (instance === null || b.openRun.has(farmId)) return;
  const before = farmOnInstance(b, instance);
  if (before) closeUnfinishedRun(b, before, serverId, ts);
  b.state.instanceTurn.set(instance, farmId);
}

// A turn whose start we never saw (first ingest joining mid-turn) still gets a run,
// so its actions and results are not lost.
function runFor(b, farmId, serverId, ts) {
  if (!b.openRun.has(farmId)) {
    const { lastInsertRowid } = b.stmt.insertRun.run(farmId, serverId, ts);
    b.openRun.set(farmId, { id: lastInsertRowid, startedAt: ts });
  }
  return b.openRun.get(farmId);
}

// The character in the line's slot (server/characterStore.js). Every result belongs to one.
function characterIdFor(b, farmId, slot, ts) {
  return b.characters.characterFor(farmId, slot, ts);
}

module.exports = {
  createBatch,
  redact,
  fmtDuration,
  skipReason,
  routineStartedAt,
  bootSeconds,
  logEvent,
  alert,
  alertOnce,
  alertEvery,
  farmOf,
  farmOrInstance,
  prefixFarm,
  closeRun,
  logTurnCompleted,
  closeUnfinishedRun,
  closeAllRuns,
  farmOnInstance,
  takeInstance,
  runFor,
  characterIdFor,
};
