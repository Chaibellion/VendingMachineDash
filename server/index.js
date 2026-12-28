'use strict';

require('dotenv').config();
const path = require('path');
const express = require('express');
const { version, commit } = require('./version');
const { openDatabase } = require('./db/connection');
const { migrate } = require('./db/migrate');
const { visitCharacters } = require('./visitCharacters');
const { requireIngestToken } = require('./ingest/auth');
const { buildIngestRouter } = require('./ingest/routes');
const { playerScope } = require('./api/scope');
const { requirePlayerPage } = require('./playerPages');
const { requireOperatorSession } = require('./api/auth');
const { buildAuthRouter } = require('./api/authRoutes');
const { buildPlayersRouter } = require('./api/playersRoutes');
const { buildLogsRouter } = require('./api/logsRoutes');
const { buildUnrecognisedRouter } = require('./api/unrecognisedRoutes');
const { buildCharactersRouter } = require('./api/charactersRoutes');
const { watchServerDown } = require('./api/serverDown');
const { buildEventsRouter } = require('./api/eventsRoutes');
const { buildOverviewRouter } = require('./api/overviewRoutes');
const { buildAlertsRouter } = require('./api/alertsRoutes');
const { buildResourcesRouter } = require('./api/resourcesRoutes');
const { buildActionsRouter } = require('./api/actionsRoutes');
const { buildTimingRouter } = require('./api/timingRoutes');
const { buildFarmsRouter } = require('./api/farmsRoutes');
const { buildProgressRouter } = require('./api/progressRoutes');
const { buildRallyRouter } = require('./api/rallyRoutes');
const { buildThemesRouter } = require('./api/themesRoutes');
const { buildSettingsRouter } = require('./api/settingsRoutes');
const { buildUpdateRouter } = require('./api/updateRoutes');
const { watchUpdates } = require('./updateCheck');
const { buildSystemRouter } = require('./api/systemRoutes');

function buildSharedApiRouter(db) {
  // Mounted at both /api (operator) and /p/:token/api (player-scoped) — every
  // route here reads req.scope (set by requireOperatorSession/playerScope) to decide what
  // to return, rather than having two separate implementations.
  const router = express.Router();
  router.use(buildOverviewRouter(db));
  router.use(buildAlertsRouter(db));
  router.use(buildResourcesRouter(db));
  router.use(buildActionsRouter(db));
  router.use(buildTimingRouter(db));
  router.use(buildFarmsRouter(db));
  router.use(buildProgressRouter(db));
  router.use(buildRallyRouter(db));
  router.use(buildThemesRouter(db));
  router.use(buildSystemRouter(db));
  return router;
}

// Standard browser safety instructions sent with every answer:
// only this dashboard's own scripts, styles, fonts and data; no framing by other sites; no
// type guessing; no page address passed on to other sites.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // Inline style attributes are still used for data (bar widths, theme swatches).
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
function securityHeaders(req, res, next) {
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
}

// The last stop for any error: the visitor gets a short plain answer, never a stack trace or
// file paths; the details go to the dashboard's own log (logs\dashboard.log).
function errorHandler(err, req, res, _next) {
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(`${new Date().toISOString()} ${req.method} ${req.originalUrl}:`, err);
  if (res.headersSent) return;
  res
    .status(status)
    .json({ error: status === 500 ? 'something went wrong on the dashboard' : 'bad request' });
}

// A visit that can't be settled must not keep the dashboard from starting: it is tried again next time.
function settleVisits(db) {
  try {
    const n = visitCharacters(db).settleAll();
    if (n) console.log(`Settled who played in ${n} earlier visit${n === 1 ? '' : 's'}`);
  } catch (err) {
    console.error('Could not settle earlier visits:', err);
  }
}

