'use strict';

// One handler per event type (eventMapper.js), each filing one timestamped Vending Machine
// entry into the tables. A handler returns an error string when the line can't be
// attributed, else null. `b` is the batch (batch.js).

const { classify, actionKeyFor, parseCityInfo, parseTribe } = require('./eventMapper');
const { categorize, categorizeSkip } = require('./logCategories');
const { actionName } = require('../../vendingActions');
const {
  redact,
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
} = require('./batch');
const { cleanReason } = require('../../actionResults');
const { recordUnrecognised, hideNames } = require('./unrecognised');
const { classifyRally } = require('./rally');

const unknownFarm = (ev) => `unknown farm "${ev.farm}"`;

// --- Bot sessions -------------------------------------------------------------------------

function appStart(b, ev, serverId, ts) {
  closeAllRuns(b, ts, 'bot_restarted');
  b.state.stopLogged = false;
  b.state.botVersion = ev.version;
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
  takeInstance(b, farmId, serverId, ts);
  const run = runFor(b, farmId, serverId, ts);
  b.characters.touch(characterIdFor(b, farmId, ev.character, ts), ts);
  b.state.lastMark.set(farmId, ts);
  b.state.routineStartAt.set(`${farmId}:${ev.character}`, ts);
  b.visits.routineStarted(farmId, run.id, ev.character, ts);
  return null;
}

function routineDone(b, ev, _serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  if (ev.failed > 0 && b.openRun.has(farmId)) b.stmt.flagRun.run(b.openRun.get(farmId).id);
  b.state.routineDoneAt.set(farmId, ts);
  // Each character's own routine time, from its "routine starts" line (or the bot's own
  // minutes when that line was missed).
  const characterId = characterIdFor(b, farmId, ev.character, ts);
  b.characters.touch(characterId, ts);
  const key = `${farmId}:${ev.character}`;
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
    ev.character,
  );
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

const openRunId = (b, farmId) => b.openRun.get(farmId)?.id ?? null;

function recordCityLevel(b, farmId, ev, ts) {
  const city = parseCityInfo(ev.detail);
  if (!city || city.cityLevel === null) return;
  b.visits.cityLevel(farmId, openRunId(b, farmId), ev.character, city.cityLevel, ts);
}

// Kept apart from the city level: a count can read one without the other.
function recordTribe(b, farmId, ev, ts) {
  const tribe = parseTribe(ev.detail);
  if (tribe === undefined) return;
  b.visits.tribe(farmId, openRunId(b, farmId), ev.character, tribe, ts);
}

// The game's tribe screens say so too, also when the resource count leaves the tribe out.
function noTribe(b, ev, _serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  b.visits.tribe(farmId, openRunId(b, farmId), ev.character, null, ts);
  return null;
}

function actionResult(b, ev, serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  const run = runFor(b, farmId, serverId, ts);
  const since = b.state.lastMark.get(farmId) ?? run.startedAt;
  b.state.lastMark.set(farmId, ts);
  const key = actionKeyFor(ev.action);
  const result = { result: ev.result, reason: cleanReason(ev.detail), ts };
  if (ev.result === 'Skipped') {
    // Decided not to run: no work to time. A few skip reasons need a person (logCategories.js).
    const skip = categorizeSkip(key, ev.detail);
    if (skip) logEvent(b, serverId, farmId, skip.type, 'warning', skip.message, ts);
    b.visits.actionResult(farmId, run.id, ev.character, key, result);
    return null;
  }
  if (key === 'resources' && ev.result === 'Success') {
    recordCityLevel(b, farmId, ev, ts);
    recordTribe(b, farmId, ev, ts);
  }
  const seconds = Math.max(0, Math.round((ts - since) / 1000));
  const characterId = characterIdFor(b, farmId, ev.character, ts);
  b.stmt.insertTiming.run(farmId, serverId, run.id, key, ts, seconds, characterId);
  b.visits.actionResult(farmId, run.id, ev.character, key, result);
  b.stmt.countAction.run(ev.result === 'Failed' ? 1 : 0, run.id);
  if (ev.result === 'Failed') {
    b.stmt.flagRun.run(run.id);
    const detail = ev.detail ? ` — ${ev.detail}` : '';
    logEvent(b, serverId, farmId, 'action_failed', 'warning', `${actionName(key)} failed${detail}`, ts);
  }
  return null;
}

