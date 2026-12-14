'use strict';

// One handler per event type (eventMapper.js), each filing one timestamped Vending Machine
// entry into the tables. A handler returns an error string when the line can't be
// attributed, else null. `b` is the batch (batch.js).

const { classify, actionKeyFor, parseCityInfo } = require('./eventMapper');
const { categorize, categorizeSkip } = require('./logCategories');
const { displayNameForActionKey } = require('../../api/actionKeyNames');
const {
  redact,
  routineStartedAt,
  bootSeconds,
  logEvent,
  alert,
  farmOf,
  farmOrInstance,
  prefixFarm,
  closeRun,
  logTurnCompleted,
  closeUnfinishedRun,
  closeAllRuns,
  farmOnInstance,
  runFor,
  characterIdFor,
} = require('./batch');

const unknownFarm = (ev) => `unknown farm "${ev.farm}"`;

// --- Bot sessions -------------------------------------------------------------------------

function appStart(b, ev, serverId, ts) {
  closeAllRuns(b, ts, 'bot_restarted');
  b.state.stopLogged = false;
  b.stmt.setRunning.run(1, serverId);
  logEvent(b, serverId, null, 'session_start', 'success', `Vending Machine ${ev.version} started`, ts);
  return null;
}

function schedulerStart(b, ev, serverId, ts) {
  b.state.stopLogged = false;
  b.stmt.setRunning.run(1, serverId);
  // The worker split per tab, kept as history for the Home tab cycle card.
  for (const t of ev.tabs || []) b.stmt.insertTabWorkers.run(ts, t.tab, t.workers, t.instances);
  return null;
}

function botStop(b, ev, serverId, ts) {
  closeAllRuns(b, ts, 'bot_stopped');
  b.stmt.setRunning.run(0, serverId);
  logEvent(b, serverId, null, 'session_end', 'warning', `Vending Machine stopped farming: ${ev.reason}`, ts);
  b.state.stopLogged = true;
  return null;
}

function appStop(b, _ev, serverId, ts) {
  closeAllRuns(b, ts, 'session_ended');
  b.stmt.setRunning.run(0, serverId);
  if (!b.state.stopLogged)
    logEvent(b, serverId, null, 'session_end', 'warning', 'Vending Machine stopped', ts);
  b.state.stopLogged = true;
  return null;
}

// --- Turns --------------------------------------------------------------------------------

function turnStart(b, ev, serverId, ts) {
  const launchedAt = b.state.launchAt.get(ev.instance);
  b.state.launchAt.delete(ev.instance);
  let farmId = farmOf(b, ev.farm);
  if (!farmId) {
    // Renamed since the last profile push: the instance says which farm it is.
    farmId = b.resolver.farmByInstance(ev.instance);
    if (!farmId) return unknownFarm(ev);
    b.resolver.learnAlias(ev.farm, farmId);
  }
  b.resolver.learnInstance(ev.instance, farmId);
  b.state.restarting.delete(farmId);
  const before = farmOnInstance(b, ev.instance);
  if (before && before !== farmId) closeUnfinishedRun(b, before, serverId, ts);
  closeUnfinishedRun(b, farmId, serverId, ts);
  const run = runFor(b, farmId, serverId, ts);
  const boot = bootSeconds(launchedAt, ts);
  if (boot !== null) b.stmt.setRunBoot.run(boot, run.id);
  b.state.instanceTurn.set(ev.instance, farmId);
  b.state.lastMark.set(farmId, ts);
  return null;
}

function turnDone(b, ev, serverId, ts) {
  const farmId = farmOnInstance(b, ev.instance) || farmOrInstance(b, ev);
  if (!farmId) return ev.farm ? unknownFarm(ev) : `unknown instance ${ev.instance}`;
  b.state.instanceTurn.delete(ev.instance);
  const duration = closeRun(b, farmId, ts, null, null);
  if (duration !== null) logTurnCompleted(b, serverId, farmId, duration, ts);
  return null;
}

function turnFailed(b, ev, serverId, ts) {
  const farmId = farmOrInstance(b, ev);
  closeRun(b, farmId, ts, 'aborted', 'turn_failed');
  alert(b, serverId, farmId, 'turn_failed', `Turn on instance ${ev.instance} failed`, 'error', ts);
  return null;
}

