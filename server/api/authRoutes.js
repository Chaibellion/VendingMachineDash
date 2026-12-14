'use strict';

const express = require('express');
const {
  verifyPassword,
  createSessionCookieValue,
  sessionCookieHeader,
  SESSION_MAX_AGE_MS,
} = require('./auth');

// In-memory per-IP login rate limiter — a brute-force backstop. One dashboard process,
// so one instance is authoritative; counters reset on restart (acceptable). Depends
// on `trust proxy` being set so req.ip is the real client, not the reverse proxy's localhost.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;
const loginAttempts = new Map();

// Forgets addresses whose 15-minute window has passed, at most once a minute, so the list
// doesn't grow for the life of the process.
let lastSweep = 0;
function forgetOldAttempts(now) {
  if (now - lastSweep < 60 * 1000) return;
  lastSweep = now;
  for (const [ip, entry] of loginAttempts) if (entry.resetAt <= now) loginAttempts.delete(ip);
}

function loginRateLimit(req, res, next) {
  const ip = req.ip || 'unknown';
  const now = Date.now();
  forgetOldAttempts(now);
  const entry = loginAttempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return next();
  }
  if (entry.count >= LOGIN_MAX_ATTEMPTS) {
    return res.status(429).json({ error: 'too many login attempts, try again later' });
  }
  entry.count += 1;
  return next();
}

// Deliberately unauthenticated — this is what grants the session in the first
// place. Never mounted behind requireOperatorSession.
function buildAuthRouter() {
  const router = express.Router();

  router.post('/auth/login', loginRateLimit, (req, res) => {
    const { password } = req.body || {};
    const storedHash = process.env.ADMIN_PASSWORD_HASH;
    const secret = process.env.SESSION_SECRET;
    if (!storedHash || !secret) {
      return res.status(503).json({ error: 'operator login is not configured on this server yet' });
    }
    if (typeof password !== 'string' || !verifyPassword(password, storedHash)) {
      return res.status(401).json({ error: 'incorrect password' });
    }
    const cookieValue = createSessionCookieValue(secret);
    res.setHeader('Set-Cookie', sessionCookieHeader(cookieValue, SESSION_MAX_AGE_MS / 1000, req));
    res.status(200).json({ loggedIn: true });
  });

  router.post('/auth/logout', (req, res) => {
    res.setHeader('Set-Cookie', sessionCookieHeader('', 0, req));
    res.status(200).json({ loggedOut: true });
  });

  return router;
}

module.exports = { buildAuthRouter };
