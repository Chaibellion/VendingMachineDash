'use strict';

if (require.main === module) require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { openDatabase } = require('./connection');

function migrate(db = openDatabase()) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const applied = new Set(
    db
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((row) => row.version),
  );

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const runMigration = db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(file, Date.now());
    });
    runMigration();
    console.log(`Applied migration: ${file}`);
  }

  return db;
}

if (require.main === module) {
  migrate();
  console.log('Migrations complete.');
}

module.exports = { migrate };
