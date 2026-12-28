'use strict';

const express = require('express');
const crypto = require('crypto');
const { globToRegExp } = require('./glob');
const { PAGE_CHOICES, isPageList, playerPages } = require('../playerPages');

function generateToken() {
  return crypto.randomBytes(12).toString('hex'); // 24 hex characters
}

function buildPlayersRouter(db) {
  const router = express.Router();
  const pages = playerPages(db);

  const listPlayers = db.prepare(`
    SELECT p.id, p.name, p.token, p.is_operator, p.hidden, p.pages, p.created_at,
           -- Farm-level hide only, so a hidden player still shows how many farms they hide.
           (SELECT COUNT(*) FROM farms f WHERE f.player_id = p.id AND f.hidden = 0) AS farm_count,
           (SELECT MAX(ts) FROM access_log a WHERE a.player_id = p.id) AS last_accessed
    FROM players p
    ORDER BY p.is_operator DESC, p.name COLLATE NOCASE
  `);

  router.get('/players', (req, res) => {
    res.json({
      // pages: the player's own list, or null when they follow the default.
      players: listPlayers.all().map((p) => ({ ...p, hidden: !!p.hidden, pages: pages.own(p.pages) })),
      page_choices: PAGE_CHOICES,
      default_pages: pages.getDefault(),
    });
  });

  // Which pages the player links show (server/playerPages.js): the default, and a player's own list.
  router.put('/players/default-pages', (req, res) => {
    const ids = req.body?.pages;
    if (!isPageList(ids)) return res.status(400).json({ error: 'expected { pages: [page ids] }' });
    pages.setDefault(ids);
    res.json({ default_pages: pages.getDefault() });
  });
  router.patch('/players/:id/pages', (req, res) => {
    const ids = req.body?.pages;
    if (ids !== null && !isPageList(ids))
      return res.status(400).json({ error: 'expected { pages: [page ids] | null }' });
    if (!pages.setOwn(req.params.id, ids)) return res.status(404).json({ error: 'not found' });
    res.json({ player_id: Number(req.params.id), pages: ids });
  });

  // Hide or restore a whole player (migration 023): the player's farms leave every page,
  // count and alert through the visible_farms view. The farms' own hide flags are left alone,
  // so a restore brings back exactly what was showing. Never touches the bot.
  const setPlayerHidden = db.prepare(`UPDATE players SET hidden = ? WHERE id = ? AND is_operator = 0`);
  router.patch('/players/:id/hidden', (req, res) => {
    const { hidden } = req.body || {};
    if (typeof hidden !== 'boolean') return res.status(400).json({ error: 'expected { hidden: boolean }' });
    const result = setPlayerHidden.run(hidden ? 1 : 0, req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'not found' });
    res.status(200).json({ player_id: Number(req.params.id), hidden });
  });

  const insertPlayer = db.prepare(
    `INSERT INTO players (name, token, is_operator, created_at) VALUES (?, ?, 0, ?)`,
  );
  router.post('/players', (req, res) => {
    const { name } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ error: 'expected { name: string }' });
    }
    const token = generateToken();
    const { lastInsertRowid } = insertPlayer.run(name.trim(), token, Date.now());
    res.status(201).json({ id: lastInsertRowid, name: name.trim(), token });
  });

  const deletePlayer = db.prepare(`DELETE FROM players WHERE id = ? AND is_operator = 0`);
  router.delete('/players/:id', (req, res) => {
    const result = deletePlayer.run(req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'not found' });
    res.status(200).json({ removed: true }); // farms fall back to player_id = NULL via the FK's ON DELETE SET NULL
  });

  const regenerateToken = db.prepare(`UPDATE players SET token = ? WHERE id = ? AND is_operator = 0`);
  router.post('/players/:id/token/regenerate', (req, res) => {
    const token = generateToken();
    const result = regenerateToken.run(token, req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'not found' });
    res.status(200).json({ token });
  });

  const assignFarm = db.prepare(`UPDATE farms SET player_id = ?, updated_at = ? WHERE id = ?`);
  router.patch('/farms/:id/player', (req, res) => {
    const { player_id } = req.body || {};
    if (player_id !== null && typeof player_id !== 'number') {
      return res.status(400).json({ error: 'expected { player_id: number | null }' });
    }
    const result = assignFarm.run(player_id, Date.now(), req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'not found' });
    res.status(200).json({ farm_id: req.params.id, player_id });
  });

  // Farm-level hide only: farms of a hidden player can still be (re)assigned by pattern.
  const allFarmNames = db.prepare(`SELECT id, name FROM farms WHERE hidden = 0`);
  const bulkAssign = db.prepare(`UPDATE farms SET player_id = ?, updated_at = ? WHERE id = ?`);
  const farmsMatching = (pattern) => {
    const regex = globToRegExp(pattern);
    return allFarmNames.all().filter((f) => regex.test(f.name));
  };
  // What assign-bulk would assign, for its preview.
  router.get('/farms/matching', (req, res) => {
    const { pattern } = req.query;
    if (typeof pattern !== 'string') return res.status(400).json({ error: 'expected ?pattern=' });
    res.json({ matched: farmsMatching(pattern) });
  });
  router.post('/farms/assign-bulk', (req, res) => {
    const { pattern, player_id } = req.body || {};
    if (typeof pattern !== 'string' || typeof player_id !== 'number') {
      return res.status(400).json({ error: 'expected { pattern: string, player_id: number }' });
    }
    const matches = farmsMatching(pattern);
    const now = Date.now();
    const apply = db.transaction(() => {
      for (const farm of matches) bulkAssign.run(player_id, now, farm.id);
    });
    apply();
    res.status(200).json({ matched: matches });
  });

  return router;
}

module.exports = { buildPlayersRouter };
