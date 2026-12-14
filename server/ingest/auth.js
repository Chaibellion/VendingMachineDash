'use strict';

const crypto = require('crypto');

// Compares two strings in constant time: both are hashed first, so the comparison takes the
// same time whatever they contain and whatever their length (no timing hints for a guesser).
function sameSecret(a, b) {
  const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

// The shipper proves itself with the INGEST_TOKEN from .env. With no token configured, every
// request is refused.
function requireIngestToken(req, res, next) {
  const expected = process.env.INGEST_TOKEN;
  const header = req.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!expected || !token || !sameSecret(token, expected)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}

module.exports = { requireIngestToken, sameSecret };
