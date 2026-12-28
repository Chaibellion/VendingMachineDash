'use strict';

// How each action last went, per character (action_results, migration 034). The log reader files
// every "Success", "Skipped" and "Failed" here; the Problems card on Action Config reads it
// (server/api/actionProblems.js). Nothing here touches timings, visits or their outcome.

const { maskEmails } = require('./maskEmails');

const REASON_MAX = 300;

// The bot's reason as it is kept: e-mails hidden before the cut, which could leave half of one.
const cleanReason = (text) => maskEmails(text || '').slice(0, REASON_MAX) || null;

const NOTHING_YET = { last_success_at: null, failures: 0, first_failure_at: null, failure_reason: null };

// The row after one more result. A line that isn't newer than the last one (sent twice, or an old
// one read later) changes nothing. A skip says nothing about whether the action works, so it
// leaves the failures alone.
function fold(row, { result, reason, ts }) {
  if (row && ts <= row.last_at) return row;
  const next = { ...(row ?? NOTHING_YET), last_result: result, last_reason: reason, last_at: ts };
  if (result === 'Success') return { ...next, ...NOTHING_YET, last_success_at: ts };
  if (result !== 'Failed') return next;
  return {
    ...next,
    failures: next.failures + 1,
    first_failure_at: next.first_failure_at ?? ts,
    failure_reason: reason,
  };
}

const sum = (x, y) => x + y;

// Two rows about the same action of one character, as one. Failures before the later success are
// over. `count` joins the failures left on both sides: a sum when the rows come from different lines
// (two records of one character), the higher when they come from the same ones (the fill script).
function combine(a, b, count = sum) {
  if (!a || !b) return a ?? b;
  const [older, newer] = a.last_at <= b.last_at ? [a, b] : [b, a];
  const success = Math.max(a.last_success_at ?? 0, b.last_success_at ?? 0);
  const failing = [older, newer].filter((r) => r.failures > 0 && r.first_failure_at > success);
  return {
    last_result: newer.last_result,
    last_reason: newer.last_reason,
    last_at: newer.last_at,
    last_success_at: success || null,
    failures: failing.reduce((n, r) => count(n, r.failures), 0),
    first_failure_at: failing.length ? Math.min(...failing.map((r) => r.first_failure_at)) : null,
    failure_reason: failing.at(-1)?.failure_reason ?? null,
  };
}

function buildResults(db) {
  const s = {
    get: db.prepare('SELECT * FROM action_results WHERE character_id = ? AND action_key = ?'),
    of: db.prepare('SELECT * FROM action_results WHERE character_id = ?'),
    put: db.prepare(
      `INSERT OR REPLACE INTO action_results
         (character_id, action_key, last_result, last_reason, last_at, last_success_at, failures,
          first_failure_at, failure_reason)
       VALUES (@character_id, @action_key, @last_result, @last_reason, @last_at, @last_success_at, @failures,
          @first_failure_at, @failure_reason)`,
    ),
    hold: db.prepare(
      'INSERT INTO action_results_held (run_id, slot, action_key, result, reason, ts) VALUES (?, ?, ?, ?, ?, ?)',
    ),
    held: db.prepare('SELECT * FROM action_results_held WHERE run_id = ? ORDER BY ts, id'),
    dropHeld: db.prepare('DELETE FROM action_results_held WHERE run_id = ?'),
  };
  const put = (characterId, key, row) => s.put.run({ ...row, character_id: characterId, action_key: key });

  return {
    get: (characterId, key) => s.get.get(characterId, key),
    put,
    record(characterId, key, result) {
      const row = s.get.get(characterId, key);
      const next = fold(row, result);
      if (next !== row) put(characterId, key, next);
    },
    hold: (runId, slot, key, { result, reason, ts }) => s.hold.run(runId, slot, key, result, reason, ts),
    held: (runId) => s.held.all(runId),
    dropHeld: (runId) => s.dropHeld.run(runId),
    // `from` turned out to be the same character as `into`; its own rows go when it is removed.
    merge(from, into) {
      for (const row of s.of.all(from))
        put(into, row.action_key, combine(s.get.get(into, row.action_key), row));
    },
  };
}

const built = new WeakMap();
function actionResults(db) {
  if (!built.has(db)) built.set(db, buildResults(db));
  return built.get(db);
}

module.exports = { actionResults, fold, combine, cleanReason };
