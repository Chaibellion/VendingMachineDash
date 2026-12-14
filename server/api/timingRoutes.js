'use strict';

const { characterLabel } = require('./characters');
const express = require('express');
const { resolveFilteredFarmIds } = require('./scope');
const { median } = require('./statusCalculator');
const { displayNameForActionKey, sortActionKeys } = require('./actionKeyNames');

const RANGE_MS = {
  '24h': 24 * 60 * 60 * 1000,
  '48h': 2 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  '90d': 90 * 24 * 60 * 60 * 1000,
  all: null,
};
const OUTLIER_MULTIPLIER = 1.5;

function buildTimingRouter(db) {
  const router = express.Router();

  const farmInfo = db.prepare(`
    SELECT f.id, f.name, p.name as owner_name FROM farms f LEFT JOIN players p ON p.id = f.player_id WHERE f.id = ?
  `);
  const timingsForFarmSince = db.prepare(
    `SELECT action_key, duration_seconds FROM action_timings WHERE farm_id = ? AND ts >= ?`,
  );
  const timingsForFarmAll = db.prepare(
    `SELECT action_key, duration_seconds FROM action_timings WHERE farm_id = ?`,
  );
  const recoveryRowsForFarmSince = db.prepare(
    `SELECT reason, occurred_at FROM recovery_events WHERE farm_id = ? AND occurred_at >= ? ORDER BY occurred_at DESC`,
  );
  const recoveryRowsForFarmAll = db.prepare(
    `SELECT reason, occurred_at FROM recovery_events WHERE farm_id = ? ORDER BY occurred_at DESC`,
  );
  // Two-character split: a merged account (one farm with characters rows) reports
  // timings per character. Farms without characters rows stay account-level.
  const charactersForFarm = db.prepare(
    `SELECT id, position, name FROM active_characters WHERE farm_id = ? ORDER BY position`,
  );
  const timingsForCharSince = db.prepare(
    `SELECT action_key, duration_seconds FROM action_timings WHERE farm_id = ? AND character_id = ? AND ts >= ?`,
  );
  const timingsForCharAll = db.prepare(
    `SELECT action_key, duration_seconds FROM action_timings WHERE farm_id = ? AND character_id = ?`,
  );
  const characterAtTime = db.prepare(
    `SELECT character_id FROM action_timings WHERE farm_id = ? AND character_id IS NOT NULL AND ts <= ? ORDER BY ts DESC LIMIT 1`,
  );

  router.get('/timing', (req, res) => {
    const range = Object.hasOwn(RANGE_MS, req.query.range) ? req.query.range : '7d';
    const since = RANGE_MS[range] === null ? null : Date.now() - RANGE_MS[range];
    const farmIds = resolveFilteredFarmIds(db, req);

    // One entity per character for merged accounts, one account-level entity otherwise.
    const entities = [];
    for (const farmId of farmIds) {
      const chars = charactersForFarm.all(farmId);
      if (chars.length) {
        for (const c of chars)
          entities.push({ farmId, characterId: c.id, character: c, characterCount: chars.length });
      } else {
        entities.push({ farmId, characterId: null, character: null, characterCount: 0 });
      }
    }

    const perFarmDurations = entities.map((entity) => {
      const { farmId, characterId } = entity;
      let rows;
      if (characterId === null) {
        rows = since === null ? timingsForFarmAll.all(farmId) : timingsForFarmSince.all(farmId, since);
      } else {
        rows =
          since === null
            ? timingsForCharAll.all(farmId, characterId)
            : timingsForCharSince.all(farmId, characterId, since);
      }
      const byAction = new Map();
      for (const row of rows) {
        if (!byAction.has(row.action_key)) byAction.set(row.action_key, []);
        byAction.get(row.action_key).push(row.duration_seconds);
      }
      return { ...entity, byAction };
    });

    const actionKeysSet = new Set();
    for (const f of perFarmDurations) for (const key of f.byAction.keys()) actionKeysSet.add(key);
    const actionKeys = sortActionKeys(actionKeysSet); // the bot's routine order; new actions last

    const fleetMedians = {};
    for (const key of actionKeys) {
      const all = perFarmDurations.flatMap((f) => f.byAction.get(key) || []);
      fleetMedians[key] = median(all);
    }

    const matrix = perFarmDurations.map(({ farmId, characterId, character, characterCount, byAction }) => {
      const info = farmInfo.get(farmId);
      const cells = {};
      for (const key of actionKeys) {
        const durations = byAction.get(key) || [];
        const m = median(durations);
        cells[key] = {
          median_seconds: m,
          count: durations.length,
          is_outlier: m != null && fleetMedians[key] != null && m > fleetMedians[key] * OUTLIER_MULTIPLIER,
        };
      }
      const allRecoveryRows =
        since === null ? recoveryRowsForFarmAll.all(farmId) : recoveryRowsForFarmSince.all(farmId, since);
      // recovery_events has no character_id, so attribute each recovery to whichever
      // character was last active at that moment (account-level for non-merged farms).
      const recoveryRows = allRecoveryRows.filter((r) => {
        const at = characterAtTime.get(farmId, r.occurred_at);
        const owner = at ? at.character_id : null;
        return owner === characterId;
      });
      const reasonCounts = new Map();
      for (const r of recoveryRows) reasonCounts.set(r.reason, (reasonCounts.get(r.reason) || 0) + 1);
      const recovery_detail = {
        count: recoveryRows.length,
        last_at: recoveryRows.length ? recoveryRows[0].occurred_at : null,
        reasons: [...reasonCounts.entries()]
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => b.count - a.count),
      };
      return {
        farm_id: farmId,
        name: characterLabel(character, info.name),
        account_name: info.name,
        owner_name: info.owner_name,
        row_key: characterId === null ? farmId : `${farmId}:${characterId}`,
        is_character: characterId !== null,
        character_id: characterId,
        character_position: character ? character.position : null,
        character_count: characterCount,
        cells,
        recoveries: recoveryRows.length,
        recovery_detail,
      };
    });

    // Fleet-wide recovery roll-up (spec §11): which farms recovered, how often,
    // with which reasons, and when last — for the Performance page's Recoveries
    // section. Only farms with at least one recovery in range are listed.
    const recoveryByFarm = matrix
      .filter((f) => f.recovery_detail.count > 0)
      .map((f) => ({
        farm_id: f.farm_id,
        name: f.name,
        account_name: f.account_name,
        owner_name: f.owner_name,
        row_key: f.row_key,
        is_character: f.is_character,
        character_position: f.character_position,
        count: f.recovery_detail.count,
        last_at: f.recovery_detail.last_at,
        reasons: f.recovery_detail.reasons,
      }))
      .sort((a, b) => b.count - a.count);
    const fleetReasonCounts = new Map();
    let recoveryTotal = 0;
    for (const f of recoveryByFarm) {
      recoveryTotal += f.count;
      for (const r of f.reasons)
        fleetReasonCounts.set(r.reason, (fleetReasonCounts.get(r.reason) || 0) + r.count);
    }
    const recoveries = {
      total: recoveryTotal,
      by_reason: [...fleetReasonCounts.entries()]
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count),
      by_farm: recoveryByFarm,
    };

    res.json({
      range,
      action_keys: actionKeys.map((key) => ({ action_key: key, name: displayNameForActionKey(key) })),
      fleet_medians: fleetMedians,
      matrix,
      recoveries,
    });
  });

  return router;
}

module.exports = { buildTimingRouter };
