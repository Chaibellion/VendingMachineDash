'use strict';

const express = require('express');
const { characterLabels } = require('../characterStore');

// "Characters" on the Bot & alerts page: every character of every farm shown, with the in-game ID that
// tells them apart. Read only. Operator-only: mounted next to the players and
// logs routers, never under a player link.
function buildCharactersRouter(db) {
  const router = express.Router();

  // last_read_at: when the bot last read this ID in a slot that is still the character's, or its name.
  const list = db.prepare(`
    SELECT c.id, c.farm_id, c.name, c.game_id, c.last_seen_at, f.name AS farm_name, f.instance_id,
           NULLIF(MAX(COALESCE(c.name_at, 0), COALESCE(
             (SELECT MAX(s.read_at) FROM character_slots s
              WHERE s.character_id = c.id AND s.read_id = c.game_id), 0)), 0) AS last_read_at
    FROM active_characters c JOIN visible_farms f ON f.id = c.farm_id
    WHERE f.active = 1
    ORDER BY (f.instance_id IS NULL), f.instance_id, f.name COLLATE NOCASE, f.id, c.position`);

  router.get('/characters', (req, res) => {
    const farms = new Map();
    for (const c of list.all()) farms.set(c.farm_id, [...(farms.get(c.farm_id) ?? []), c]);
    const characters = [...farms.values()].flatMap((own) => {
      const labels = characterLabels(own, own[0].farm_name);
      return own.map(({ id, name: _name, ...c }) => ({ ...c, character_id: id, name: labels.get(id) }));
    });
    res.json({ characters });
  });

  return router;
}

module.exports = { buildCharactersRouter };
