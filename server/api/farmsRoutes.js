'use strict';

const express = require('express');
const { requireOperator } = require('./scope');
const { globToRegExp } = require('./glob');
const { CH_LEVEL_ENTRY } = require('../settings');

function buildFarmsRouter(db) {
  const router = express.Router();

  const farmOwner = db.prepare(`SELECT player_id FROM farms WHERE id = ?`);
  const updateChLevel = db.prepare(`UPDATE farms SET ch_level = ?, updated_at = ? WHERE id = ?`);
  const farmById = db.prepare(`SELECT id, name FROM farms WHERE id = ?`);
  // Not hidden on their own (a hidden player's farms included): the farms a pattern can hide.
  const visibleFarms = db.prepare(`SELECT id, name FROM farms WHERE hidden = 0`);
  const hideFarm = db.prepare(`UPDATE farms SET hidden = 1, updated_at = ? WHERE id = ?`);

  router.patch('/farms/:id/ch-level', (req, res) => {
    const farm = farmOwner.get(req.params.id);
    if (!farm) return res.status(404).json({ error: 'not found' });
    if (!req.scope.isOperator && farm.player_id !== req.scope.playerId) {
      return res.status(403).json({ error: 'not your farm' });
    }
    const { ch_level } = req.body || {};
    const { min, max } = CH_LEVEL_ENTRY;
    if (!Number.isInteger(ch_level) || ch_level < min || ch_level > max) {
      return res.status(400).json({ error: `ch_level must be an integer between ${min} and ${max}` });
    }
    updateChLevel.run(ch_level, Date.now(), req.params.id);
    res.status(200).json({ farm_id: req.params.id, ch_level });
  });

  const updateNotes = db.prepare(`UPDATE farms SET notes = ?, updated_at = ? WHERE id = ?`);
  router.patch('/farms/:id/notes', requireOperator, (req, res) => {
    const { notes } = req.body || {};
    if (typeof notes !== 'string') return res.status(400).json({ error: 'expected { notes: string }' });
    const result = updateNotes.run(notes, Date.now(), req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'not found' });
    res.status(200).json({ farm_id: req.params.id, notes });
  });

  // Operator-only "hide from dashboard". The row stays in the DB (ingest keeps
  // working, history is preserved) but every read endpoint excludes hidden = 1.
  // See migration 007 — this is the supported alternative to a hard DELETE,
  // which would just be re-created by the next /ingest/profile push.
  const setHidden = db.prepare(`UPDATE farms SET hidden = ?, updated_at = ? WHERE id = ?`);
  router.patch('/farms/:id/hidden', requireOperator, (req, res) => {
    const { hidden } = req.body || {};
    if (typeof hidden !== 'boolean') return res.status(400).json({ error: 'expected { hidden: boolean }' });
    const result = setHidden.run(hidden ? 1 : 0, Date.now(), req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'not found' });
    res.status(200).json({ farm_id: req.params.id, hidden });
  });

  const hiddenFarms = db.prepare(`
    SELECT f.id as farm_id, f.name, f.instance_id, p.name as owner_name
    FROM farms f LEFT JOIN players p ON p.id = f.player_id
    WHERE f.hidden = 1
    ORDER BY (f.instance_id IS NULL), f.instance_id, f.name COLLATE NOCASE
  `);
  router.get('/farms/hidden', requireOperator, (req, res) => {
    res.json({ farms: hiddenFarms.all() });
  });

  // --- auto-hide patterns ---
  const listPatterns = db.prepare(
    `SELECT id, pattern, created_at FROM hidden_patterns ORDER BY pattern COLLATE NOCASE`,
  );
  const findPattern = db.prepare(`SELECT id FROM hidden_patterns WHERE pattern = ?`);
  const insertPattern = db.prepare(`INSERT INTO hidden_patterns (pattern, created_at) VALUES (?, ?)`);
  const deletePattern = db.prepare(`DELETE FROM hidden_patterns WHERE id = ?`);

  router.get('/farms/hidden-patterns', requireOperator, (req, res) => {
    res.json({ patterns: listPatterns.all() });
  });

  // Adding a pattern hides every currently-visible farm that matches, and every
  // farm that first appears under this name later is born hidden by ingest.
  router.post('/farms/hidden-patterns', requireOperator, (req, res) => {
    const { pattern } = req.body || {};
    if (typeof pattern !== 'string' || !pattern.trim()) {
      return res.status(400).json({ error: 'expected { pattern: string }' });
    }
    const clean = pattern.trim();
    if (findPattern.get(clean)) return res.status(409).json({ error: 'pattern already exists' });
    const re = globToRegExp(clean);
    const now = Date.now();
    const apply = db.transaction(() => {
      const { lastInsertRowid } = insertPattern.run(clean, now);
      let matched = 0;
      for (const farm of visibleFarms.all()) {
        if (re.test(farm.name)) {
          hideFarm.run(now, farm.id);
          matched++;
        }
      }
      return { id: lastInsertRowid, matched };
    });
    const { id, matched } = apply();
    res.status(201).json({ id, pattern: clean, matched });
  });

  // Removing a pattern never un-hides the farms it matched — restore those from
  // the Hidden section instead, so a manual restore always wins.
  router.delete('/farms/hidden-patterns/:id', requireOperator, (req, res) => {
    const result = deletePattern.run(req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'not found' });
    res.status(200).json({ removed: true });
  });

  // One-shot bulk hide by pattern (the pattern is not saved — use the
  // hidden-patterns endpoints above for a lasting rule).
  router.post('/farms/hide-bulk', requireOperator, (req, res) => {
    const { pattern } = req.body || {};
    if (typeof pattern !== 'string' || !pattern.trim()) {
      return res.status(400).json({ error: 'expected { pattern: string }' });
    }
    const re = globToRegExp(pattern.trim());
    const matches = visibleFarms.all().filter((f) => re.test(f.name));
    const now = Date.now();
    const apply = db.transaction(() => {
      for (const farm of matches) hideFarm.run(now, farm.id);
    });
    apply();
    res.status(200).json({ matched: matches.map((f) => ({ id: f.id, name: f.name })) });
  });

  // Hard delete — the farm row and every row that hangs off it. Unlike Hide,
  // this is destructive and cannot be undone. `block: true` also records the
  // farm's name as an auto-hide pattern so a future ingest of the same account
  // comes back hidden rather than reappearing.
  const purgeFarm = db.transaction((id, block, now) => {
    const farm = farmById.get(id);
    if (!farm) return null;
    const deleted = {};
    for (const table of [
      'character_routines',
      'action_timings',
      'recovery_events',
      'farm_runs',
      'resource_snapshots',
      'farm_actions',
      'alerts',
      'log_events',
    ]) {
      deleted[table] = db.prepare(`DELETE FROM ${table} WHERE farm_id = ?`).run(id).changes;
    }
    deleted.farms = db.prepare(`DELETE FROM farms WHERE id = ?`).run(id).changes;
    let blocked = false;
    if (block && !findPattern.get(farm.name)) {
      insertPattern.run(farm.name, now);
      blocked = true;
    }
    return { farm, deleted, blocked };
  });
  router.delete('/farms/:id', requireOperator, (req, res) => {
    const block = !!(req.body && req.body.block);
    const result = purgeFarm(req.params.id, block, Date.now());
    if (!result) return res.status(404).json({ error: 'not found' });
    res.status(200).json({
      purged: true,
      farm_id: result.farm.id,
      name: result.farm.name,
      deleted: result.deleted,
      blocked: result.blocked,
    });
  });

  return router;
}

module.exports = { buildFarmsRouter };
