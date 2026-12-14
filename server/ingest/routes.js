'use strict';

const express = require('express');
const { processVendingLines, learnedAliases } = require('./vending');
const { buildAlertsEngine } = require('../api/alertsEngine');
const { loadHiddenMatcher } = require('../api/hiddenPatterns');
const { characterNames } = require('./vending/eventMapper');
const { buildProgressIngest } = require('./progress');

// How many characters a farm plays (docs/Characters.md): the bot's own setting when the
// shipper sends it (`characters`: 1 or 2), else a "<first>+<second>" name means two.
function characterCountOf(account) {
  if (account.characters === 1 || account.characters === 2) return account.characters;
  return characterNames(account.name) ? 2 : 1;
}

function hasNonEmptyConfig(action) {
  return (
    action && action.config && typeof action.config === 'object' && Object.keys(action.config).length > 0
  );
}

const PROFILE_KEYS = ['routine_profile', 'build_profile', 'research_profile'];
const PROGRESS_LISTS = ['build', 'research', 'training'];
const BOT_SOURCE = 'bot'; // alerts.source of alerts read from the bot's log lines (vending/statements.js)
const IMPORTED_READ_AFTER_MS = 60 * 60 * 1000;

const validTab = (t) =>
  t && typeof t.name === 'string' && t.name.trim() && Number.isInteger(t.workers) && t.workers >= 0;

// --- Request checks (pure) ----------------------------------------------------------------

function validProfileBody(body) {
  const { server_id, accounts, tabs } = body;
  return (
    typeof server_id === 'string' && Array.isArray(accounts) && (tabs === undefined || Array.isArray(tabs))
  );
}

// The shipper strips credentials before sending; a payload that still has them is refused.
function hasCredentialsConfig(accounts) {
  return accounts.some((account) =>
    (account.actions || []).some((action) => action.key === 'credentials' && hasNonEmptyConfig(action)),
  );
}

function validProgressBody(body) {
  return (
    typeof body.server_id === 'string' &&
    !PROGRESS_LISTS.some((k) => body[k] !== undefined && !Array.isArray(body[k])) &&
    !(body.profiles !== undefined && (typeof body.profiles !== 'object' || body.profiles === null))
  );
}

// --- Prepared statements ------------------------------------------------------------------

function farmStatements(db) {
  return {
    // `hidden` is set on INSERT only — deliberately absent from the ON CONFLICT
    // update so a manual Restore (or a previous auto-hide) always sticks instead
    // of being reset on the shipper's every-5-minute profile push. A new farm that
    // matches an auto-hide pattern is born hidden; existing ones are hidden
    // retroactively by the operator API when the pattern is added.
    upsertFarm: db.prepare(`
    INSERT INTO farms (id, server_id, name, instance_id, instance_label, active, hidden, updated_at)
    VALUES (@id, @server_id, @name, @instance_id, @instance_label, @active, @hidden, @updated_at)
    ON CONFLICT(id) DO UPDATE SET
      server_id = excluded.server_id,
      name = excluded.name,
      instance_id = excluded.instance_id,
      instance_label = excluded.instance_label,
      active = excluded.active,
      updated_at = excluded.updated_at
  `),
    // Which bot profiles the account uses (docs/Progress_Plan.md §2.1). Only set when the
    // shipper sends them, so an older shipper leaves the stored values alone.
    setProfiles: db.prepare(
      `UPDATE farms SET routine_profile = ?, build_profile = ?, research_profile = ? WHERE id = ?`,
    ),
    setGathering: db.prepare(`UPDATE farms SET gathering_json = ? WHERE id = ?`),
    // The bot tab (docs/Tab_Cycle_Plan.md §3.2). tab_since moves only when the tab changes, so
    // a farm's visits before a move don't count towards its new tab. A farm first seen with a
    // tab gets tab_since = 0: its existing history already belongs to that tab.
    farmTab: db.prepare(`SELECT tab FROM farms WHERE id = ?`),
    setTab: db.prepare(`UPDATE farms SET tab = ?, tab_since = ? WHERE id = ?`),
    upsertTab: db.prepare(`
    INSERT INTO bot_tabs (name, kind, workers, sort, updated_at) VALUES (@name, @kind, @workers, @sort, @updated_at)
    ON CONFLICT(name) DO UPDATE SET kind = excluded.kind, workers = excluded.workers, sort = excluded.sort,
      updated_at = excluded.updated_at
  `),
    dropStaleTabs: db.prepare(`DELETE FROM bot_tabs WHERE updated_at < ?`),
    // rally.json (docs/Auto_Rally_Plan.md §3.5), one row per rally character.
    farmByName: db.prepare(`SELECT id FROM farms WHERE name = ? COLLATE NOCASE ORDER BY active DESC LIMIT 1`),
    upsertRallyState: db.prepare(`
    INSERT INTO rally_state (farm_id, character, refreshes, visited_at, message, infirmary_pct, infirmary_limit_pct, updated_at)
    VALUES (@farm_id, @character, @refreshes, @visited_at, @message, @infirmary_pct, @infirmary_limit_pct, @updated_at)
    ON CONFLICT(farm_id, character) DO UPDATE SET
      refreshes = excluded.refreshes, visited_at = excluded.visited_at, message = excluded.message,
      infirmary_pct = excluded.infirmary_pct, infirmary_limit_pct = excluded.infirmary_limit_pct,
      updated_at = excluded.updated_at
  `),
  };
}

