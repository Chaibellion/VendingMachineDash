'use strict';

const express = require('express');
const { version, commit } = require('../version');
const { buildPcLive } = require('../pcLive');
const { buildBotStatus } = require('./botStatus');

// Home's System card (server/public/systemCard.js): the PC now, and the bot's own figures. The page
// asks only while the card is open. A player link gets it only when an admin ticked the card for it
// (server/playerPages.js).
function buildSystemRouter(db, { pcLive = buildPcLive() } = {}) {
  const router = express.Router();
  const botStatus = buildBotStatus(db);
  router.get('/system', async (req, res) => {
    const pc = await pcLive();
    res.json({ ...pc, ...botStatus(Date.now()), dashboard: { version, commit } });
  });
  return router;
}

module.exports = { buildSystemRouter };
