'use strict';

const express = require('express');

// Raw bot log lines at a given level (GET /api/logs), newest first. Operator-only: raw
// lines aren't attributed to a single farm/player the way alerts are (no farm_id column),
// so there's no sound way to scope this per-player.
//
// Defaults to ERROR only — the level that means "something's wrong" — but callers can
// widen it with ?levels=ERROR,WARNING and cap with ?limit=N. Each line is returned whole,
// with the time it was received (`tag` is always null; kept so the answer's shape stays).
function buildLogsRouter(db) {
  const router = express.Router();

  router.get('/logs', (req, res) => {
    const levels = String(req.query.levels || 'ERROR')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (!levels.length) levels.push('ERROR');
    const limit = Math.min(Math.max(Number(req.query.limit) || 300, 1), 1000);
    const placeholders = levels.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT id, line, level, received_at FROM raw_log_lines
       WHERE level IN (${placeholders})
       ORDER BY id DESC
       LIMIT ?`,
      )
      .all(...levels, limit);
    const lines = rows.map((r) => ({
      id: r.id,
      level: r.level,
      ts: r.received_at,
      tag: null,
      message: r.line,
    }));
    res.json({ lines });
  });

  return router;
}

module.exports = { buildLogsRouter };