function createApp(db = openDatabase(), { updates = null } = {}) {
  migrate(db);
  settleVisits(db);

  const app = express();
  // Production unless told otherwise: Express then never shows error details to visitors.
  app.set('env', process.env.NODE_ENV || 'production');
  app.disable('x-powered-by');
  // Behind one reverse proxy (cloudflared) — trust it so req.secure / req.ip reflect
  // the real client, and the session cookie gets its Secure flag.
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  // Express 5's default query parser doesn't understand ?players[]=1&players[]=2
  // (it comes through as a literal "players[]" key, not an array), which the
  // pages' filters use, so this asks for the 'extended' (qs) parser.
  app.set('query parser', 'extended');
  app.use(express.json({ limit: '10mb' }));

  // Public health check for the uptime monitor and the updater: answers 200 with the running
  // version when the app runs and can read its database, 503 otherwise. Reveals nothing about farms.
  app.get('/health', (req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.set('Cache-Control', 'no-store').json({ ok: true, version, ...(commit ? { commit } : {}) });
    } catch {
      res.status(503).set('Cache-Control', 'no-store').json({ ok: false });
    }
  });

  app.use('/ingest', requireIngestToken, buildIngestRouter(db));

  // The web pages (server/public) do their own login check against /api/auth/login, like
  // any other API consumer.
  // no-cache so the SPA's JS/HTML is always revalidated — without it, a browser
  // that fetched app.js/pages.js before a deploy keeps the stale copy and new
  // frontend features silently never appear.
  app.use(
    express.static(path.join(__dirname, 'public'), {
      setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
    }),
  );

  // Player links: serve the same SPA shell for /p/<token> (the token is parsed
  // client-side; the scoped API is mounted at /p/:token/api below). Without this
  // fallback, express.static would 404 the route since there's no matching file.
  app.get('/p/:token', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

  // Unauthenticated on purpose — this is what grants the session cookie that
  // every other /api route below requires.
  app.use('/api', buildAuthRouter());

  // Players management is operator-only — no player-token-scoped equivalent.
  app.use('/api', requireOperatorSession, buildPlayersRouter(db));

  // Raw warning/error log lines are operator-only too — no farm_id to scope by.
  app.use('/api', requireOperatorSession, buildLogsRouter(db));

  // Bot messages no rule knows — operator-only: they can name any farm.
  app.use('/api', requireOperatorSession, buildUnrecognisedRouter(db));

  // The numbers an admin can change — operator-only.
  app.use('/api', requireOperatorSession, buildSettingsRouter(db));

  // Whether a newer version is out — operator-only.
  app.use('/api', requireOperatorSession, buildUpdateRouter(updates));

  // Every farm's characters with their in-game IDs — operator-only.
  app.use('/api', requireOperatorSession, buildCharactersRouter(db));

  // Informational log events (farm-run completions etc.) — operator-only.
  app.use('/api', requireOperatorSession, buildEventsRouter(db));

  const sharedApiRouter = buildSharedApiRouter(db);
  app.use('/api', requireOperatorSession, sharedApiRouter);
  app.use('/p/:token/api', playerScope(db), requirePlayerPage, sharedApiRouter);

  app.use(errorHandler);
  return app;
}

// How long an open connection may sit unused before the dashboard closes it. Node's own 5 seconds
// is too short here: a save to a busy disk now and then holds the whole dashboard up for about 8,
// and it then hung up on the request that had been waiting (the shipper's progress upload).
const KEEP_ALIVE_MS = 65_000;

function startServer(app, port, onListening) {
  // Bind to localhost only — the reverse proxy (cloudflared) forwards to 127.0.0.1:3000;
  // listening on every interface would let clients bypass it.
  const server = app.listen(port, '127.0.0.1', onListening);
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  return server;
}

if (require.main === module) {
  const db = openDatabase();
  const updates = watchUpdates();
  const app = createApp(db, { updates });
  const port = process.env.PORT || 3000;
  const server = startServer(app, port, () => console.log(`VendingDash listening on 127.0.0.1:${port}`));

  const stopWatching = watchServerDown(db);

  // Clean shutdown on Ctrl+C or a stop signal: finish the requests in progress, close the
  // database, then exit (forced after 10 s). A hard kill skips this; SQLite then rolls back
  // any unfinished write by itself.
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    stopWatching();
    updates.stop();
    console.log(`${new Date().toISOString()} ${signal}: shutting down`);
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, () => shutdown(signal));
}

module.exports = { createApp, startServer };
