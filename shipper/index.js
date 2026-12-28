'use strict';

// VendingDash shipper: sends Vending Machine's farm list and new log lines to the
// dashboard on this PC. One run per call; the \VendingDash\Shipper task runs it every
// 5 minutes (deploy/windows/Register-ShipperTask.ps1). Read-only towards Vending Machine.
//
// Each run:
//   1. POST /ingest/profile  the farm list from settings.json (shipper/profile.js), and the
//                            Auto Rally state from rally.json (shipper/rally.js)
//   2. POST /ingest/logs     new complete log lines, emails masked, in batches;
//                            progress is saved after every accepted batch
//   3. POST /ingest/progress Build / Research / Training rows checked since the last run,
//                            from a copy of the bot's database (shipper/progress.js). A
//                            failure here is reported but doesn't fail the run: the log
//                            lines are already sent, and the next run tries again. A broken
//                            connection is tried again in the same run (shipper/retry.js).
// Settings come from the repo's .env: INGEST_TOKEN, PORT, VRBOT_DIR (Vending Machine's
// data folder; the task runs as SYSTEM, whose own AppData is elsewhere), and on the first run
// only SHIPPER_HISTORY_DAYS (how many days of old logs to import; unset = today only).
// Usage: node shipper/index.js            prints one summary line; exit code 1 on failure
//        node shipper/index.js --dry-run  reads everything, prints what it would send,
//                                         sends nothing and doesn't move the saved
//                                         position (it does refresh the snapshot copy)

const fs = require('fs');
const path = require('path');
const { buildAccounts, buildTabs } = require('./profile');
const { pendingFiles, readCompleteLines } = require('./logTail');
const { buildProgress } = require('./progress');
const { readRally } = require('./rally');
const { withRetry, errorText } = require('./retry');
const { maskEmails } = require('../server/maskEmails');

const ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });

const SERVER_ID = 'main'; // the server row created by migration 024
const BATCH = 2000;
const DATA_DIR = path.join(ROOT, 'data');
const STATE_FILE = path.join(DATA_DIR, 'shipper-state.json');

function config(env = process.env) {
  const vrbotDir = env.VRBOT_DIR || (env.APPDATA ? path.join(env.APPDATA, 'VRBot') : null);
  if (!env.INGEST_TOKEN) throw new Error('INGEST_TOKEN missing from .env');
  if (!vrbotDir) throw new Error('VRBOT_DIR missing from .env');
  // How much history the very first run imports (SHIPPER_HISTORY_DAYS: a number of days, or
  // "all"); unset = from today. Written by the installer; changes nothing after the first run.
  const history = (env.SHIPPER_HISTORY_DAYS || '').trim().toLowerCase();
  return {
    historyDays: history === 'all' ? 'all' : Number(history) || 0,
    token: env.INGEST_TOKEN,
    url: (env.DASHBOARD_URL || `http://127.0.0.1:${env.PORT || 3000}`).replace(/\/$/, ''),
    vrbotDir,
  };
}

// One file's lines in batches of BATCH. `more` = lines still wait after this batch (in this
// file, or in a newer one when `older`), so the dashboard should not check alerts yet.
function* logBatches(lines, older, size = BATCH) {
  for (let i = 0; i < lines.length; i += size) {
    yield { chunk: lines.slice(i, i + size), more: older || i + size < lines.length };
  }
}

