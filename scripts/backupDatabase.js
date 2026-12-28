'use strict';

// Writes a dated, consistent copy of the dashboard database to backups\ and keeps the newest 14
// daily copies. Uses SQLite's online backup, so it is safe while the dashboard is running (WAL mode).
// Both kinds of copy take the custom themes (themes.json beside the database) along, when there are any.
// Usage: node scripts/backupDatabase.js              daily copy (run by the \VendingDash\Backup task)
//        node scripts/backupDatabase.js --to <dir>   one copy into <dir> (the updater's pre-update
//                                                    backup); never removes anything
// Only names made by the daily run (vendingdash-YYYY-MM-DD-HH-MM.sqlite, themes-….json with the same
// date) count towards the 14, each kind on its own, so a hand-named copy such as
// vendingdash-2026-12-14-pre-change.sqlite is never removed by it.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const KEEP = 14;
const DAILY = [/^vendingdash-\d{4}-\d\d-\d\d-\d\d-\d\d\.sqlite$/, /^themes-\d{4}-\d\d-\d\d-\d\d-\d\d\.json$/];
const root = path.join(__dirname, '..');

async function copyTo(source, target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
  console.log(`backup written: ${target} (${fs.statSync(target).size} bytes)`);
}

function copyThemes(source, target) {
  const themes = path.join(path.dirname(source), 'themes.json');
  if (!fs.existsSync(themes)) return;
  fs.copyFileSync(themes, target);
  console.log(`backup written: ${target}`);
}

// One copy into `dir` under the files' own names. Never removes anything.
async function backupTo(source, dir) {
  await copyTo(source, path.join(dir, 'vendingdash.sqlite'));
  copyThemes(source, path.join(dir, 'themes.json'));
}

async function dailyBackup(source, dir, now = new Date()) {
  const stamp = now.toISOString().replace(/[:T]/g, '-').slice(0, 16);
  await copyTo(source, path.join(dir, `vendingdash-${stamp}.sqlite`));
  copyThemes(source, path.join(dir, `themes-${stamp}.json`));

  for (const daily of DAILY) {
    const old = fs
      .readdirSync(dir)
      .filter((f) => daily.test(f))
      .sort()
      .slice(0, -KEEP);
    for (const f of old) {
      fs.unlinkSync(path.join(dir, f));
      console.log(`removed old backup: ${f}`);
    }
  }
}

async function main(args = process.argv.slice(2)) {
  const source = process.env.DATABASE_PATH || path.join(root, 'data', 'vendingdash.sqlite');
  const toIndex = args.indexOf('--to');
  if (toIndex !== -1) {
    if (!args[toIndex + 1]) throw new Error('--to needs a folder');
    await backupTo(source, path.resolve(args[toIndex + 1]));
    return;
  }
  await dailyBackup(source, path.join(root, 'backups'));
}

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  main().catch((err) => {
    console.error(`backup failed: ${err.message}`);
    process.exit(1);
  });
}

module.exports = { backupTo, dailyBackup };
