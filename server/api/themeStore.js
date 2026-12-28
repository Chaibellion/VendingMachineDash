'use strict';

// The custom themes, the hidden ones and the default, in themes.json beside the database (data\,
// which git ignores):
//   { "custom": [{ id, name, base, colors: { "--bg-base": "#…", … }, manual: ["--…"] }],
//     "hidden": ["mono", "c-…"],
//     "defaultId": "forest" }
//   base       the built-in theme it goes back to; gives the starting value of the status colours
//   manual     the shades set by hand, which no longer follow the main colours
//   defaultId  the theme everyone sees until they pick their own
// No file yet means no custom themes, nothing hidden and the built-in default.

const fs = require('fs');
const path = require('path');
const { parseThemeFile } = require('./themeCheck');

// Something in the file is wrong. `good` is what could still be read, or null. Kept apart from other
// errors (such as a file that is locked for a moment), because only this one may be repaired.
class DamagedThemesError extends Error {
  constructor(message, good = null) {
    super(message);
    this.good = good;
  }
}

function parseText(text) {
  let parsed;
  try {
    // Notepad may save the file with a byte order mark in front, which JSON.parse refuses.
    parsed = parseThemeFile(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch (err) {
    throw new DamagedThemesError(err.message);
  }
  const { data, problems } = parsed;
  if (problems.length) throw new DamagedThemesError(problems.join('; '), data);
  return data;
}

function readThemes(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return parseText('{}');
    throw err;
  }
  return parseText(text);
}

// Written to a second file first, then renamed over: a crash half-way leaves the old one whole.
function writeThemes(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

// Keeps the damaged file under another name and goes on with the good part of it. Returns that name.
function repairThemes(file, good) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const aside = path.join(path.dirname(file), `themes-damaged-${stamp}.json`);
  fs.renameSync(file, aside);
  if (good) writeThemes(file, good);
  return path.basename(aside);
}

function fileStore(file) {
  return {
    read: () => readThemes(file),
    write: (data) => writeThemes(file, data),
    repair: (good) => repairThemes(file, good),
  };
}

// For a database that only lives in memory (tests): the themes do too, and can't be damaged.
function memoryStore() {
  let text = '{}';
  return { read: () => parseText(text), write: (data) => (text = JSON.stringify(data)) };
}

function themeStoreFor(db) {
  return db.memory ? memoryStore() : fileStore(path.join(path.dirname(db.name), 'themes.json'));
}

module.exports = { DamagedThemesError, fileStore, themeStoreFor };
