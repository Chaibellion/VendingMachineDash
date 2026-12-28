'use strict';

// Reads the lines Vending Machine has added to its daily logs since the last run.
//
// Logs are logs\vrbot-YYYYMMDD.log (one per UTC day; the bot appends across restarts).
// Progress is a byte offset into one file, so each line is sent once. Only complete
// lines (ending in "\n") are returned: a line the bot is still writing waits for the
// next run. Node opens files with shared read/write/delete access on Windows, so the
// bot is never blocked.

const fs = require('fs');
const path = require('path');

const LOG_RE = /^vrbot-\d{8}\.log$/;

function listLogFiles(dir) {
  return fs
    .readdirSync(dir)
    .filter((f) => LOG_RE.test(f))
    .sort();
}

// Complete lines of `file` from byte `offset` on. Each line carries the byte offset just
// after it, so progress can be saved line by line. `start` is where reading began.
function readCompleteLines(file, offset) {
  const size = fs.statSync(file).size;
  const start = offset > size ? 0 : offset; // file replaced or truncated: start over
  if (size === start) return { lines: [], start, restarted: offset > size };
  const buf = Buffer.alloc(size - start);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, buf, 0, buf.length, start);
  } finally {
    fs.closeSync(fd);
  }
  const lines = [];
  let lineStart = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] !== 0x0a) continue;
    let end = i;
    if (end > lineStart && buf[end - 1] === 0x0d) end--;
    let text = buf.toString('utf8', lineStart, end);
    if (lineStart === 0 && start === 0 && text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    lines.push({ text, next: start + i + 1 });
    lineStart = i + 1;
  }
  return { lines, start, restarted: offset > size };
}

// The day files a first run starts from. historyDays: 0 (or unset) = only the newest file
// (today); N = the files of the last N days, today included; 'all' = every file the bot kept.
// A day is the date in the file name (the bot names files by UTC day).
function firstRunFiles(files, historyDays, today = new Date()) {
  if (historyDays === 'all') return files;
  const days = Number(historyDays) || 0;
  if (days <= 1) return [files.at(-1)];
  const from = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (days - 1)),
  );
  const fromName = `vrbot-${from.toISOString().slice(0, 10).replace(/-/g, '')}.log`;
  const picked = files.filter((f) => f >= fromName);
  return picked.length ? picked : [files.at(-1)];
}

// The files still to read, oldest first, with where to start in each.
// state: { file, offset } from the last run, or null on the first run, which starts at the
// beginning of the newest file (today), or further back with opts.historyDays (see above).
function pendingFiles(dir, state, opts = {}) {
  const files = listLogFiles(dir);
  if (files.length === 0) return [];
  const todo =
    !state || !state.file
      ? firstRunFiles(files, opts.historyDays, opts.today).map((file) => ({ file, offset: 0 }))
      : files
          .filter((f) => f >= state.file)
          .map((f) => ({ file: f, offset: f === state.file ? state.offset : 0 }));
  return todo.map((p) => ({ ...p, path: path.join(dir, p.file) }));
}

module.exports = { listLogFiles, readCompleteLines, pendingFiles, firstRunFiles };
