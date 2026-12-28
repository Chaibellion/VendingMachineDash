'use strict';

// The dashboard's settings in one place: the game's rules the
// dashboard relies on. Change a rule here, not in a page. What an admin can change on the Bot & alerts
// page is in dashboardSettings.js.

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

// A farm below CH 16 is taxed at the CH 16 rate.
const LOWEST_TAXED_CH_LEVEL = 16;

// --- Visits -------------------------------------------------------------------------------

// Home's Uptime %, Success 12h and Success 24h (server/api/visitOutcome.js): a
// finished visit is a success with at most this many failed actions, or when at least this share
// of the actions that ran succeeded. Skipped actions don't count. The column tooltips
// (public/app.js) and the user guide (Farm_Table.md) name these numbers too.
const VISIT_FAILURES_ALLOWED = 1;
const VISIT_SUCCESS_SHARE = 0.75;

// Visits cut short because the bot was stopped or restarted aren't the farm's fault, so they are
// left out. Every other cut-short visit (stuck, wrong IGG ID, played elsewhere, …) is not a success.
const VISIT_REASONS_LEFT_OUT = ['bot_stopped', 'bot_restarted', 'session_ended'];

// --- Actions ------------------------------------------------------------------------------

// An action is listed as failing on Action Config once it failed this many times without working
// in between (server/api/actionProblems.js). The user guide (Action_Config.md) names it too.
const ACTION_FAILURES_SHOWN = 3;

module.exports = {
  CH_LEVEL_ENTRY,
  TAX_RATES_BY_CH_LEVEL,
  LOWEST_TAXED_CH_LEVEL,
  VISIT_FAILURES_ALLOWED,
  VISIT_SUCCESS_SHARE,
  VISIT_REASONS_LEFT_OUT,
  ACTION_FAILURES_SHOWN,
};
