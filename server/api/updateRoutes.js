'use strict';

const express = require('express');

// Home's "Update available" note (server/updateCheck.js). Operator-only, never under a player link:
// it names the folder the dashboard is installed in.
function buildUpdateRouter(updates) {
  const router = express.Router();
  router.get('/update', (req, res) => {
    res.json({ update: updates ? updates.available() : null });
  });
  return router;
}

module.exports = { buildUpdateRouter };