function resources(b, ev, serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return unknownFarm(ev);
  const characterId = characterIdFor(b, farmId, ev.character, ts);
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

// --- Characters ---------------------------------------------------------------------------

// "<Farm>/<c>: in-game ID 12345678 (Example Name)": who is in that slot.
function characterRead(b, ev, _serverId, ts) {
  const farmId = farmOf(b, ev.farm);
  if (farmId) b.characters.identify(farmId, ev.character, ev.gameId, ev.name, ts);
  return null;
}

// "… (the game counts 2)": only shown next to the dashboard's own count.
function starredCount(b, ev) {
  const farmId = farmOf(b, ev.farm);
  if (farmId) b.stmt.setStarredCount.run(ev.count, farmId);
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
  // A different logged-in IGG ID is not flagged: the bot can log into
  // another ID than the profile's on purpose.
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

// --- Device IDs and the PC (bot 1.1) -------------------------------------------------------

// Closes the alert about a shared device ID.
function closeDeviceShare(b, share, ts) {
  if (share.alert_id !== null) b.stmt.closeAlert.run(ts, share.alert_id);
  b.stmt.deleteDeviceShare.run(share.server_id, share.instance);
}

const shareMessage = (instance, other, deviceId) =>
  `Instance ${instance} uses the same game device ID as instance ${other} (${deviceId}): the game logs one out when both are online`;

// `instance` has another device ID now (`newId`, null when not known yet): its own alert closes.
// One that names it as the other instance closes too, unless a third instance still has the same
// ID; it then names that one, since the bot doesn't warn about every instance again.
function leaveDeviceShares(b, serverId, instance, newId, ts) {
  for (const share of b.stmt.deviceSharesOf.all(serverId, instance, instance)) {
    if (share.device_id === newId) continue;
    const third =
      share.instance === instance
        ? undefined
        : b.stmt.otherDeviceOwner.get(serverId, share.device_id, share.instance, instance);
    if (!third) {
      closeDeviceShare(b, share, ts);
      continue;
    }
    b.stmt.moveDeviceShare.run(third.instance_id, serverId, share.instance);
    const message = shareMessage(share.instance, third.instance_id, share.device_id);
    if (share.alert_id !== null) b.stmt.setAlertMessage.run(message, share.alert_id);
  }
}

function deviceInfo(b, ev, serverId, ts) {
  const farmId = farmOrInstance(b, ev);
  if (!farmId) return unknownFarm(ev);
  b.stmt.setDeviceInfo.run(ev.deviceId, ev.gameVersion, ev.lastLogout, ts, farmId, ts);
  // Another ID than a shared one: fixed without a "has a new device ID" line.
  if (ev.deviceId) leaveDeviceShares(b, serverId, ev.instance, ev.deviceId, ts);
  return null;
}

// The bot repeats this every turn, naming any one of the instances with the same ID (on 19 Dec
// 2026, 199 instances in 1,586 different pairs), so each instance gets one alert until it is fixed.
// Reading the alert doesn't bring it back.
function deviceShared(b, ev, serverId, ts) {
  const share = b.stmt.deviceShare.get(serverId, ev.instance);
  if (share && share.device_id === ev.deviceId) return null;
  if (share) closeDeviceShare(b, share, ts);
  const message = shareMessage(ev.instance, ev.other, ev.deviceId);
  alert(b, serverId, farmOrInstance(b, ev), 'device_id_shared', message, 'error', ts);
  b.stmt.insertDeviceShare.run(serverId, ev.instance, ev.other, ev.deviceId, b.state.lastAlertId, ts);
  return null;
}

function deviceNew(b, ev, serverId, ts) {
  b.stmt.clearDeviceId.run(ev.instance, ts);
  leaveDeviceShares(b, serverId, ev.instance, null, ts);
  b.state.newDeviceIdAt.set(ev.instance, ts);
  return null;
}

// A new device ID logs the account out, so the game then asks for a login: expected, not a
// problem. On 20 Dec 2026 it came 2 to 8 minutes later, rarely more.
const NEW_DEVICE_LOGIN_MS = 10 * 60 * 1000;
function isNewDeviceLogin(b, farmId, message, ts) {
  if (!/this account must log in again/.test(message)) return false;
  for (const [instance, at] of b.state.newDeviceIdAt)
    if (ts >= at && ts - at <= NEW_DEVICE_LOGIN_MS && farmOnInstance(b, instance) === farmId) return true;
  return false;
}

function pcSummary(b, ev, serverId, ts) {
  b.stmt.setPcStatus.run(serverId, ts, ev.summary);
  return null;
}

function reclaim(b, ev, serverId, ts) {
  b.stmt.insertReclaim.run(serverId, ev.instance, ts, ev.freedMb);
  return null;
}

// --- Everything else ----------------------------------------------------------------------

// An alert without a farm is shown on every player link, so its text names nobody: known names go,
// and so does whatever stands in front of the line, unless it is the instance or the program the
// line is about.
const NOT_A_NAME = /^(?:Instances?|MuMu\w*|ADB|Popup|IGG|VendingMachine)\b/;
function withoutNames(b, message) {
  const text = hideNames(b, message.replace(/: alert sent to .+$/, '')); // that names a Discord channel
  if (NOT_A_NAME.test(text)) return text;
  const farm = text.replace(/^[^:]+?(?:\/\d+| \(instance \d+\)): /, 'A farm: ');
  return farm !== text ? farm : text.replace(/^(?!a farm: ).+?: /, 'Vending Machine: ');
}

// Alert, warning or nothing, by logCategories.js.
function otherLine(b, serverId, entry) {
  const { ts, level, message } = entry;
  const { type, outcome, once, every, unknown } = categorize(message, level);
  if (unknown && !classifyRally(message))
    recordUnrecognised(b, serverId, { kind: 'message', level, text: message, line: message, ts });
  if (outcome === 'ignore') return null;
  const farmId = prefixFarm(b, message) || b.resolver.resolve(message);
  if (type === 'login' && farmId && isNewDeviceLogin(b, farmId, message, ts)) return null;
  // The farm column already names the farm, so the message drops its "<Farm>/<c>: " prefix.
  // E-mails are masked before the cut, which could otherwise leave half of one unrecognised.
  const named = farmId ? message.replace(/^.+?(?:\/\d+)?: /, '') : message;
  const text = redact(!farmId && outcome === 'alert' ? withoutNames(b, message) : named).slice(0, 500);
  if (outcome === 'alert' && every) alertEvery(b, every, serverId, farmId, type, text, 'error', ts);
  else if (outcome === 'alert') (once ? alertOnce : alert)(b, serverId, farmId, type, text, 'error', ts);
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
    noTribe,
    resources,
    stuck,
    characterRead,
    starredCount,
    accountCheck,
    accountUnreadable,
    otherDevice,
    deviceInfo,
    deviceShared,
    deviceNew,
    pcSummary,
    reclaim,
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