function turnSkipped(b, ev, serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  closeRun(b, farmId, ts, 'aborted', 'stuck');
  alert(b, serverId, farmId, 'turn_skipped', `Turn skipped: still stuck after ${ev.detail}`, 'error', ts);
  return farmId ? null : unknownFarm(ev);
}

// --- Character routines -------------------------------------------------------------------

function routineStart(b, ev, serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  runFor(b, farmId, serverId, ts);
  characterIdFor(b, farmId, ev.character);
  b.state.lastMark.set(farmId, ts);
  b.state.routineStartAt.set(`${farmId}:${ev.character}`, ts);
  return null;
}

function routineDone(b, ev, _serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  if (ev.failed > 0 && b.openRun.has(farmId)) b.stmt.flagRun.run(b.openRun.get(farmId).id);
  b.state.routineDoneAt.set(farmId, ts);
  // Two-character farms: each character's own routine time, from its "routine
  // starts" line (or the bot's own minutes when that line was missed).
  const characterId = characterIdFor(b, farmId, ev.character);
  const key = `${farmId}:${ev.character}`;
  if (characterId !== null) {
    const started = routineStartedAt(b.state.routineStartAt.get(key), ts, ev.minutes);
    const run = b.openRun.get(farmId);
    const seconds = Math.round((ts - started) / 1000);
    b.stmt.insertRoutine.run(
      farmId,
      characterId,
      run ? run.id : null,
      started,
      ts,
      seconds,
      ev.total,
      ev.failed,
    );
  }
  b.state.routineStartAt.delete(key);
  return null;
}

// --- Actions and resources ----------------------------------------------------------------

function actionNotDue(b, ev, _serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  b.state.lastMark.set(farmId, ts);
  return null;
}

function recordCityLevel(b, farmId, ev, ts) {
  const city = parseCityInfo(ev.detail);
  if (!city || city.cityLevel === null) return;
  const characterId = characterIdFor(b, farmId, ev.character);
  if (characterId === null) b.stmt.setFarmCityLevel.run(city.cityLevel, ts, farmId, ts);
  else b.stmt.setCharacterCityLevel.run(city.cityLevel, ts, characterId, ts);
}

function actionResult(b, ev, serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  const run = runFor(b, farmId, serverId, ts);
  const since = b.state.lastMark.get(farmId) ?? run.startedAt;
  b.state.lastMark.set(farmId, ts);
  const key = actionKeyFor(ev.action);
  if (ev.result === 'Skipped') {
    // Decided not to run: no work to time. A few skip reasons need a person (logCategories.js).
    const skip = categorizeSkip(key, ev.detail);
    if (skip) logEvent(b, serverId, farmId, skip.type, 'warning', skip.message, ts);
    return null;
  }
  if (key === 'resources' && ev.result === 'Success') recordCityLevel(b, farmId, ev, ts);
  const seconds = Math.max(0, Math.round((ts - since) / 1000));
  const characterId = characterIdFor(b, farmId, ev.character);
  b.stmt.insertTiming.run(farmId, serverId, run.id, key, ts, seconds, characterId);
  if (ev.result === 'Failed') {
    b.stmt.flagRun.run(run.id);
    const detail = ev.detail ? ` — ${ev.detail}` : '';
    logEvent(
      b,
      serverId,
      farmId,
      'action_failed',
      'warning',
      `${displayNameForActionKey(key)} failed${detail}`,
      ts,
    );
  }
  return null;
}

function resources(b, ev, serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  const characterId = characterIdFor(b, farmId, ev.character);
  b.stmt.insertResources.run(farmId, serverId, ts, ev.food, ev.wood, ev.stone, ev.gold, characterId);
  return null;
}

function stuck(b, ev, serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  const run = b.openRun.get(farmId);
  const reason = `${ev.cause}; ${ev.recovery}`;
  b.stmt.insertRecovery.run(farmId, serverId, run ? run.id : null, ts, redact(reason));
  logEvent(b, serverId, farmId, 'recovery', 'warning', `Recovered — ${reason}`, ts);
  return null;
}

// --- Accounts -----------------------------------------------------------------------------

