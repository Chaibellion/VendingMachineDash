'use strict';

// The tribe shown on Home and Resources: the tag corrected by hand (tribe_manual), else the bot's
// reading (tribe). Migration 025. tribe_none: the game said the character is in no tribe, as opposed
// to not read yet (tribe_at is the time of the newest reading).

const MAX_TAG = 10;

// The tribe fields of an API row, from a farms or characters row.
function tribeFields(row) {
  return {
    tribe: row.tribe_manual ?? row.tribe,
    tribe_read: row.tribe,
    tribe_none: row.tribe === null && row.tribe_at !== null,
    tribe_edited: row.tribe_manual !== null,
  };
}

// A typed tag as it is stored: in brackets like the bot's own, so "DoFT" and "[DoFT]" are the
// same tribe. Null when it isn't a usable tag.
function parseTag(value) {
  if (typeof value !== 'string') return null;
  const tag = value
    .trim()
    .replace(/^\[(.*)\]$/, '$1')
    .trim();
  if (!tag || tag.length > MAX_TAG || /[[\]<>\p{Cc}]/u.test(tag)) return null;
  return `[${tag}]`;
}

module.exports = { MAX_TAG, tribeFields, parseTag };
