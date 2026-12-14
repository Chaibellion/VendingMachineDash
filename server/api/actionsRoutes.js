'use strict';

const express = require('express');
const { resolveFilteredFarmIds } = require('./scope');
const { displayNameForActionKey, sortActionKeys } = require('./actionKeyNames');

// See the long comment in resourcesRoutes.js: the findings doc's claimed fixed id
// for the fallback "gather" entry doesn't match direct observation of the real
// accounts.json, so this identifies it by config shape (no "marches" key) instead.
function isFallbackGatherConfig(configJson) {
  if (!configJson) return false;
  const config = JSON.parse(configJson);
  return config.marches === undefined;
}

function buildActionsRouter(db) {
  const router = express.Router();

  const farmInfo = db.prepare(`SELECT id, name, instance_label FROM farms WHERE id = ?`);
  const actionsForFarm = db.prepare(
    `SELECT action_key, source_action_id, enabled, config_json, schedule_json FROM farm_actions WHERE farm_id = ?`,
  );
  const distinctActionKeys = db.prepare(`SELECT DISTINCT action_key FROM farm_actions ORDER BY action_key`);
  const accountCountForKey = db.prepare(
    `SELECT COUNT(DISTINCT farm_id) as n FROM farm_actions WHERE action_key = ? AND enabled = 1`,
  );

  router.get('/actions', (req, res) => {
    const farmIds = resolveFilteredFarmIds(db, req);
    // The bot's routine order (server/vendingActions.js); actions it adds later go last.
    const actionKeys = sortActionKeys(distinctActionKeys.all().map((r) => r.action_key));

    const accounts = farmIds.map((farmId) => {
      const info = farmInfo.get(farmId);
      const rows = actionsForFarm.all(farmId);
      const cells = {};
      for (const key of actionKeys) {
        // The gather action_key can have two rows per farm (Findings §3) — the
        // matrix cell reflects the operator-configurable primary one, not the
        // always-present fixed-id fallback.
        const matches = rows.filter((r) => r.action_key === key);
        const row =
          matches.length > 1 ? matches.find((r) => !isFallbackGatherConfig(r.config_json)) : matches[0];
        cells[key] = row
          ? {
              enabled: !!row.enabled,
              schedule: row.schedule_json ? JSON.parse(row.schedule_json) : null,
              config: row.config_json ? JSON.parse(row.config_json) : null,
            }
          : null;
      }
      return { id: farmId, name: info.name, instance_label: info.instance_label, cells };
    });

    const actions = actionKeys.map((key) => ({
      action_key: key,
      name: displayNameForActionKey(key),
      accounts: accountCountForKey.get(key).n,
      options: {}, // TBD — the original GNStats api/actions reference for this field's contents isn't available to cross-check against
    }));

    res.json({ accountCount: accounts.length, actions, accounts });
  });

  return router;
}

module.exports = { buildActionsRouter };
