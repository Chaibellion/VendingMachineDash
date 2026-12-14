'use strict';

// Vending Machine's rally.json (read only): one entry per rally character, rewritten at every
// Auto Rally count reset. The infirmary is only found here (docs/Auto_Rally_Plan.md §3.5):
//   "Rally Farm/0": { "Refreshes": 181, "VisitedUtc": "2026-12-13T19:25:04.94Z",
//     "Message": "Auto Rally refreshed (12/15 joined → 0). Infirmary 3 %/90 %.", … }
// Energy and potions are left out: the rally profile spends no energy.

const fs = require('fs');
const path = require('path');

const INFIRMARY_RE = /Infirmary (\d+) %\/(\d+) %/;

// rally.json's object -> [{ name, character, refreshes, visited_at, message, infirmary_pct,
// infirmary_limit_pct }]. Keys that aren't "<name>/<character>" are skipped.
function buildRally(json) {
  if (!json || typeof json !== 'object') return [];
  const out = [];
  for (const [key, v] of Object.entries(json)) {
    const m = key.match(/^(.+)\/(\d+)$/);
    if (!m || !v || typeof v !== 'object') continue;
    const message = typeof v.Message === 'string' ? v.Message.slice(0, 500) : null;
    const infirmary = message ? message.match(INFIRMARY_RE) : null;
    const visited = typeof v.VisitedUtc === 'string' ? Date.parse(v.VisitedUtc) : NaN;
    out.push({
      name: m[1],
      character: Number(m[2]),
      refreshes: Number.isInteger(v.Refreshes) ? v.Refreshes : null,
      visited_at: Number.isFinite(visited) ? visited : null,
      message,
      infirmary_pct: infirmary ? Number(infirmary[1]) : null,
      infirmary_limit_pct: infirmary ? Number(infirmary[2]) : null,
    });
  }
  return out;
}

// The file is optional: a bot without the Auto Rally tab has none (null = send nothing).
function readRally(vrbotDir) {
  try {
    return buildRally(JSON.parse(fs.readFileSync(path.join(vrbotDir, 'rally.json'), 'utf8')));
  } catch {
    return null;
  }
}

module.exports = { buildRally, readRally };