function accountCheck(b, ev) {
  // Farm ids are "igg-<IggId>" (shipper). For a name the farms table doesn't hold,
  // the account the bot expected decides which farm it is, and corrects an
  // instance-based guess (moving the turn under way to the right farm).
  const iggFarm = b.farmName.has(`igg-${ev.wanted}`) ? `igg-${ev.wanted}` : null;
  if (iggFarm && !b.resolver.isKnownName(ev.farm) && farmOf(b, ev.farm) !== iggFarm) {
    const guessed = farmOf(b, ev.farm);
    b.resolver.learnAlias(ev.farm, iggFarm);
    if (guessed && b.openRun.has(guessed) && !b.openRun.has(iggFarm)) {
      const run = b.openRun.get(guessed);
      b.stmt.moveRun.run(iggFarm, run.id);
      b.openRun.delete(guessed);
      b.openRun.set(iggFarm, run);
    }
  }
  // A different logged-in IGG ID is not flagged (owner, 2026-12-07): on the mik farms the
  // bot logs into another ID than the profile's, and that is expected.
  if (!farmOf(b, ev.farm)) return unknownFarm(ev);
  return null;
}

function accountUnreadable(b, ev, serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  logEvent(
    b,
    serverId,
    farmId,
    'account_unreadable',
    'warning',
    'Logged-in IGG ID unreadable; farm skipped',
    ts,
  );
  return null;
}

function otherDevice(b, ev, serverId, ts) {
  const message = 'Account in use on another device; skipped this turn';
  logEvent(b, serverId, farmOf(b, ev.farm), 'played_elsewhere', 'warning', message, ts);
  return null;
}

// --- Emulator instances -------------------------------------------------------------------

function adbConnecting(b, ev) {
  b.resolver.adbConnecting(ev.instance);
  return null;
}

function adbConnected(b, ev) {
  b.resolver.adbConnected(ev.serial);
  return null;
}

function instanceShutdown(b, ev) {
  for (const instance of ev.instances) b.resolver.instanceShutdown(instance);
  return null;
}

function instanceRestart(b, ev, serverId, ts) {
  const farmId = farmOrInstance(b, ev);
  if (farmId) b.state.restarting.add(farmId);
  logEvent(b, serverId, farmId, 'instance_restart', 'warning', `MuMu instance ${ev.instance} restarted`, ts);
  return null;
}

function instanceLaunch(b, ev, serverId, ts) {
  // A launch is a new visit, unless it is the restart of the visit under way.
  const farmId = ev.farm ? farmOf(b, ev.farm) : null;
  if (!farmId) {
    // A name renamed since the last profile push: its "farming starts" finds the farm by the
    // instance, so the boot clock is kept by instance too.
    if (ev.launching && ev.farm && !b.state.restarting.has(b.resolver.farmByInstance(ev.instance)))
      b.state.launchAt.set(ev.instance, ts);
    return null;
  }
  if (b.state.restarting.has(farmId)) b.state.restarting.delete(farmId);
  else {
    closeUnfinishedRun(b, farmId, serverId, ts);
    // The visit's boot time runs from here to its "farming starts" (turnStart), by instance.
    if (ev.launching) b.state.launchAt.set(ev.instance, ts);
  }
  return null;
}

// --- Everything else ----------------------------------------------------------------------

// Alert, warning or nothing, by logCategories.js.
function otherLine(b, serverId, entry) {
  const { ts, level, message } = entry;
  const { type, outcome } = categorize(message, level);
  if (outcome === 'ignore') return null;
  const farmId = prefixFarm(b, message) || b.resolver.resolve(message);
  // The farm column already names the farm, so the message drops its "<Farm>/<c>: " prefix.
  const text = (farmId ? message.replace(/^.+?(?:\/\d+)?: /, '') : message).slice(0, 500);
  if (outcome === 'alert') alert(b, serverId, farmId, type, text, 'error', ts);
  else logEvent(b, serverId, farmId, type, outcome, text, ts);
  return null;
}

const HANDLERS = new Map(
  Object.entries({
    appStart,
    schedulerStart,
    botStop,
    appStop,
    turnStart,
    turnDone,
    turnFailed,
    turnSkipped,
    routineStart,
    routineDone,
    actionNotDue,
    actionResult,
    resources,
    stuck,
    accountCheck,
    accountUnreadable,
    otherDevice,
    adbConnecting,
    adbConnected,
    instanceShutdown,
    instanceRestart,
    instanceLaunch,
  }),
);

// Returns an error string when the line can't be attributed, else null.
function handleEntry(b, row, entry) {
  const ev = classify(entry.message);
  const handler = HANDLERS.get(ev.type);
  return handler ? handler(b, ev, row.server_id, entry.ts) : otherLine(b, row.server_id, entry);
}

module.exports = { handleEntry };