// null = no saved place, a new install. A file that is there but can't be read stops the run:
// starting over would send today's lines a second time.
function readState(file = STATE_FILE) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${file} is damaged; see Troubleshooting`);
  }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), { flush: true }); // on disk before it replaces the old one
  fs.renameSync(tmp, STATE_FILE);
}

async function post(cfg, route, body) {
  const res = await fetch(`${cfg.url}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify({ server_id: SERVER_ID, ...body }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`${route} answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function run(cfg = config(), { dryRun = false } = {}) {
  const settings = JSON.parse(fs.readFileSync(path.join(cfg.vrbotDir, 'settings.json'), 'utf8'));
  const accounts = buildAccounts(settings);
  const tabs = buildTabs(settings);
  // rally.json (shipper/rally.js): the Auto Rally state, infirmary included; absent = not sent.
  const rally = readRally(cfg.vrbotDir);

  // state: { file, offset } for the log, plus { progress } for shipper/progress.js
  let state = readState();
  // A new install's first import (no saved position yet, or one cut short): until it ends, its
  // log batches say first_import, so the dashboard files their bot alerts as already read.
  const firstImport = !state || state.importing === true;
  const pending = pendingFiles(path.join(cfg.vrbotDir, 'logs'), state, { historyDays: cfg.historyDays });
  // The dashboard checks its "right now" alerts (late, slow, rally quiet) after each post not
  // marked catching_up. While lines are still waiting, the data stops hours or days short of
  // now (the first run's history import, a mid-day install, a PC that was off), so every post
  // but the last log batch is marked, and the check runs once, on complete data.
  const unread = (p) => {
    try {
      return fs.statSync(p.path).size !== p.offset;
    } catch {
      return false;
    }
  };
  const catchingUp = pending.some(unread);
  let alertsChecked = !catchingUp;
  if (!dryRun) {
    await post(cfg, '/ingest/profile', {
      accounts,
      tabs,
      ...(rally ? { rally } : {}),
      catching_up: catchingUp,
    });
  }

  const save = (patch) => {
    state = { ...state, ...patch };
    if (!dryRun) writeState(state);
  };
  let sent = 0;
  if (firstImport) save({ importing: true });
  for (const [n, p] of pending.entries()) {
    const { lines, start } = readCompleteLines(p.path, p.offset);
    let from = start;
    for (const { chunk, more } of logBatches(lines, n < pending.length - 1)) {
      if (!dryRun) {
        await post(cfg, '/ingest/logs', {
          lines: chunk.map((l) => maskEmails(l.text)),
          // Where these lines begin, so the dashboard knows ones it has already stored.
          position: { file: p.file, from },
          catching_up: more,
          ...(firstImport ? { first_import: true } : {}),
        });
      }
      if (!more) alertsChecked = true;
      save({ file: p.file, offset: chunk.at(-1).next });
      from = chunk.at(-1).next;
      sent += chunk.length;
    }
    if (!lines.length && (!state || state.file !== p.file)) save({ file: p.file, offset: p.offset });
  }
  // Only a part line was waiting (or the last file had none): still check the alerts once.
  if (!alertsChecked && !dryRun) await post(cfg, '/ingest/logs', { lines: [], catching_up: false });
  if (firstImport) save({ importing: false });

  let progress;
  try {
    const built = await buildProgress({ vrbotDir: cfg.vrbotDir, dataDir: DATA_DIR, settings, state });
    const b = built.body;
    progress = {
      full: built.full,
      rows: { build: b.build.length, research: b.research.length, training: b.training.length },
      kb: Math.round(JSON.stringify(b).length / 1024),
    };
    if (!dryRun) {
      progress.answer = await withRetry(
        () => post(cfg, '/ingest/progress', b),
        (err, wait) =>
          console.log(
            `${new Date().toISOString()} progress: ${errorText(err)}, trying again in ${wait / 1000} s`,
          ),
      );
      save({ progress: built.next });
    }
  } catch (err) {
    progress = { error: errorText(err) };
  }

  return {
    farms: accounts.length,
    enabled: accounts.filter((a) => a.enabled).length,
    lines: sent,
    state,
    progress,
    dryRun,
  };
}

function progressSummary(p) {
  if (!p) return '';
  if (p.error) return `; progress FAILED: ${p.error}`;
  const r = p.rows;
  const unmatched = p.answer?.unmatched ? `, ${p.answer.unmatched} unmatched` : '';
  return `; progress${p.full ? ' (all rows)' : ''}: ${r.build} build, ${r.research} research, ${r.training} training rows, ${p.kb} KB${unmatched}`;
}

if (require.main === module) {
  const started = new Date().toISOString();
  const dryRun = process.argv.includes('--dry-run');
  run(config(), { dryRun })
    .then((r) =>
      console.log(
        `${started} ${dryRun ? 'DRY RUN, nothing sent' : 'ok'}: ${r.farms} farms (${r.enabled} on), ` +
          `${r.lines} lines ${dryRun ? 'to send' : 'sent'}, at ${r.state?.file}:${r.state?.offset}` +
          progressSummary(r.progress),
      ),
    )
    .catch((err) => {
      console.log(`${started} FAILED: ${errorText(err)}`);
      process.exitCode = 1;
    });
}

module.exports = { run, readState, config, logBatches, maskEmails, progressSummary };
