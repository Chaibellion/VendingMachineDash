'use strict';

// The problems on Action Config: actions that are switched on but don't work.
//   needs_you  the bot's last word was a skip a person can fix (server/ingest/vending/needsYou.js)
//   failing    failed ACTION_FAILURES_SHOWN times or more without a success in between
// A problem goes away by itself: the action works or is switched off, or for needs_you, its last
// result is something else.

const { characterLabels } = require('../characterStore');
const { adviceFor } = require('../ingest/vending/needsYou');
const { ACTION_FAILURES_SHOWN } = require('../settings');

// Who gets the problems. Player links don't for now; this is the one place to change that (a
// player link only ever gets its own farms).
const canSeeProblems = (scope) => scope.isOperator;

function problemOf(row) {
  const advice = row.last_result === 'Skipped' ? adviceFor(row.action_key, row.last_reason) : null;
  if (advice) return { kind: 'needs_you', reason: row.last_reason, advice };
  if (row.failures < ACTION_FAILURES_SHOWN) return null;
  return { kind: 'failing', reason: row.failure_reason, advice: null };
}

function buildActionProblems(db) {
  const recorded = db.prepare('SELECT EXISTS (SELECT 1 FROM action_results)').pluck();
  const characters = db.prepare(
    `SELECT id, farm_id, name FROM active_characters
     WHERE farm_id IN (SELECT value FROM json_each(?)) ORDER BY farm_id, position`,
  );
  const candidates = db.prepare(
    `SELECT r.*, c.farm_id FROM active_characters c JOIN action_results r ON r.character_id = c.id
     WHERE c.farm_id IN (SELECT value FROM json_each(?)) AND (r.failures > 0 OR r.last_result = 'Skipped')
     ORDER BY c.farm_id, c.position, r.action_key`,
  );

  // `accounts` as GET /actions answers them.
  return function actionProblems(accounts) {
    const farms = new Map(accounts.filter((f) => f.active).map((f) => [f.id, f]));
    const ids = JSON.stringify([...farms.keys()]);
    const byFarm = new Map();
    for (const c of characters.all(ids)) byFarm.set(c.farm_id, [...(byFarm.get(c.farm_id) ?? []), c]);

    const problems = [];
    for (const row of candidates.all(ids)) {
      const farm = farms.get(row.farm_id);
      const problem = farm.cells[row.action_key]?.enabled ? problemOf(row) : null;
      if (!problem) continue;
      const own = byFarm.get(farm.id);
      problems.push({
        farm_id: farm.id,
        character: own.length > 1 ? characterLabels(own, farm.name).get(row.character_id) : null,
        action_key: row.action_key,
        ...problem,
        failures: row.failures,
        last_at: row.last_at,
        last_success_at: row.last_success_at,
      });
    }
    return { problems, problems_recorded: recorded.get() === 1 };
  };
}

module.exports = { buildActionProblems, canSeeProblems };
