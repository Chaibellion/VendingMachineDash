'use strict';

const express = require('express');

function buildAlertsRouter(db) {
  const router = express.Router();

  const alertsForOperator = db.prepare(`
    SELECT a.*, f.name as farm_name, p.name as owner_name
    FROM alerts a
    LEFT JOIN farms f ON f.id = a.farm_id
    LEFT JOIN players p ON p.id = f.player_id
    WHERE a.farm_id IS NULL OR a.farm_id IN (SELECT id FROM visible_farms)
    ORDER BY a.created_at DESC
  `);
  const alertsForPlayer = db.prepare(`
    SELECT a.*, f.name as farm_name, p.name as owner_name
    FROM alerts a
    LEFT JOIN farms f ON f.id = a.farm_id
    LEFT JOIN players p ON p.id = f.player_id
    WHERE a.farm_id IS NULL OR (f.player_id = ? AND a.farm_id IN (SELECT id FROM visible_farms))
    ORDER BY a.created_at DESC
  `);

  router.get('/alerts', (req, res) => {
    const rows = req.scope.isOperator ? alertsForOperator.all() : alertsForPlayer.all(req.scope.playerId);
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
    res.json({ unread_count: alerts.filter((a) => !a.acknowledged_at).length, alerts });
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
