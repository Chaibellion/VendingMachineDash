'use strict';

const express = require('express');

// Informational log events (the success/info stream — currently farm-run
// completions) shown on the Alerts page's Activity log. Operator-only for now:
// these are informational history, not something a player needs gated, but they
// aren't farm-scoped in the same way the alerts engine is. Can be moved into
// the shared (player-scoped) router later if players should see their own.
function buildEventsRouter(db) {
  const router = express.Router();

  const recent = db.prepare(`
    SELECT e.id, e.type, e.level, e.message, e.ts, e.farm_id, f.name as farm_name
    FROM log_events e
    LEFT JOIN farms f ON f.id = e.farm_id
    WHERE e.farm_id IS NULL OR e.farm_id IN (SELECT id FROM visible_farms)
    ORDER BY e.ts DESC
    LIMIT ?
  `);

  router.get('/events', (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 500, 2000);
    const events = recent.all(limit);
    res.json({ events });
  });

  return router;
}

module.exports = { buildEventsRouter };
