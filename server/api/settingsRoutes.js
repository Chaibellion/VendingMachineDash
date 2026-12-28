'use strict';

const express = require('express');
const { requireAdmin } = require('./scope');
const { SETTINGS, dashboardSettings } = require('../dashboardSettings');

// "Alert settings" on the Bot & alerts page. Operator-only: mounted next to the players and logs
// routers, never under a player link.
function buildSettingsRouter(db) {
  const router = express.Router();
  const settings = dashboardSettings(db);

  router.get('/settings', (req, res) => {
    res.json({ settings: settings.list() });
  });

  router.put('/settings/:key', requireAdmin, (req, res) => {
    const { key } = req.params;
    if (!Object.hasOwn(SETTINGS, key)) return res.status(404).json({ error: 'no such setting' });
    const error = settings.set(key, req.body?.value);
    if (error) return res.status(400).json({ error });
    res.json({ settings: settings.list() });
  });

  return router;
}

module.exports = { buildSettingsRouter };
