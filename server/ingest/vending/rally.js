'use strict';

// The Auto Rally tab's log lines: read into rally_events, with the
// ones worth reading in the activity log also written to log_events.
//
// A rally visit is one long "rally" routine. Every 3–8 minutes it opens Tribe → War → Auto Rally,
// reads how many rallies the game joined ("12/15"), resets that count, checks the infirmary and
// starts a rally of its own on a Niflung Leader. Rallies joined are counted from the resets: each
// reset clears the game's count, so every joined rally is counted once.
//
// This runs next to the normal handling of a line (entryHandlers.js), never instead of it: the
// visit's own "rally "Success" — …" line is still an action result for the Performance page.

const { maskEmails } = require('../../maskEmails');

// "<Farm>/<c>: " in front of every rally line.
const WHO = '^(.+?)\\/(\\d+): ';
const re = (body) => new RegExp(`${WHO}${body}`);
const num = (v) => (v === undefined ? null : Number(v));

// Problem lines: code -> how to spot it. The activity log shows the bot's own words.
const PROBLEMS = [
  { code: 'broken_rendering', re: re("MuMu on \\S+ isn't drawing the game's pictures") },
  { code: 'war_not_opened', re: re('Auto Rally: Tribe → War did not open$') },
  { code: 'panel_not_opened', re: re('Auto Rally: Auto Rally did not open$') },
  { code: 'reset_missing', re: re("Auto Rally: Auto Rally's refresh did not ask to reset the count$") },
  { code: 'no_setup', re: re('Rally on \\S+: Rally opened no setup$') },
  { code: 'presets_out', re: re('own rally: every ticked preset is out$') },
  { code: 'map_no_zoom', re: re("Rally on \\S+: the map didn't zoom onto the target$") },
  { code: 'title_unread', re: re("The rally target's title read as ") },
];

const RULES = [
  {
    kind: 'joined_reset',
    re: re('Auto Rally on \\S+: reset (\\d+)\\/(\\d+) joined to 0$'),
    map: (m) => ({ joined: num(m[3]), cap: num(m[4]) }),
  },
  {
    kind: 'check',
    re: re('Auto Rally is running, (\\d+)\\/(\\d+) rallies joined\\b'),
    map: (m) => ({ joined: num(m[3]), cap: num(m[4]) }),
  },
  {
    // "Rally started on 127.0.0.1:17088: level 16 Niflung Leader at ? (preset 1, departs at 100 %)".
    // The shorter "own rally started on level 16 Niflung Leader" that follows it repeats it.
    kind: 'own_started',
    re: re(
      'Rally started on \\S+: level (\\d+) (.+?) at \\S+(?: \\(preset (\\d+)(?:, departs at \\d+ %)?\\))?$',
    ),
    map: (m) => ({ level: num(m[3]), detail: m[4], preset: num(m[5]) }),
  },
  { kind: 'own_running', re: re('own rally still running$'), map: () => ({}) },
  { kind: 'no_target', re: re('no target of level (.+)$'), map: (m) => ({ detail: m[3] }) },
  {
    kind: 'own_failed',
    re: re("own rally didn't start(?: \\((.+)\\))?$"),
    map: (m) => ({ detail: m[3] || null }),
  },
  {
    // The visit's end: rally "Success" — Main rally: 18 rallies of its own; ended because …
    kind: 'visit_result',
    re: re('rally "(Success|Skipped|Failed)"(?: — (.*))?$'),
    map: (m) => {
      const detail = (m[4] || '').trim();
      const own = detail.match(/(\d+) rall(?:y|ies) of its own/);
      const ownStarted = /Own rally started on level (\d+)/.exec(detail);
      return {
        code: m[3].toLowerCase(),
        own: own ? Number(own[1]) : ownStarted ? 1 : null,
        detail: detail || null,
      };
    },
  },
  {
    kind: 'visit_result',
    re: re('rally stopped by Pause; it runs again at the next visit$'),
    map: () => ({ code: 'paused', own: null, detail: 'Stopped by Pause; it runs again at the next visit' }),
  },
];

// -> { farm, character, kind, joined, cap, level, preset, own, code, detail, text } or null.
// `text` is the line without its "<Farm>/<c>: " prefix.
function classifyRally(message) {
  const base = (m) => ({ farm: m[1], character: Number(m[2]), text: message.slice(m[0].indexOf(': ') + 2) });
  for (const p of PROBLEMS) {
    const m = message.match(p.re);
    if (m) return { ...empty(), ...base(m), kind: 'problem', code: p.code, detail: base(m).text };
  }
  for (const r of RULES) {
    const m = message.match(r.re);
    if (m) return { ...empty(), ...base(m), kind: r.kind, ...r.map(m) };
  }
  return null;
}

function empty() {
  return { joined: null, cap: null, level: null, preset: null, own: null, code: null, detail: null };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// What a rally line adds to the activity log: { type, level, message } or null (most cycle
// lines are routine and stay in rally_events only).
function rallyLogEvent(ev) {
  switch (ev.kind) {
    case 'own_started':
      return {
        type: 'rally_started',
        level: 'success',
        message: `Own rally started on level ${ev.level} ${ev.detail}${ev.preset ? ` (preset ${ev.preset})` : ''}`,
      };
    case 'joined_reset':
      return {
        type: 'rally_joined',
        level: 'info',
        message: `Auto Rally joined ${plural(ev.joined, 'rally', 'rallies')} since the last check (${ev.joined}/${ev.cap}, count reset)`,
      };
    case 'visit_result':
      return {
        type: 'rally_visit',
        level: ev.code === 'success' ? 'success' : ev.code === 'paused' ? 'info' : 'warning',
        message: `Rally visit ${ev.code === 'paused' ? 'paused' : ev.code} — ${ev.detail || 'no details'}`,
      };
    case 'problem':
      return { type: 'rally_problem', level: 'warning', message: ev.text };
    default:
      return null;
  }
}

// Files one classified rally line (`rawId`: its raw_log_lines row). A line already filed (the
// backfill running over lines read before) changes nothing. Returns an error string when the
// farm is unknown, else null.
function recordRally(b, rawId, serverId, ev, ts) {
  const { farmOf, logEvent } = require('./batch');
  const farmId = farmOf(b, ev.farm);
  if (!farmId) return `unknown farm "${ev.farm}"`;
  const { changes } = b.stmt.insertRally.run(
    rawId,
    serverId,
    farmId,
    ts,
    ev.kind,
    ev.joined,
    ev.cap,
    ev.level,
    ev.preset,
    ev.own,
    ev.code,
    ev.detail === null ? null : maskEmails(String(ev.detail)).slice(0, 500),
  );
  if (!changes) return null;
  const log = rallyLogEvent(ev);
  if (log) logEvent(b, serverId, farmId, log.type, log.level, log.message, ts);
  return null;
}

module.exports = { classifyRally, rallyLogEvent, recordRally, PROBLEMS };
