'use strict';

// The dashboard's settings in one place (docs/Code_Review.md step 11): the game's rules the
// dashboard relies on, and the time zone it falls back to. Change a rule here, not in a page.

// --- Time zone ----------------------------------------------------------------------------

// Each viewer sees "today" and every time in their own browser's time zone; the browser sends
// it with each request (X-Time-Zone). This zone is only for a request without one, such as a
// script. An IANA name (e.g. "Europe/London"); DEFAULT_TIME_ZONE in .env overrides it.
const DEFAULT_TIME_ZONE = process.env.DEFAULT_TIME_ZONE || 'UTC';

// --- Game rules ---------------------------------------------------------------------------

// The Chief's Hall (CH) levels a person can type in by hand on the Resources page. Levels the
// bot reads itself can go higher (chLevel.js).
const CH_LEVEL_ENTRY = { min: 16, max: 25 };

// Supply tax by CH level, from the game's Tribe Hall tables. 16–25 are the base levels. Vending
// Machine reads levels past 25 as 26, 27, …: these are the Dragon Crystal I levels (26 = Dragon
// Crystal I-1 … 30 = I-5). Higher levels have no rate yet.
const TAX_RATES_BY_CH_LEVEL = {
  16: 0.35,
  17: 0.32,
  18: 0.3,
  19: 0.25,
  20: 0.22,
  21: 0.18,
  22: 0.15,
  23: 0.13,
  24: 0.11,
  25: 0.1,
  26: 0.0985,
  27: 0.097,
  28: 0.095,
  29: 0.093,
  30: 0.09,
};

// A farm below CH 16 is taxed at the CH 16 rate (owner, 2026-12-05).
const LOWEST_TAXED_CH_LEVEL = 16;

module.exports = {
  DEFAULT_TIME_ZONE,
  CH_LEVEL_ENTRY,
  TAX_RATES_BY_CH_LEVEL,
  LOWEST_TAXED_CH_LEVEL,
};
