'use strict';

// Lines the shipper sends again because the answer to its last upload got lost.
//
// The shipper saves its place only after an answer, so an upload that was stored without one
// comes again on the next run: the same lines from the same place in the same file, now often
// followed by newer ones. The dashboard remembers the newest upload of each server (where it
// began, how many lines, and a fingerprint of them). When the next one begins at the same place
// with exactly those lines, they are skipped and only the rest is stored.
//
// The lines themselves are compared, not just the place, so a log file that was replaced or cut
// short never loses a line: its lines differ, and everything is stored. An older shipper sends no
// place at all, and everything it sends is stored too.

const crypto = require('crypto');

function fingerprint(lines) {
  const hash = crypto.createHash('sha256');
  for (const line of lines) hash.update(JSON.stringify(line)).update('\n');
  return hash.digest('hex');
}

const validPosition = (p) =>
  Boolean(p) && typeof p.file === 'string' && p.file !== '' && Number.isInteger(p.from) && p.from >= 0;

function resentLines(db) {
  const last = db.prepare('SELECT * FROM ingest_last_upload WHERE server_id = ?');
  const save = db.prepare(`
    INSERT INTO ingest_last_upload (server_id, file, from_offset, line_count, fingerprint, received_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(server_id) DO UPDATE SET file = excluded.file, from_offset = excluded.from_offset,
      line_count = excluded.line_count, fingerprint = excluded.fingerprint, received_at = excluded.received_at`);
  const forget = db.prepare('DELETE FROM ingest_last_upload WHERE server_id = ?');

  return {
    // How many of the first lines are stored already.
    stored(serverId, position, lines) {
      if (!validPosition(position) || !lines.length) return 0;
      const before = last.get(serverId);
      if (!before || before.file !== position.file || before.from_offset !== position.from) return 0;
      if (before.line_count > lines.length) return 0;
      return fingerprint(lines.slice(0, before.line_count)) === before.fingerprint ? before.line_count : 0;
    },
    // Call in the same transaction that stores the lines, so the two always agree.
    remember(serverId, position, lines, now) {
      if (!lines.length) return;
      if (!validPosition(position)) forget.run(serverId);
      else save.run(serverId, position.file, position.from, lines.length, fingerprint(lines), now);
    },
  };
}

module.exports = { resentLines };
