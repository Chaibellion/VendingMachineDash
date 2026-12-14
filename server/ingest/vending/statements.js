'use strict';

// The prepared statements one batch of Vending Machine lines uses (batch.js), by table group.

// Alerts and activity events from the bot's log carry source "bot"; the dashboard's own
// alerts carry "dashboard" (server/api/alertsEngine.js).
const BOT_SOURCE = 'bot';

// raw_log_lines and farm_runs.
function lineAndRunStatements(db) {
  return {
    rows: db.prepare('SELECT id, server_id, line FROM raw_log_lines WHERE processed_at IS NULL ORDER BY id'),
    markProcessed: db.prepare(
      `UPDATE raw_log_lines SET processed_at = ?, processing_error = ?, level = ? WHERE id = ?`,
    ),
    openRuns: db.prepare('SELECT id, farm_id, started_at FROM farm_runs WHERE ended_at IS NULL ORDER BY id'),
    insertRun: db.prepare(
      `INSERT INTO farm_runs (farm_id, server_id, started_at, status) VALUES (?, ?, ?, 'success')`,
    ),
    closeRun: db.prepare(
      `UPDATE farm_runs SET ended_at = ?, duration_seconds = ?, status = ?, abort_reason = ? WHERE id = ?`,
    ),
    closeRunKeepStatus: db.prepare(`UPDATE farm_runs SET ended_at = ?, duration_seconds = ? WHERE id = ?`),
    skipRun: db.prepare(
      `UPDATE farm_runs SET status = 'aborted', abort_reason = ? WHERE id = ? AND farm_id = ?`,
    ),
    moveRun: db.prepare('UPDATE farm_runs SET farm_id = ? WHERE id = ?'),
    setRunBoot: db.prepare('UPDATE farm_runs SET boot_seconds = ? WHERE id = ?'),
    flagRun: db.prepare(
      `UPDATE farm_runs SET status = 'completed_with_action_failure' WHERE id = ? AND status = 'success'`,
    ),
  };
}

// What a turn produced: timings, resources, characters and their city levels and routines.
function turnResultStatements(db) {
  return {
    insertTiming: db.prepare(
      `INSERT INTO action_timings (farm_id, server_id, run_id, action_key, ts, duration_seconds, character_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
    insertResources: db.prepare(
      `INSERT INTO resource_snapshots (farm_id, server_id, ts, food, wood, stone, gold, character_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
    insertCharacter: db.prepare(
      `INSERT INTO characters (farm_id, position, name, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(farm_id, position) DO NOTHING`,
    ),
    selectCharacter: db.prepare('SELECT id FROM characters WHERE farm_id = ? AND position = ?'),
    // Newest reading wins; an older log line replayed later never overwrites it.
    setFarmCityLevel: db.prepare(
      `UPDATE farms SET city_level = ?, city_level_at = ?
       WHERE id = ? AND (city_level_at IS NULL OR city_level_at <= ?)`,
    ),
    setCharacterCityLevel: db.prepare(
      `UPDATE characters SET city_level = ?, city_level_at = ?
       WHERE id = ? AND (city_level_at IS NULL OR city_level_at <= ?)`,
    ),
    insertRoutine: db.prepare(
      `INSERT INTO character_routines
         (farm_id, character_id, run_id, started_at, ended_at, duration_seconds, actions_total, actions_failed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
  };
}

// Recoveries, alerts, activity events and the bot's running state.
function eventStatements(db) {
  return {
    insertRecovery: db.prepare(
      `INSERT INTO recovery_events (farm_id, server_id, run_id, occurred_at, reason) VALUES (?, ?, ?, ?, ?)`,
    ),
    insertAlert: db.prepare(
      `INSERT INTO alerts (farm_id, server_id, type, message, level, source, created_at)
       VALUES (?, ?, ?, ?, ?, '${BOT_SOURCE}', ?)`,
    ),
    appendAlert: db.prepare(`UPDATE alerts SET message = message || ? WHERE id = ?`),
    insertLogEvent: db.prepare(
      `INSERT INTO log_events (server_id, farm_id, source, type, level, message, ts, created_at)
       VALUES (?, ?, '${BOT_SOURCE}', ?, ?, ?, ?, ?)`,
    ),
    setRunning: db.prepare(`UPDATE servers SET bot_running = ? WHERE id = ?`),
    insertTabWorkers: db.prepare(
      `INSERT OR IGNORE INTO tab_worker_history (ts, tab, workers, instances) VALUES (?, ?, ?, ?)`,
    ),
    // Auto Rally lines (rally.js); a raw line already filed is skipped.
    insertRally: db.prepare(
      `INSERT OR IGNORE INTO rally_events
         (raw_id, server_id, farm_id, ts, kind, joined, cap, level, preset, own, code, detail)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ),
  };
}

function prepareStatements(db) {
  return { ...lineAndRunStatements(db), ...turnResultStatements(db), ...eventStatements(db) };
}

module.exports = { prepareStatements };
