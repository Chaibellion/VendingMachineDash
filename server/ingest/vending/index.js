'use strict';

// Files Vending Machine log lines into the dashboard's existing tables.
//
// Runs over every not-yet-processed row in raw_log_lines, in order. A row without a
// Vending Machine timestamp belongs to the entry above it (an exception, a stack frame or
// a per-turn summary). A row that can't be attributed is still marked processed, with
// processing_error saying why, so one odd line never blocks the rows behind it.
//
// What goes where:
//   farm_runs           one row per turn: "farming starts on instance N" … "turn done";
//                       boot_seconds = its "Launching MuMu instance N" … "farming starts"
//   action_timings      one row per action that ran ("Success" or "Failed"), timed from
//                       the previous action of the same farm
//   action_results      how each action last went, skips included (server/actionResults.js)
//   resource_snapshots  "<Farm>/<c> resources: Food N Wood N Stone N Gold N"
//   characters          a farm's characters, by in-game ID (server/characterStore.js)
//   character_routines  each character's "routine starts" … "routine done"
//   characters.city_level  "city level N" from a successful resource count
//   characters.tribe       "tribe [SAGE]" / "no tribe" from the same line, and
//                       "The character on … is in no tribe" from the game's tribe screens
//   recovery_events     "<Farm>: stuck (…); recovering: …"
//   alerts / log_events which lines become an alert, a warning or a success:
//                       logCategories.js
//   servers.bot_running farming started / stopped
//   farms.device_id …   "<Farm>: game device ID …, game 1.5.180 on instance N; last logout …"
//   device_id_shares    instances sharing a device ID, with their open alert
//   pc_status           "This PC: …" at bot start (the newest one)
//   reclaim_events      "Instance N: reclaim: … MB freed"
//   unrecognised_messages  warnings and errors no rule knows, and rows with a processing_error
//
// The steps live in: batch.js (one batch's farms, open turns and shared steps),
// entryHandlers.js (one handler per event type), statements.js (the SQL).

const { parseEntry, parseExceptionHeader } = require('./lineReader');
const { createBatch, redact, skipReason, prefixFarm, alertOnce } = require('./batch');
const { categorizeSkippedTurn } = require('./logCategories');
const { handleEntry } = require('./entryHandlers');
const { classifyRally, recordRally } = require('./rally');
const { recordUnrecognised, hideNames, problemText } = require('./unrecognised');

// Mappings learned from the log stream (instance → farm, ADB port → instance), the
// per-farm action clock and a few stream flags live for the life of the process,
// keyed by database handle.
const streamState = new WeakMap();

function stateFor(db) {
  if (!streamState.has(db)) {
    streamState.set(db, {
      resolver: null,
      lastMark: new Map(),
      lastSeen: new Map(), // farm id -> time of its latest line
      routineDoneAt: new Map(), // farm id -> time of its latest "routine done"
      routineStartAt: new Map(), // "<farm id>:<character>" -> time of its "routine starts"
      restarting: new Set(), // farms whose instance is being restarted mid-turn
      instanceTurn: new Map(), // instance number -> farm id whose turn is under way on it
      launchAt: new Map(), // instance number -> time of its "Launching MuMu instance N", until "farming starts"
      newDeviceIdAt: new Map(), // instance number -> time it got a new device ID
      lastEntryAt: null, // time of the latest timestamped line
      lastAlertId: null,
      lastAlertFarm: null, // the farm of that alert
      stopLogged: false,
      botVersion: undefined, // of the latest "VendingMachine X starting"; undefined = not looked up yet
    });
  }
  return streamState.get(db);
}

// "<Farm>/<c>: …" or "<Farm>/<c> resources: …" → { name, character }, else null.
function characterPrefix(message) {
  const who = message.match(/^(.+?)\/(\d+)(?:: | resources: )/);
  return who ? { name: who[1], character: Number(who[2]) } : null;
}

// "<Farm>: skipped this turn (reason)" → { name, reason }, else null.
function parseSkippedTurn(line) {
  const skipped = line.trim().match(/^(.+?): skipped this turn(?: \((.*)\))?$/);
  return skipped ? { name: skipped[1], reason: skipped[2] || '' } : null;
}

