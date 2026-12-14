'use strict';

// What each kind of Vending Machine log line becomes on the dashboard (owner, 2026-12-05):
//   alert    a problem the bot could not fix itself: an unread alert in the Alerts inbox (level "error")
//   warning  a problem the bot handled, or a one-off failure: an activity-log entry (level "warning")
//   success  a good outcome: an activity-log entry (level "success")
//   ignore   routine detail or a repeat of another line: stays in the raw log only
//
// Lines with their own handling in index.js keep it; their outcome is listed here so the whole
// scheme reads in one place:
//   turn completed ("turn done")                        success  run_completed
//   Vending Machine started / stopped farming           success / warning  session_start / session_end
//   action "Failed"                                     warning  action_failed
//   action "Skipped" for a reason in SKIP_RULES below   warning  (rule's type)
//   stuck, recovering (restart the game / instance)     warning  recovery
//   MuMu instance restarted                             warning  instance_restart
//   account used on another device                      warning  played_elsewhere
//   logged-in IGG ID unreadable                         warning  account_unreadable
//   logged into a different IGG ID                      ignore   (expected on the mik farms; owner, 2026-12-07)
//   still stuck after restarts; farm skipped this turn  alert    turn_skipped
//   turn on instance N failed                           alert    turn_failed
//
// Everything else is matched against RULES below, first match wins. An [ERR] line that matches no
// rule still becomes an alert (bot_error), so a new kind of error is never missed; an unmatched
// warning or info line is ignored. Add a rule when the bot adds a new message worth showing.

const RULES = [
  // Login problems the bot can't fix: a person has to act.
  {
    type: 'login_rejected',
    outcome: 'alert',
    re: /IGG did not accept the login|IGG says the password for .+ is wrong/,
  },
  // The emulator is down for good: the bot asks for a restart.
  {
    type: 'instances_not_booting',
    outcome: 'alert',
    re: /^Instances don't boot, even after restarting MuMu/,
  },
  { type: 'disk_full', outcome: 'alert', re: /disk [\d.]+ GB, over the [\d.]+ GB limit/ },
  // A character of a two-character farm missed its turn.
  {
    type: 'character_skipped',
    outcome: 'alert',
    re: /switch to the second starred character failed; it is skipped|could not switch to the first starred character; skipping/,
  },

  // Login hiccups the bot fixes itself by logging in again.
  { type: 'login', outcome: 'warning', re: /this account must log in again|The game lost its connection on/ },
  // PC / emulator trouble the bot recovers from (MuMu, ADB).
  { type: 'pc_trouble', outcome: 'ignore', re: /^Restarting MuMu's main program/ }, // repeats the line before it
  {
    type: 'pc_trouble',
    outcome: 'warning',
    re: /MuMuManager .* gave no answer|lost the connection to ADB|could not reconnect to ADB|The ADB server stopped answering|instances in a row did not boot|more instances did not boot after restarting ADB/,
  },
  // The game got stuck on a screen and the bot worked its way out.
  {
    type: 'game_stuck',
    outcome: 'warning',
    re: /Back keeps reaching 'Exit the game\?'|Could not reach ".*" within \d+ steps|Ivana (?:says|waits)|the game is still stuck after its restart|the game got stuck|ignored \d+ taps on the map button|Restarting the game on/,
  },
  // Two-character farms: switching characters went wrong but the turn went on.
  {
    type: 'character_switch',
    outcome: 'warning',
    re: /Character switch stopped|After switching, .+ is active instead|no starred character active|could not read its character names/,
  },
];

// A "Skipped" action is normally routine (not due, nothing to do) and ignored. These skips need a
// person instead, so they become warnings (owner, 2026-12-05). Matched on the action key and the bot's
// reason after the "—".
const SKIP_RULES = [
  // Tribe research: nobody (R4/R5) has picked the next recommended research, or the recommended one is
  // full. The bot can't tell "full" from "no donation chances left" in the second line.
  {
    type: 'tribe_research',
    action: 'tech',
    re: /No recommended skill \(thumbs-up\) visible|the recommended skill is full/,
    message: (detail) => `Tribe Tech skipped — ${detail}`,
  },
];

// -> { type, message } when a skipped action should be a warning, else null.
function categorizeSkip(actionKey, detail) {
  const rule = SKIP_RULES.find((r) => r.action === actionKey && r.re.test(detail || ''));
  return rule ? { type: rule.type, message: rule.message(detail) } : null;
}

// -> { type, outcome } for a line without its own handling.
function categorize(message, level) {
  for (const rule of RULES) if (rule.re.test(message)) return { type: rule.type, outcome: rule.outcome };
  return level === 'ERROR' ? { type: 'bot_error', outcome: 'alert' } : { type: 'other', outcome: 'ignore' };
}

module.exports = { categorize, categorizeSkip, RULES, SKIP_RULES };
