'use strict';

const express = require('express');
const { resolveFilteredFarmIds } = require('./scope');
const { buildActionProblems, canSeeProblems } = require('./actionProblems');
const { columnTitles, sortActionKeys } = require('./actionKeyNames');
const { actionName } = require('../vendingActions');

// A farm can have two gather rows: its own, and a fallback, which has no "marches" setting.
function isFallbackGatherConfig(configJson) {
  if (!configJson) return false;
  const config = JSON.parse(configJson);
  return config.marches === undefined;
}

// One farm's setting for one action, from its rows (null: the bot never listed it).
// Of two gather rows the cell shows the farm's own, not the fallback.
function actionCell(rows) {
  if (!rows) return null;
  const row = rows.length > 1 ? rows.find((r) => !isFallbackGatherConfig(r.config_json)) : rows[0];
  if (!row) return null;
  return {
    enabled: !!row.enabled,
    schedule: row.schedule_json ? JSON.parse(row.schedule_json) : null,
    config: row.config_json ? JSON.parse(row.config_json) : null,
  };
}

function buildActionsRouter(db) {
  const router = express.Router();
  const actionProblems = buildActionProblems(db);

  // Both take the farm ids as one JSON list, so each is a single query for any number of farms.
  const farmsById = db.prepare(
    `SELECT id, name, instance_label, active, bot_group, routine_profile
     FROM farms WHERE id IN (SELECT value FROM json_each(?))`,
  );
  const actionsByFarm = db.prepare(
    `SELECT farm_id, action_key, enabled, config_json, schedule_json
     FROM farm_actions WHERE farm_id IN (SELECT value FROM json_each(?))
     ORDER BY farm_id, action_key, source_action_id`,
  );
  const distinctActionKeys = db.prepare(`SELECT DISTINCT action_key FROM farm_actions ORDER BY action_key`);

  router.get('/actions', (req, res) => {
    const farmIds = resolveFilteredFarmIds(db, req);
    const idList = JSON.stringify(farmIds);
    // The bot's routine order (server/vendingActions.js); actions it adds later go last.
    const actionKeys = sortActionKeys(distinctActionKeys.all().map((r) => r.action_key));

    const farms = new Map(farmsById.all(idList).map((f) => [f.id, { ...f, rows: new Map() }]));
    for (const row of actionsByFarm.all(idList)) {
      const { rows } = farms.get(row.farm_id);
      if (rows.has(row.action_key)) rows.get(row.action_key).push(row);
      else rows.set(row.action_key, [row]);
    }

    const accounts = farmIds.map((farmId) => {
      const f = farms.get(farmId);
      return {
        id: farmId,
        name: f.name,
        instance_label: f.instance_label,
        active: f.active !== 0,
        // The bot's own group and profile are the operator's business: never on a player link.
        ...(req.scope.isOperator ? { bot_group: f.bot_group, routine_profile: f.routine_profile } : {}),
        cells: Object.fromEntries(actionKeys.map((key) => [key, actionCell(f.rows.get(key))])),
      };
    });

    const titles = columnTitles(actionKeys);
    const actions = actionKeys.map((key) => ({
      action_key: key,
      name: actionName(key),
      short_name: titles[key],
    }));

    const problems = canSeeProblems(req.scope) ? actionProblems(accounts) : {};
    res.json({ accountCount: accounts.length, actions, accounts, ...problems });
  });

  return router;
}

module.exports = { buildActionsRouter };
