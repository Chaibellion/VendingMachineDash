'use strict';

// Distinguishes operator requests (full access) from player-link requests
// (auto-scoped to one player's farms, via /p/:token/... — see Product Spec
// Section 4/7). req.scope.isOperator / req.scope.playerId is what every
// dashboard route reads to decide what data to return. Operator requests get their
// scope from requireOperatorSession (auth.js), after the session cookie is checked.

function playerScope(db) {
  const findByToken = db.prepare('SELECT id FROM players WHERE token = ?');
  const logAccess = db.prepare('INSERT INTO access_log (player_id, ts, action) VALUES (?, ?, ?)');
  return (req, res, next) => {
    const player = findByToken.get(req.params.token);
    if (!player) return res.status(404).json({ error: 'not found' });
    req.scope = { isOperator: false, playerId: player.id };
    logAccess.run(player.id, Date.now(), req.method === 'GET' ? 'view' : 'update');
    next();
  };
}

// For routes mounted on a shared router (both /api and /p/:token/api) where only
// some endpoints are operator-only, e.g. PATCH /farms/:id/notes.
function requireOperator(req, res, next) {
  if (!req.scope.isOperator) return res.status(403).json({ error: 'operator only' });
  next();
}

function toArray(value) {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

// Shared by every filterable endpoint (resources, actions, timing, overview-adjacent
// views) — a player-scoped request always collapses to just their own farms,
// ignoring any players[]/farms[]/tabs[] query params they might add (Product Spec
// Section 7: "no way to see other players' data regardless of query params").
function resolveFilteredFarmIds(db, req) {
  // Instance order (the bot's own account order), not insertion order —
  // shared by every endpoint that calls this (resources, actions, timing).
  const rows = db
    .prepare(
      `
    SELECT id, player_id, tab FROM visible_farms ORDER BY (instance_id IS NULL), instance_id, name COLLATE NOCASE
  `,
    )
    .all();
  if (!req.scope.isOperator) {
    return rows.filter((f) => f.player_id === req.scope.playerId).map((f) => f.id);
  }
  const playersFilter = toArray(req.query.players).map(Number);
  const farmsFilter = toArray(req.query.farms);
  // The bot tab each farm farms in (farms.tab, docs/Tab_Cycle_Plan.md).
  const tabsFilter = toArray(req.query.tabs).map(String);
  let filtered = rows;
  if (tabsFilter.length) filtered = filtered.filter((f) => tabsFilter.includes(f.tab));
  if (playersFilter.length) filtered = filtered.filter((f) => playersFilter.includes(f.player_id));
  if (farmsFilter.length) filtered = filtered.filter((f) => farmsFilter.includes(f.id));
  return filtered.map((f) => f.id);
}

module.exports = { playerScope, requireOperator, resolveFilteredFarmIds };
