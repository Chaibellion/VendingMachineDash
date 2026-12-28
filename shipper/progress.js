'use strict';

// Reads Vending Machine's Build, Research and Training rows for POST
// /ingest/progress. Read-only towards Vending Machine:
//
//   1. vrbot.db is copied to data\vrbot-snapshot.db, and only the copy is opened, so the
//      bot's own file is never locked. The copy is integrity-checked; a copy caught
//      mid-write is retried once, then left for the next run.
//   2. Only the tables below are read, and only the columns listed. CharacterProfiles gives each
//      character's in-game ID and name, which tell characters apart.
//   3. Only rows checked since the last run are sent (state.progress.since); once a day
//      every row is sent again, so a missed push heals itself. The dashboard ignores rows
//      it already has.
//   4. The profile goals from settings.json go with every push (small).

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const TABLES = {
  characters: {
    table: 'CharacterProfiles',
    columns: ['Character', 'Name', 'GameId', 'ReadAtUtc'],
    time: 'ReadAtUtc',
  },
  build: {
    table: 'BuildStatuses',
    columns: [
      'Character',
      'CheckedAtUtc',
      'CityLevel',
      'Result',
      'RequirementsMetFor',
      'Queue1Building',
      'Queue1FinishUtc',
      'Queue2Building',
      'Queue2FinishUtc',
      'Builders',
      'SpeedupsOutSinceUtc',
    ],
  },
  research: {
    table: 'ResearchStatuses',
    columns: [
      'Character',
      'CheckedAtUtc',
      'State',
      'Result',
      'FinishUtc',
      'NextCheckUtc',
      'Goal',
      'Node',
      'Levels',
      'SpeedupsOutSinceUtc',
    ],
  },
  training: {
    table: 'TrainingOrders',
    columns: [
      'Character',
      'Troop',
      'Tier',
      'Target',
      'Trained',
      'State',
      'Result',
      'FinishUtc',
      'NextCheckUtc',
      'CheckedAtUtc',
    ],
  },
};

const FULL_EVERY_MS = 24 * 60 * 60 * 1000;
const RETRY_WAIT_MS = 2000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function copyOnce(src, dest) {
  for (const suffix of ['-wal', '-shm']) fs.rmSync(dest + suffix, { force: true });
  fs.copyFileSync(src, dest);
  if (fs.existsSync(src + '-wal')) fs.copyFileSync(src + '-wal', dest + '-wal');
  const db = new Database(dest, { readonly: true, fileMustExist: true });
  try {
    return db.pragma('quick_check', { simple: true }) === 'ok';
  } catch {
    return false;
  } finally {
    db.close();
  }
}

// Copies the bot's database; returns the snapshot's path. Throws if no good copy was made.
async function takeSnapshot(vrbotDir, dataDir, wait = RETRY_WAIT_MS) {
  const src = path.join(vrbotDir, 'vrbot.db');
  const dest = path.join(dataDir, 'vrbot-snapshot.db');
  fs.mkdirSync(dataDir, { recursive: true });
  for (let attempt = 1; attempt <= 2; attempt++) {
    // A journal file means the bot is writing right now.
    if (!fs.existsSync(src + '-journal')) {
      try {
        if (copyOnce(src, dest)) return dest;
      } catch {
        // file busy: retried below, or on the next run
      }
    }
    if (attempt === 1) await sleep(wait);
  }
  throw new Error('could not take a clean copy of vrbot.db (the bot was writing); retried next run');
}

// The rows to send from the snapshot. `since` holds the newest CheckedAtUtc already sent per
// table (the bot's own text format sorts by time); `full` sends every row.
function readRows(snapshotPath, since = {}, full = false) {
  const db = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  try {
    const out = {};
    const newest = {};
    for (const [kind, { table, columns, time = 'CheckedAtUtc' }] of Object.entries(TABLES)) {
      const have = new Set(
        db
          .prepare(`SELECT name FROM pragma_table_info(?)`)
          .all(table)
          .map((c) => c.name),
      );
      if (!have.has(time)) {
        out[kind] = [];
        continue; // table missing in this bot version
      }
      const cols = columns
        .filter((c) => have.has(c))
        .map((c) => `"${c}"`)
        .join(', ');
      const cursor = full ? null : (since[kind] ?? null);
      // Training rows not visited yet have no CheckedAtUtc: always sent (a handful; the
      // dashboard skips them while nothing changes).
      out[kind] = cursor
        ? db.prepare(`SELECT ${cols} FROM "${table}" WHERE "${time}" > ? OR "${time}" IS NULL`).all(cursor)
        : db.prepare(`SELECT ${cols} FROM "${table}"`).all();
      newest[kind] = db.prepare(`SELECT MAX("${time}") AS m FROM "${table}"`).get().m ?? since[kind] ?? null;
    }
    return { rows: out, newest };
  } finally {
    db.close();
  }
}

// Profile goals as the bot keeps them; the dashboard keeps only the goals.
function profilesFrom(settings) {
  const list = (section) => (Array.isArray(settings?.[section]?.Profiles) ? settings[section].Profiles : []);
  return { build: list('Build'), research: list('Research'), training: list('Training') };
}

// Builds the /ingest/progress payload. Returns { body, next } where `next` is the progress
// state to save once the dashboard has accepted the push.
async function buildProgress({ vrbotDir, dataDir, settings, state, now = Date.now() }) {
  const prev = state?.progress || {};
  const full = !prev.full_at || now - prev.full_at >= FULL_EVERY_MS;
  const snapshot = await takeSnapshot(vrbotDir, dataDir);
  const { rows, newest } = readRows(snapshot, prev.since, full);
  return {
    body: { ...rows, profiles: profilesFrom(settings) },
    full,
    next: { since: newest, full_at: full ? now : prev.full_at },
  };
}

module.exports = { buildProgress, takeSnapshot, readRows, profilesFrom, TABLES };
