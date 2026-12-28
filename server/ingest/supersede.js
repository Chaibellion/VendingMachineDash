'use strict';

// Farm records replaced by a newer record for the same bot instance.
//
// A farm's id is inst-<instance> until the bot knows the account's IGG ID, then igg-<IggId>. The
// profile push lists only the new id, and nothing else marks the old record inactive, so it stays
// active with no turns and holds its tab's round open for hours. Every profile push runs this:
// an active inst- record on the same instance as a listed, enabled igg- account, which the push
// no longer lists, is hidden and marked superseded_by the new id. This also cleans up records
// that were already stale before this code shipped. An operator restores one from the Admin
// page with keep_visible, and it is then never hidden again by this rule.

const NEW_PREFIX = 'igg-';
const OLD_PREFIX = 'inst-';

function supersedeStatements(db) {
  return {
    // Old records that could be replaced: on the instance, still active, not already hidden or
    // superseded, and not kept visible by an operator.
    staleOnInstance: db.prepare(`
      SELECT id, name FROM farms
      WHERE server_id = ? AND instance_id = ?
        AND id LIKE 'inst-%' AND active = 1 AND hidden = 0
        AND superseded_by IS NULL AND keep_visible = 0
    `),
    retire: db.prepare(`UPDATE farms SET hidden = 1, superseded_by = ?, updated_at = ? WHERE id = ?`),
    // A superseded record the bot lists again is live: shown again (unless the auto-hide patterns
    // say otherwise) and no longer superseded.
    reappeared: db.prepare(
      `UPDATE farms SET hidden = ?, superseded_by = NULL, updated_at = ?
       WHERE id = ? AND superseded_by IS NOT NULL`,
    ),
  };
}

// Pure decision, no database: which of `stale` (rows from staleOnInstance) this account retires.
// `listed` is the set of farm ids in the push.
function recordsToRetire(account, listed, stale) {
  if (!account || !account.enabled || typeof account.id !== 'string' || !account.id.startsWith(NEW_PREFIX)) {
    return [];
  }
  if (account.instance_id == null) return [];
  return stale.filter((row) => row.id.startsWith(OLD_PREFIX) && row.id !== account.id && !listed.has(row.id));
}

// p = { db, server_id, now, isAutoHidden }. Returns the records retired by this push.
function retireSupersededRecords(p, accounts) {
  const s = supersedeStatements(p.db);
  const listed = new Set(accounts.map((a) => a.id));
  const retired = new Map();

  for (const account of accounts) {
    if (typeof account.id === 'string' && account.id.startsWith(OLD_PREFIX)) {
      s.reappeared.run(p.isAutoHidden(account.name) ? 1 : 0, p.now, account.id);
    }
  }

  for (const account of accounts) {
    if (account.instance_id == null) continue;
    const stale = s.staleOnInstance.all(p.server_id, account.instance_id);
    for (const row of recordsToRetire(account, listed, stale)) {
      if (retired.has(row.id)) continue;
      s.retire.run(account.id, p.now, row.id);
      retired.set(row.id, { id: row.id, name: row.name, superseded_by: account.id });
    }
  }
  return [...retired.values()];
}

module.exports = { retireSupersededRecords, recordsToRetire };
