'use strict';

// Warnings and errors no rule knows, and lines that couldn't be filed under a farm, for the
// "Bot messages we don't recognise" card on the Bot & alerts page (operator only). A bot update that
// rewords a message then shows up there instead of going missing.
//
// Lines that only differ in farm, character, number or address count as one message: names become
// <farm> or <name>, numbers N. At most MAX_ROWS messages are kept per server; the one not seen for
// the longest goes first.

const { maskEmails } = require('../../maskEmails');

const MAX_ROWS = 200;
const MAX_LENGTH = 300;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One pattern for every known farm and character name, or null without any. Longest first, so
// "Tadpole 12" is not read as "Tadpole 1".
function nameMatcher(names) {
  const known = new Set();
  for (const name of names)
    for (const part of [name, ...String(name ?? '').split('+')]) {
      const trimmed = String(part ?? '').trim();
      if (trimmed.length >= 3 && /\p{L}/u.test(trimmed)) known.add(trimmed);
    }
  if (!known.size) return null;
  const list = [...known].sort((a, b) => b.length - a.length).map(escapeRe);
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
}

// "Tadpole 12/0: Oops on 127.0.0.1:16544, 3 of 5" -> "<farm>: Oops on <address>, N of N"
function patternOf(message, names = null) {
  let text = maskEmails(message)
    .replace(/^.+?\/\d+(?=: )/, '<farm>')
    .replace(/^.+?(?= \(instance \d+\): )/, '<farm>');
  if (names) text = text.replace(names, '<name>').replace(/^<name>(?:\+<name>)*(?=: )/, '<farm>');
  return text
    .replace(/[A-Za-z]:\\\S+/g, '<path>')
    .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<address>')
    .replace(/\[[^\]\s]{1,8}\]/g, '[tag]')
    .replace(/\d+(?:[.,]\d+)*/g, 'N')
    .slice(0, MAX_LENGTH);
}

function namesOf(b) {
  if (b.nameMatcher === undefined) {
    const characters = b.db.prepare('SELECT name FROM characters WHERE name IS NOT NULL').all();
    b.nameMatcher = nameMatcher([...b.farmName.values(), ...characters.map((c) => c.name)]);
  }
  return b.nameMatcher;
}

// The text with every known farm and character name taken out.
function hideNames(b, text) {
  const names = namesOf(b);
  // "Tadpole 14" of which only "Tadpole" is known: the number goes too.
  return names ? text.replace(names, 'a farm').replace(/\ba farm \d[\w']*/g, 'a farm') : text;
}

// The bot version the stream is at: its last "VendingMachine X starting" line, or after a
// dashboard restart the newest one filed.
function botVersion(b, serverId) {
  if (b.state.botVersion === undefined) {
    const row = b.stmt.lastBotStart.get(serverId);
    b.state.botVersion = (row && (row.message.match(/^Vending Machine (\S+) started/) || [])[1]) || null;
  }
  return b.state.botVersion;
}

// kind: 'message' (no rule for it) or 'farm' (couldn't be filed: farm not known, or it failed).
function recordUnrecognised(b, serverId, { kind, level, text, line, ts }) {
  // Which farm it is about is the whole point of a 'farm' row, so that keeps its name.
  const pattern = kind === 'farm' ? maskEmails(text).slice(0, MAX_LENGTH) : patternOf(text, namesOf(b));
  const row = {
    server_id: serverId,
    kind,
    pattern,
    level,
    example: maskEmails(line).slice(0, MAX_LENGTH),
    bot_version: botVersion(b, serverId),
    ts,
  };
  if (b.stmt.seenAgain.run(row).changes) return;
  b.stmt.insertUnrecognised.run(row);
  b.stmt.trimUnrecognised.run(serverId, serverId, MAX_ROWS);
}

// "unknown farm "X"" and the like (processing_error) -> what the card says.
function problemText(error) {
  const farm = error.match(/^unknown farm "(.*)"$/);
  return farm ? `Farm not known to the dashboard: ${farm[1]}` : `Line could not be read: ${error}`;
}

module.exports = { recordUnrecognised, hideNames, problemText, patternOf, nameMatcher, MAX_ROWS };