function accountDetailStatements(db) {
  return {
    // A two-character farm gets one active `characters` row per position (1 = the bot's "/0",
    // 2 = "/1"), named from "<first>+<second>" when the name says so (an existing name is kept
    // otherwise). Creating them here shows both characters from the first profile push. A farm
    // that drops back to one character has its rows switched off, not deleted, so their history
    // stays. ON CONFLICT keeps this idempotent across the every-5-minute push.
    upsertCharacter: db.prepare(`
    INSERT INTO characters (farm_id, position, name, active, updated_at)
    VALUES (@farm_id, @position, @name, 1, @updated_at)
    ON CONFLICT(farm_id, position) DO UPDATE SET
      name = COALESCE(excluded.name, characters.name),
      active = 1,
      updated_at = excluded.updated_at
  `),
    deactivateCharacters: db.prepare(
      `UPDATE characters SET active = 0, updated_at = ? WHERE farm_id = ? AND active = 1`,
    ),
    setCharacterCount: db.prepare(`UPDATE farms SET character_count = ? WHERE id = ?`),
    upsertAction: db.prepare(`
    INSERT INTO farm_actions (farm_id, action_key, source_action_id, enabled, config_json, schedule_json, last_completed_at, server_id, updated_at)
    VALUES (@farm_id, @action_key, @source_action_id, @enabled, @config_json, @schedule_json, @last_completed_at, @server_id, @updated_at)
    ON CONFLICT(farm_id, action_key, source_action_id) DO UPDATE SET
      enabled = excluded.enabled,
      config_json = excluded.config_json,
      schedule_json = excluded.schedule_json,
      last_completed_at = excluded.last_completed_at,
      server_id = excluded.server_id,
      updated_at = excluded.updated_at
  `),
    latestSnapshotTs: db.prepare(`SELECT MAX(ts) as ts FROM resource_snapshots WHERE farm_id = ?`),
    insertSnapshot: db.prepare(
      `INSERT INTO resource_snapshots (farm_id, server_id, ts, food, wood, stone, gold) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ),
  };
}

// --- /profile, one account at a time (`p` = { s, server_id, now, isAutoHidden }) -----------

function upsertAccountFarm(p, account) {
  p.s.upsertFarm.run({
    id: account.id,
    server_id: p.server_id,
    name: account.name,
    instance_id: account.instance_id ?? null,
    instance_label: account.instance ?? null,
    active: account.enabled ? 1 : 0,
    hidden: p.isAutoHidden(account.name) ? 1 : 0,
    updated_at: p.now,
  });
}

function applyAccountSettings(p, account) {
  if (PROFILE_KEYS.some((k) => k in account)) {
    p.s.setProfiles.run(
      ...PROFILE_KEYS.map((k) => (typeof account[k] === 'string' && account[k]) || null),
      account.id,
    );
  }
  if ('gathering' in account) {
    const g = account.gathering;
    p.s.setGathering.run(
      g && typeof g === 'object' && typeof g.mode === 'string' ? JSON.stringify(g) : null,
      account.id,
    );
  }
  if (typeof account.tab === 'string' && account.tab.trim()) {
    const tab = account.tab.trim();
    const prev = p.s.farmTab.get(account.id);
    if (!prev || prev.tab !== tab) p.s.setTab.run(tab, prev && prev.tab ? p.now : 0, account.id);
  }
}

function applyCharacters(p, account) {
  const count = characterCountOf(account);
  if (account.characters === 1 || account.characters === 2) p.s.setCharacterCount.run(count, account.id);
  if (count !== 2) {
    p.s.deactivateCharacters.run(p.now, account.id);
    return;
  }
  const names = characterNames(account.name);
  for (const position of [1, 2]) {
    const name = names ? names[position - 1] : null;
    p.s.upsertCharacter.run({ farm_id: account.id, position, name, updated_at: p.now });
  }
}

function actionRow(p, account, action) {
  return {
    farm_id: account.id,
    action_key: action.key,
    source_action_id: action.id ?? null,
    enabled: action.enabled ? 1 : 0,
    config_json: action.config ? JSON.stringify(action.config) : null,
    schedule_json: action.schedule ? JSON.stringify(action.schedule) : null,
    last_completed_at: action.last_completed_at ? Date.parse(action.last_completed_at) : null,
    server_id: p.server_id,
    updated_at: p.now,
  };
}

function applyActions(p, account) {
  for (const action of account.actions || []) {
    if (action.key === 'credentials') continue;
    p.s.upsertAction.run(actionRow(p, account, action));
  }
}

function applyResources(p, account) {
  const r = account.resources;
  if (!r) return;
  const ts = Date.parse(r.captured_at);
  const latest = p.s.latestSnapshotTs.get(account.id).ts;
  if (latest && !(ts > latest)) return; // written so an unreadable time (NaN) is never newer
  p.s.insertSnapshot.run(
    account.id,
    p.server_id,
    ts,
    r.food ?? null,
    r.wood ?? null,
    r.stone ?? null,
    r.gold ?? null,
  );
}

// An older shipper sends no tabs: the stored list is then left alone.
function applyTabs(p, tabs) {
  tabs.filter(validTab).forEach((t, i) =>
    p.s.upsertTab.run({
      name: t.name.trim(),
      kind: typeof t.kind === 'string' && t.kind.trim() ? t.kind.trim() : 'Farms',
      workers: t.workers,
      sort: i,
      updated_at: p.now,
    }),
  );
  p.s.dropStaleTabs.run(p.now);
}

const intOrNull = (v) => (Number.isInteger(v) ? v : null);

// rally.json entries (shipper/rally.js), matched to farms by name: the profile's names first,
// then renames the log reader learned. An entry for a farm the dashboard doesn't know is skipped.
function applyRally(p, rally) {
  const aliases = learnedAliases(p.db);
  for (const r of rally) {
    if (!r || typeof r.name !== 'string' || !r.name.trim()) continue;
    const farm = p.s.farmByName.get(r.name.trim());
    const farmId = farm ? farm.id : aliases.get(r.name.trim().toLowerCase());
    if (!farmId) continue;
    p.s.upsertRallyState.run({
      farm_id: farmId,
      character: intOrNull(r.character) ?? 0,
      refreshes: intOrNull(r.refreshes),
      visited_at: Number.isFinite(r.visited_at) ? r.visited_at : null,
      message: typeof r.message === 'string' ? r.message.slice(0, 500) : null,
      infirmary_pct: intOrNull(r.infirmary_pct),
      infirmary_limit_pct: intOrNull(r.infirmary_limit_pct),
      updated_at: p.now,
    });
  }
}

function applyProfile(p, accounts, tabs, rally) {
  p.s.bumpLastIngest.run(p.now, p.server_id);
  for (const account of accounts) {
    upsertAccountFarm(p, account);
    applyAccountSettings(p, account);
    applyCharacters(p, account);
    applyActions(p, account);
    applyResources(p, account);
  }
  if (Array.isArray(tabs)) applyTabs(p, tabs);
  if (Array.isArray(rally)) applyRally(p, rally);
}

// --- Routes -------------------------------------------------------------------------------

function logsRoute(db, generateStateAlerts) {
  const insertRawLine = db.prepare(
    `INSERT INTO raw_log_lines (server_id, line, received_at) VALUES (?, ?, ?)`,
  );
  const bumpLastIngest = db.prepare(`UPDATE servers SET last_ingest_at = ? WHERE id = ?`);
  const markImportedRead = db.prepare(
    `UPDATE alerts SET acknowledged_at = ?
     WHERE server_id = ? AND source = '${BOT_SOURCE}' AND acknowledged_at IS NULL AND created_at < ?`,
  );
  const insertAll = db.transaction((server_id, batch, now) => {
    for (const line of batch) insertRawLine.run(server_id, line, now);
    bumpLastIngest.run(now, server_id);
  });

  return (req, res) => {
    const { server_id, lines, catching_up, first_import } = req.body || {};
    if (typeof server_id !== 'string' || !Array.isArray(lines)) {
      return res.status(400).json({ error: 'expected { server_id: string, lines: string[] }' });
    }
    insertAll(server_id, lines, Date.now());
    res.status(200).json({ received: lines.length });

    // Process asynchronously — the response above doesn't wait on this. Errors here
    // are caught per-line inside processVendingLines, so one bad line can't wedge the
    // rest of the batch; catch is only a last-resort net for something unexpected.
    setImmediate(() => {
      try {
        processVendingLines(db);
        // A new install importing the bot's older logs: its bot alerts are history, so they
        // arrive already read. Kept in the alert list; the last hour's stay unread.
        if (first_import === true)
          markImportedRead.run(Date.now(), server_id, Date.now() - IMPORTED_READ_AFTER_MS);
        // Old lines (the shipper catching up on earlier days) say nothing about right now.
        if (catching_up !== true) generateStateAlerts(server_id);
      } catch (err) {
        console.error('Log processing failed:', err);
      }
    });
  };
}

function profileRoute(db, generateStateAlerts) {
  const s = {
    ...farmStatements(db),
    ...accountDetailStatements(db),
    bumpLastIngest: db.prepare(`UPDATE servers SET last_ingest_at = ? WHERE id = ?`),
  };
  return (req, res) => {
    const body = req.body || {};
    if (!validProfileBody(body)) {
      return res.status(400).json({ error: 'expected { server_id: string, accounts: [...], tabs?: [...] }' });
    }
    const { server_id, accounts, tabs, rally } = body;
    if (hasCredentialsConfig(accounts)) {
      return res.status(422).json({
        error:
          'payload rejected: a credentials action still has a non-empty config — this should have been stripped by the shipper before sending',
      });
    }
    const p = { db, s, server_id, now: Date.now(), isAutoHidden: loadHiddenMatcher(db) };
    db.transaction(() => applyProfile(p, accounts, tabs, rally))();
    if (body.catching_up !== true) generateStateAlerts(server_id);
    res
      .status(200)
      .json({ farms: accounts.length, tabs: Array.isArray(tabs) ? tabs.filter(validTab).length : 0 });
  };
}

// Build, Research and Training rows from Vending Machine's database (server/ingest/progress.js).
function progressRoute(db) {
  const progress = buildProgressIngest(db);
  return (req, res) => {
    const body = req.body || {};
    if (!validProgressBody(body)) {
      return res.status(400).json({
        error:
          'expected { server_id: string, build?: [...], research?: [...], training?: [...], profiles?: {...} }',
      });
    }
    res.status(200).json(progress.ingest(body.server_id, body));
  };
}

function buildIngestRouter(db) {
  const router = express.Router();
  const { generateStateAlerts } = buildAlertsEngine(db);
  router.post('/logs', logsRoute(db, generateStateAlerts));
  router.post('/profile', profileRoute(db, generateStateAlerts));
  router.post('/progress', progressRoute(db));
  return router;
}

module.exports = { buildIngestRouter, validProfileBody, hasCredentialsConfig, validProgressBody };
