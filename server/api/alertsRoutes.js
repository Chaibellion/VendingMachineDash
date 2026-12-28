'use strict';

const express = require('express');

// Read alerts older than this are only sent when asked for. The Alerts page counts back 8 × 24 hours
// (dailyCounts in public/pages.js).
const RECENT_MS = 8 * 24 * 60 * 60 * 1000;

function buildAlertsRouter(db) {
  const router = express.Router();

  // `visible` is what the viewer may see. `list` has every unread alert, and the read ones made
  // since @since; `count` counts them all.
  const reader = (visible) => {
    const from = `
      FROM alerts a
      LEFT JOIN farms f ON f.id = a.farm_id
      LEFT JOIN players p ON p.id = f.player_id
      WHERE (${visible})`;
    return {
      list: db.prepare(`
        SELECT a.*, f.name as farm_name, p.name as owner_name ${from}
        AND (a.acknowledged_at IS NULL OR a.created_at >= @since)
        ORDER BY a.created_at DESC`),
      count: db.prepare(`SELECT COUNT(*) ${from}`).pluck(),
    };
  };
  const forOperator = reader('a.farm_id IS NULL OR a.farm_id IN (SELECT id FROM visible_farms)');
  const forPlayer = reader(
    'a.farm_id IS NULL OR (f.player_id = @playerId AND a.farm_id IN (SELECT id FROM visible_farms))',
  );

  // ?show=unread: only those. ?show=all: every alert ever. Without it: unread and recent ones.
  // older_count is how many the answer leaves out.
  router.get('/alerts', (req, res) => {
    const { isOperator, playerId } = req.scope;
    const reads = isOperator ? forOperator : forPlayer;
    const who = isOperator ? {} : { playerId };
    let since = Date.now() - RECENT_MS;
    if (req.query.show === 'all') since = 0;
    if (req.query.show === 'unread') since = Number.MAX_SAFE_INTEGER;
    const rows = reads.list.all({ ...who, since });
    const alerts = rows.map((r) => ({
      id: r.id,
      farm_id: r.farm_id,
      farm_name: r.farm_name,
      owner_name: r.owner_name,
      type: r.type,
      level: r.level,
      source: r.source,
      message: r.message,
      created_at: r.created_at,
      acknowledged_at: r.acknowledged_at,
    }));
    res.json({
      unread_count: alerts.filter((a) => !a.acknowledged_at).length,
      older_count: reads.count.get(who) - alerts.length,
      alerts,
    });
  });

  const acknowledge = db.prepare(
    `UPDATE alerts SET acknowledged_at = ? WHERE id = ? AND acknowledged_at IS NULL`,
  );
  const alertFarmOwner = db.prepare(
    `SELECT f.player_id FROM alerts a LEFT JOIN farms f ON f.id = a.farm_id WHERE a.id = ?`,
  );

  router.post('/alerts/:id/acknowledge', (req, res) => {
    if (!req.scope.isOperator) {
      // A player may only acknowledge alerts tied to their own farms, never server-wide ones.
      const row = alertFarmOwner.get(req.params.id);
      if (!row || row.player_id !== req.scope.playerId)
        return res.status(403).json({ error: 'not your alert' });
    }
    const result = acknowledge.run(Date.now(), req.params.id);
    if (result.changes === 0) return res.status(404).json({ error: 'not found or already acknowledged' });
    res.status(200).json({ acknowledged: true });
  });

  return router;
}

module.exports = { buildAlertsRouter };