// An untimestamped row: an exception under the previous entry, or a per-turn
// summary line. The first exception line enriches the alert just raised.
function handleContinuation(b, row) {
  // "<Farm>: skipped this turn (reason)" under the "turn done" just written: the bot gave up
  // on the visit (wrong IGG ID, still stuck, someone else logged in), so it isn't a real
  // visit and mustn't count in cycle times or success counts.
  const skipped = parseSkippedTurn(row.line);
  if (skipped) {
    const farmId = b.resolver.farmByName(skipped.name);
    const last = b.state.lastClosedRun;
    if (farmId && last && last.farmId === farmId)
      b.stmt.skipRun.run(skipReason(skipped.reason), last.id, farmId);
    const problem = farmId && b.state.lastEntryAt !== null && categorizeSkippedTurn(skipped.reason);
    if (problem) {
      b.lineCharacter = null; // the line is about the farm, whatever the entry above it was
      alertOnce(b, row.server_id, farmId, problem.type, problem.message, 'error', b.state.lastEntryAt);
      b.state.lastAlertId = null; // no exception follows this line
    }
    return;
  }
  const exception = parseExceptionHeader(row.line.trim());
  if (exception && b.state.lastAlertId !== null) {
    const said = exception.text || exception.type;
    // Player links show an alert without a farm, so it names nobody.
    const text = b.state.lastAlertFarm ? said : hideNames(b, said);
    b.stmt.appendAlert.run(redact(` — ${text}`).slice(0, 300), b.state.lastAlertId);
    b.state.lastAlertId = null;
  }
}

function processEntry(b, row, entry) {
  if (entry.level !== 'ERROR') b.state.lastAlertId = null;
  b.state.lastEntryAt = entry.ts;
  const who = characterPrefix(entry.message);
  const whoFarm = who ? b.resolver.farmByName(who.name) : null;
  b.lineCharacter = whoFarm ? { farmId: whoFarm, character: who.character } : null;
  const error = handleEntry(b, row, entry);
  // Auto Rally lines are also kept line by line (rally.js), next to their normal handling.
  const rally = classifyRally(entry.message);
  if (rally) recordRally(b, row.id, row.server_id, rally, entry.ts);
  // After handling, so a turn start can still see the farm's previous last line.
  const seen = prefixFarm(b, entry.message);
  if (seen) b.state.lastSeen.set(seen, entry.ts);
  return error;
}

function recordProblem(b, row, entry, error) {
  const ts = entry ? entry.ts : (b.state.lastEntryAt ?? Date.now());
  const level = entry ? entry.level : null;
  try {
    recordUnrecognised(b, row.server_id, {
      kind: 'farm',
      level,
      text: problemText(error),
      line: row.line,
      ts,
    });
  } catch (err) {
    console.error('Could not list an unfiled line:', err); // the error itself is kept on the row
  }
}

// Files one row and marks it processed (with its error, if any).
function processRow(b, row) {
  const entry = parseEntry(row.line);
  let error = null;
  try {
    if (entry) error = processEntry(b, row, entry);
    else handleContinuation(b, row);
  } catch (err) {
    error = `processing failed: ${err.message}`.slice(0, 300);
  }
  if (error) recordProblem(b, row, entry, error);
  b.stmt.markProcessed.run(Date.now(), error, entry ? entry.level : null, row.id);
}

function processVendingLines(db) {
  const b = createBatch(db, stateFor(db));
  const rows = b.stmt.rows.all();
  db.transaction(() => {
    for (const row of rows) processRow(b, row);
  })();
  b.state.resolver = b.resolver.snapshot();
  return { processed: rows.length };
}

// Farm renames learned from the log so far, for other readers of bot names
// (server/ingest/progress.js). Lower-cased name -> farm id.
function learnedAliases(db) {
  const saved = streamState.get(db)?.resolver;
  return saved ? new Map(saved.aliases) : new Map();
}

module.exports = { processVendingLines, learnedAliases, characterPrefix, parseSkippedTurn };
