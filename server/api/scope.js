'use strict';

const { playerPages } = require('../playerPages');

// Distinguishes operator requests (full access) from player-link requests
// (auto-scoped to one player's farms, via /p/:token/...). req.scope.isOperator /
// req.scope.playerId is what every dashboard route reads to decide what data to return.
// Operator requests get their scope from requireOperatorSession (auth.js), after the session
// cookie is checked.

function playerScope(db) {
  const findByToken = db.prepare('SELECT id, pages FROM players WHERE token = ?');
  const { pagesOf } = playerPages(db);
  const logAccess = db.prepare('INSERT INTO access_log (player_id, ts, action) VALUES (?, ?, ?)');
  return (req, res, next) => {
    const player = findByToken.get(req.params.token);
    if (!player) return res.status(404).json({ error: 'not found' });
    // pages: the pages this link shows besides Home (server/playerPages.js).
    req.scope = { isOperator: false, playerId: player.id, pages: pagesOf(player.pages) };
    // An open page refreshes itself every minute (server/public/app.js). That isn't the player looking
    // at it, so it isn't logged. A change always is.
    const autoRefresh = req.method === 'GET' && req.get('X-Auto-Refresh');
    if (!autoRefresh) logAccess.run(player.id, Date.now(), req.method === 'GET' ? 'view' : 'update');
    next();
  };
}

// For routes mounted on a shared router (both /api and /p/:token/api) where only
// some endpoints are operator-only, e.g. PATCH /farms/:id/hidden.
function requireOperator(req, res, next) {
  if (!req.scope.isOperator) return res.status(403).json({ error: 'operator only' });
  next();
}

// For changes only an admin may make (custom themes). There is one login today, the operator's,
// so an admin is a signed-in operator. When real roles arrive, this is the one place to check them.
function requireAdmin(req, res, next) {
  if (!req.scope.isOperator) return res.status(403).json({ error: 'admin only' });
  next();
}

// A repeated query parameter as a list. The query parser turns more than 20 repeats into an
// object with number keys, e.g. when every farm is ticked in the Farms filter.
function toArray(value) {
  if (value == null) return [];
  return typeof value === 'object' ? Object.values(value) : [value];
}

// Shared by every filterable endpoint (resources, actions, timing, overview-adjacent
// views) — a player-scoped request always collapses to just their own farms,
// ignoring any players[]/farms[]/tabs[]/groups[] query params they might add.
function resolveFilteredFarmIds(db, req) {
  // Instance order (the bot's own account order), not insertion order —
  // shared by every endpoint that calls this (resources, actions, timing).
  const rows = db
    .prepare(
      `
    SELECT id, player_id, tab, bot_group FROM visible_farms ORDER BY (instance_id IS NULL), instance_id, name COLLATE NOCASE
  `,
    )
    .all();
  if (!req.scope.isOperator) {
    return rows.filter((f) => f.player_id === req.scope.playerId).map((f) => f.id);
  }
  const playersFilter = toArray(req.query.players).map(Number);
  const farmsFilter = toArray(req.query.farms);
  // The bot tab each farm farms in (farms.tab).
  const tabsFilter = toArray(req.query.tabs).map(String);
  // The bot's own group; an empty one means the farms without a group.
  const groupsFilter = toArray(req.query.groups).map(String);
  let filtered = rows;
  if (tabsFilter.length) filtered = filtered.filter((f) => tabsFilter.includes(f.tab));
  if (groupsFilter.length) filtered = filtered.filter((f) => groupsFilter.includes(f.bot_group ?? ''));
  if (playersFilter.length) filtered = filtered.filter((f) => playersFilter.includes(f.player_id));
  if (farmsFilter.length) filtered = filtered.filter((f) => farmsFilter.includes(f.id));
  return filtered.map((f) => f.id);
}

module.exports = { playerScope, requireOperator, requireAdmin, toArray, resolveFilteredFarmIds };
