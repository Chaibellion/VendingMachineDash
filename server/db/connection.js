'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DEFAULT_DB_PATH = path.join(__dirname, '..', '..', 'data', 'vendingdash.sqlite');

function openDatabase(dbPath = process.env.DATABASE_PATH || DEFAULT_DB_PATH) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  // Wait up to 5 s instead of failing at once when another process (the nightly backup)
  // holds the database for a moment.
  db.pragma('busy_timeout = 5000');
  return db;
}

module.exports = { openDatabase };
