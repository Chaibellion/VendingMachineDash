'use strict';

// "Today" in the viewer's own time zone (docs/Code_Review.md step 11, finding D4). The browser
// sends its IANA zone name (e.g. "Europe/London") in the X-Time-Zone header; a request without
// one, or with a name this server doesn't know, uses DEFAULT_TIME_ZONE (server/settings.js).
// Uses Node's built-in time zone data (Intl), so there is nothing to install or keep updated
// by hand.

const { DEFAULT_TIME_ZONE } = require('../settings');

const HOUR_MS = 60 * 60 * 1000;
const formatters = new Map();

// The zone's own name if this server knows it, else null.
function validTimeZone(name) {
  if (typeof name !== 'string' || !name || name.length > 64) return null;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: name }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

// The time zone a request asks for, else the default.
function requestTimeZone(req) {
  return validTimeZone(req.get('X-Time-Zone')) || validTimeZone(DEFAULT_TIME_ZONE) || 'UTC';
}

function formatter(tz) {
  if (!formatters.has(tz)) {
    formatters.set(
      tz,
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      }),
    );
  }
  return formatters.get(tz);
}

// The wall-clock reading in `tz` at instant `ms`, as if it were UTC (whole seconds).
function wallClock(tz, ms) {
  const p = {};
  for (const { type, value } of formatter(tz).formatToParts(ms)) p[type] = Number(value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

// How far `tz` is ahead of UTC at instant `ms`.
const offsetAt = (tz, ms) => wallClock(tz, ms) - Math.floor(ms / 1000) * 1000;

const dayOf = (wall) => Math.floor(wall / (24 * HOUR_MS));

// The first instant of the calendar day that `now` falls on in `tz`. Usually local midnight;
// on a day whose clocks jump forward at midnight, the moment they jump (local 01:00); on one
// whose clocks go back at midnight, the first of the two midnights.
function startOfDay(now, tz) {
  const midnight = dayOf(wallClock(tz, now)) * 24 * HOUR_MS; // local midnight, read as UTC
  const offsets = new Set([
    offsetAt(tz, midnight - offsetAt(tz, now)),
    offsetAt(tz, midnight - 15 * HOUR_MS),
    offsetAt(tz, midnight + 15 * HOUR_MS),
  ]);
  const onTheDay = [...offsets]
    .map((o) => midnight - o)
    .filter((t) => dayOf(wallClock(tz, t)) === dayOf(midnight));
  return onTheDay.length ? Math.min(...onTheDay) : midnight - offsetAt(tz, now);
}

module.exports = { validTimeZone, requestTimeZone, startOfDay };
