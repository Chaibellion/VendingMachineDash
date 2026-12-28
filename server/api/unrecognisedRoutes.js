'use strict';

const express = require('express');

// "Bot messages we don't recognise" on the Bot & alerts page (server/ingest/vending/unrecognised.js).
// Operator-only: mounted next to the players and logs routers, never under a player link.
function buildUnrecognisedRouter(db) {
  const router = express.Router();

  const open = db.prepare(`
    SELECT id, kind, level, pattern, example, count, bot_version, first_seen, last_seen
    FROM unrecognised_messages WHERE dismissed_at IS NULL ORDER BY last_seen DESC, id DESC`);
  router.get('/unrecognised', (req, res) => {
    res.json({ messages: open.all() });
  });

  const dismiss = db.prepare(
    'UPDATE unrecognised_messages SET dismissed_at = ? WHERE id = ? AND dismissed_at IS NULL',
  );
  router.post('/unrecognised/:id/dismiss', (req, res) => {
    const { changes } = dismiss.run(Date.now(), req.params.id);
    if (!changes) return res.status(404).json({ error: 'not found or already dismissed' });
    res.json({ dismissed: true });
  });

  return router;
}

module.exports = { buildUnrecognisedRouter };
