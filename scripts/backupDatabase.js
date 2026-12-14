'use strict';

// Writes a dated, consistent copy of the dashboard database to backups\ and keeps the newest 14
// daily copies. Uses SQLite's online backup, so it is safe while the dashboard is running (WAL mode).
// Usage: node scripts/backupDatabase.js              daily copy (run by the \VendingDash\Backup task)
//        node scripts/backupDatabase.js --to <dir>   one copy into <dir> (the updater's pre-update
//                                                    backup); never removes anything
// Only names made by the daily run (vendingdash-YYYY-MM-DD-HH-MM.sqlite) count towards the 14, so a
// hand-named copy such as vendingdash-2026-12-14-pre-change.sqlite is never removed by it.
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const KEEP = 14;
const DAILY = /^vendingdash-\d{4}-\d\d-\d\d-\d\d-\d\d\.sqlite$/;
const root = path.join(__dirname, '..');
const source = process.env.DATABASE_PATH || path.join(root, 'data', 'vendingdash.sqlite');

async function copyTo(target) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    await db.backup(target);
  } finally {
    db.close();
  }
  console.log(`backup written: ${target} (${fs.statSync(target).size} bytes)`);
}

async function main(args = process.argv.slice(2)) {
  const toIndex = args.indexOf('--to');
  if (toIndex !== -1) {
    if (!args[toIndex + 1]) throw new Error('--to needs a folder');
    await copyTo(path.resolve(args[toIndex + 1], 'vendingdash.sqlite'));
    return;
  }

  const dir = path.join(root, 'backups');
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  await copyTo(path.join(dir, `vendingdash-${stamp}.sqlite`));

  const old = fs
    .readdirSync(dir)
    .filter((f) => DAILY.test(f))
    .sort()
    .slice(0, -KEEP);
  for (const f of old) {
    fs.unlinkSync(path.join(dir, f));
    console.log(`removed old backup: ${f}`);
  }
}

main().catch((err) => {
  console.error(`backup failed: ${err.message}`);
  process.exit(1);
});
