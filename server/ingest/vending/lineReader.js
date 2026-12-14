'use strict';

// Reads one raw Vending Machine log line.
//
// Vending Machine logs through Serilog's default file format:
//   2026-11-20 15:22:08.851 +00:00 [INF] Cowboy Frog/0: resources "Success" — Food 98.4M, …
// Anything without that prefix is a continuation of the previous entry: an exception
// type and its stack frames, or the untimestamped per-turn summary line.
// See docs/intake/Vending_Log_Report.md ("Line format").

const ENTRY_RE =
  /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}\.\d{3}) ([+-]\d{2}:\d{2}) \[(VRB|DBG|INF|WRN|ERR|FTL)\] (.*)$/;

// Serilog's three-letter levels mapped onto the names the dashboard already filters on
// (raw_log_lines.level: the Logs page reads WARNING / ERROR).
const LEVELS = {
  VRB: 'DEBUG',
  DBG: 'DEBUG',
  INF: 'INFO',
  WRN: 'WARNING',
  ERR: 'ERROR',
  FTL: 'ERROR',
};

// Parses a timestamped entry. Returns null for continuation lines.
function parseEntry(raw) {
  const m = typeof raw === 'string' ? raw.match(ENTRY_RE) : null;
  if (!m) return null;
  const [, date, time, offset, lvl, message] = m;
  return {
    ts: Date.parse(`${date}T${time}${offset}`),
    level: LEVELS[lvl],
    message: message.trim(),
  };
}

function isEntry(raw) {
  return typeof raw === 'string' && ENTRY_RE.test(raw);
}

// "System.TimeoutException: MuMu instance 58 did not finish booting within 180 seconds."
// Returns { type, text } for the first line of an exception, otherwise null.
function parseExceptionHeader(raw) {
  const m = typeof raw === 'string' ? raw.match(/^([A-Za-z_][\w.]*(?:Exception|Error)): ?(.*)$/) : null;
  return m ? { type: m[1], text: m[2].trim() } : null;
}

module.exports = { parseEntry, isEntry, parseExceptionHeader, LEVELS };
