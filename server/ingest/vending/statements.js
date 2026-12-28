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
      `INSERT INTO farm_runs (farm_id, server_id, started_at, status, actions_ran, actions_failed)
       VALUES (?, ?, ?, 'success', 0, 0)`,
    ),
    // One more action that ran; the first value is 1 if it failed, else 0. A visit without counts
    // (NULL, migration 031) stays without.
    countAction: db.prepare(
      'UPDATE farm_runs SET actions_ran = actions_ran + 1, actions_failed = actions_failed + ? WHERE id = ?',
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

// What a turn produced: timings, resources, characters and their city levels, tribes and routines.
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
    setStarredCount: db.prepare('UPDATE farms SET starred_count = ? WHERE id = ?'),
    insertRoutine: db.prepare(
      `INSERT INTO character_routines
         (farm_id, character_id, run_id, started_at, ended_at, duration_seconds, actions_total, actions_failed, slot)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    unreadAlert: db.prepare(
      'SELECT 1 FROM alerts WHERE farm_id IS ? AND type = ? AND acknowledged_at IS NULL LIMIT 1',
    ),
    recentAlert: db.prepare(
      'SELECT 1 FROM alerts WHERE farm_id IS ? AND type = ? AND created_at > ? AND message LIKE ? LIMIT 1',
    ),
    closeAlert: db.prepare('UPDATE alerts SET acknowledged_at = ? WHERE id = ? AND acknowledged_at IS NULL'),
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

// Messages no rule knows (unrecognised.js, migration 030).
function unrecognisedStatements(db) {
  return {
    lastBotStart: db.prepare(
      `SELECT message FROM log_events WHERE server_id = ? AND type = 'session_start' ORDER BY ts DESC LIMIT 1`,
    ),
    // The newest line decides the example and the version; an older one read later only counts.
    seenAgain: db.prepare(
      `UPDATE unrecognised_messages SET count = count + 1,
         level = CASE WHEN @ts >= last_seen THEN @level ELSE level END,
         example = CASE WHEN @ts >= last_seen THEN @example ELSE example END,
         bot_version = CASE WHEN @ts >= last_seen THEN @bot_version ELSE bot_version END,
         first_seen = MIN(first_seen, @ts), last_seen = MAX(last_seen, @ts)
       WHERE server_id = @server_id AND kind = @kind AND pattern = @pattern`,
    ),
    insertUnrecognised: db.prepare(
      `INSERT INTO unrecognised_messages
         (server_id, kind, pattern, level, example, bot_version, first_seen, last_seen)
       VALUES (@server_id, @kind, @pattern, @level, @example, @bot_version, @ts, @ts)`,
    ),
    trimUnrecognised: db.prepare(
      `DELETE FROM unrecognised_messages WHERE server_id = ? AND id NOT IN
         (SELECT id FROM unrecognised_messages WHERE server_id = ? ORDER BY last_seen DESC, id DESC LIMIT ?)`,
    ),
  };
}

// Bot 1.1 (migration 026): device IDs, the PC summary and disk space won back.
function deviceAndPcStatements(db) {
  return {
    setDeviceInfo: db.prepare(
      `UPDATE farms SET device_id = ?, game_version = ?, last_logout_reason = ?, device_info_at = ?
       WHERE id = ? AND (device_info_at IS NULL OR device_info_at <= ?)`,
    ),
    // The old ID is gone; the new one is in the next turn's line.
    clearDeviceId: db.prepare(
      `UPDATE farms SET device_id = NULL WHERE instance_id = ? AND (device_info_at IS NULL OR device_info_at <= ?)`,
    ),
    deviceShare: db.prepare('SELECT * FROM device_id_shares WHERE server_id = ? AND instance = ?'),
    deviceSharesOf: db.prepare(
      'SELECT * FROM device_id_shares WHERE server_id = ? AND (instance = ? OR other_instance = ?)',
    ),
    // Another instance whose farm still has the ID, besides the two given.
    otherDeviceOwner: db.prepare(
      `SELECT instance_id FROM farms
       WHERE server_id = ? AND active = 1 AND device_id = ? AND instance_id NOT IN (?, ?)
       ORDER BY instance_id LIMIT 1`,
    ),
    moveDeviceShare: db.prepare(
      'UPDATE device_id_shares SET other_instance = ? WHERE server_id = ? AND instance = ?',
    ),
    setAlertMessage: db.prepare('UPDATE alerts SET message = ? WHERE id = ?'),
    insertDeviceShare: db.prepare(
      `INSERT INTO device_id_shares (server_id, instance, other_instance, device_id, alert_id, since)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ),
    deleteDeviceShare: db.prepare('DELETE FROM device_id_shares WHERE server_id = ? AND instance = ?'),
    setPcStatus: db.prepare(
      `INSERT INTO pc_status (server_id, at, summary) VALUES (?, ?, ?)
       ON CONFLICT(server_id) DO UPDATE SET at = excluded.at, summary = excluded.summary
       WHERE excluded.at >= pc_status.at`,
    ),
    insertReclaim: db.prepare(
      'INSERT OR IGNORE INTO reclaim_events (server_id, instance, ts, freed_mb) VALUES (?, ?, ?, ?)',
    ),
  };
}

function prepareStatements(db) {
  return {
    ...lineAndRunStatements(db),
    ...turnResultStatements(db),
    ...eventStatements(db),
    ...deviceAndPcStatements(db),
    ...unrecognisedStatements(db),
  };
}

module.exports = { prepareStatements };
