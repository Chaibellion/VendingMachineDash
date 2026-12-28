'use strict';

// Whether a visit (a farm_runs row) went OK: the one rule behind Home's Uptime %, Success 12h and
// Success 24h. A general health check, so one failed action doesn't matter.
// The numbers are in server/settings.js. `status` keeps its own meaning (any failed action flags
// the visit) for cycle times, tabs and rallies.

const { VISIT_FAILURES_ALLOWED, VISIT_SUCCESS_SHARE, VISIT_REASONS_LEFT_OUT } = require('../settings');

// true = success, false = not, null = doesn't count: still running, or cut short by a bot stop.
function visitSucceeded(run) {
  if (run.ended_at == null) return null;
  if (run.status === 'aborted') return VISIT_REASONS_LEFT_OUT.includes(run.abort_reason) ? null : false;
  // Not counted (migration 031): only the status is known.
  if (run.actions_ran == null || run.actions_failed == null) return run.status === 'success';
  if (run.actions_failed <= VISIT_FAILURES_ALLOWED) return true;
  return run.actions_ran - run.actions_failed >= VISIT_SUCCESS_SHARE * run.actions_ran;
}

const successCount = (runs) => runs.filter((r) => visitSucceeded(r) === true).length;

// Successes among the visits that count, as a percentage with one decimal; null with none.
function uptimePercent(runs) {
  const counted = runs.filter((r) => visitSucceeded(r) !== null);
  return counted.length ? Math.round((successCount(counted) / counted.length) * 1000) / 10 : null;
}

module.exports = { visitSucceeded, successCount, uptimePercent };
