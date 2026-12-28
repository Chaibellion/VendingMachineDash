'use strict';

// Operator login: password hashed with
// Node's built-in scrypt (no extra dependency needed), long-lived signed
// session cookie. Stateless by design — the cookie is just a signed expiry
// timestamp, no server-side session table. That means "log out" only clears
// the cookie on the browser that calls it, not any other device holding a
// copy — an accepted tradeoff at this scale (single operator, HTTPS via the
// reverse proxy); to sign out everywhere, change SESSION_SECRET in .env.
const crypto = require('crypto');

const SESSION_COOKIE_NAME = 'vendingdash_session';
const SESSION_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000; // 60 days

function hmac(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

function timingSafeEqualStrings(a, b) {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

function verifyPassword(password, storedHash) {
  const [saltHex, hashHex] = (storedHash || '').split(':');
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const hash = crypto.scryptSync(password, salt, 64);
  return timingSafeEqualStrings(hash.toString('hex'), hashHex);
}

function createSessionCookieValue(secret) {
  const expiresAt = Date.now() + SESSION_MAX_AGE_MS;
  return `${expiresAt}.${hmac(String(expiresAt), secret)}`;
}

function verifySessionCookieValue(cookieValue, secret) {
  if (!cookieValue) return false;
  const dotIndex = cookieValue.lastIndexOf('.');
  if (dotIndex === -1) return false;
  const expiresAtStr = cookieValue.slice(0, dotIndex);
  const signature = cookieValue.slice(dotIndex + 1);
  if (!timingSafeEqualStrings(signature, hmac(expiresAtStr, secret))) return false;
  return Number(expiresAtStr) > Date.now();
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    try {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      // Not one of ours: this dashboard only sets cookies that decode.
    }
  }
  return out;
}

function sessionCookieHeader(value, maxAgeSeconds, req) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (req.secure) attrs.push('Secure'); // only over HTTPS — req.secure also respects X-Forwarded-Proto behind the reverse proxy
  return attrs.join('; ');
}

// The operator's gate: a valid, unexpired session cookie signed with SESSION_SECRET.
function requireOperatorSession(req, res, next) {
  const secret = process.env.SESSION_SECRET;
  const cookies = parseCookies(req.get('Cookie'));
  if (!secret || !verifySessionCookieValue(cookies[SESSION_COOKIE_NAME], secret)) {
    return res.status(401).json({ error: 'not logged in' });
  }
  req.scope = { isOperator: true, playerId: null };
  next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSessionCookieValue,
  verifySessionCookieValue,
  parseCookies,
  sessionCookieHeader,
  requireOperatorSession,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_MS,
};
