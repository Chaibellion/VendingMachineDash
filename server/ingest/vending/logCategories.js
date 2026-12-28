'use strict';

// What each kind of Vending Machine log line becomes on the dashboard:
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
//   logged into a different IGG ID                      ignore   (can be on purpose)
//   played another farm's character by mistake           warning  wrong_character (server/characterStore.js)
//   still stuck after restarts; farm skipped this turn  alert    turn_skipped
//   turn on instance N failed                           alert    turn_failed
//   two instances share one game device ID              alert    device_id_shared (one open per instance;
//                                                                closes once no other has its ID)
//   "must log in again" right after a new device ID     ignore   (the new ID causes it)
//   turn skipped: IGG ID not found / not confirmed      alert    igg_id_missing (SKIPPED_TURN_RULES;
//                                                                one unread per farm)
//
// Everything else is matched against RULES below, first match wins. An [ERR] line that matches no
// rule still becomes an alert (bot_error), so a new kind of error is never missed. It and an
// unmatched warning are also listed on the "Bot messages we don't recognise" card (unrecognised.js);
// an unmatched info line is ignored. When the bot adds a message, add a rule: one worth showing to
// RULES, a routine one to ROUTINE.

const DAY_MS = 24 * 60 * 60 * 1000;

const RULES = [
  // Login problems the bot can't fix: a person has to act.
  {
    type: 'login_rejected',
    outcome: 'alert',
    re: /IGG did not accept the login|IGG says the password for .+ is wrong/,
  },
  // Bot 1.1: the farm isn't tried again until its IGG ID is filled in. The bot writes up to three
  // lines each time and may repeat them every visit, so one unread alert per farm is enough.
  {
    type: 'login_held',
    outcome: 'alert',
    once: true,
    re: /its login is held \(|This e-mail has several IGG IDs/,
  },
  // The reminder on later visits: the hold itself is already an alert.
  { type: 'login_held', outcome: 'warning', re: /its login is held, so it isn't opened/ },
  {
    type: 'login_page_failed',
    outcome: 'alert',
    re: /Could not open IGG's login page|Logged in to .+ but did not reach the World Map/,
  },
  { type: 'turn_frozen', outcome: 'alert', re: /the frozen turn did not stop within/ },
  // The emulator is down for good: the bot asks for a restart.
  {
    type: 'instances_not_booting',
    outcome: 'alert',
    re: /^Instances don't boot, even after restarting MuMu/,
  },
  // The bot repeats this for as long as the disk is full: one alert a day per farm.
  {
    type: 'disk_full',
    outcome: 'alert',
    every: DAY_MS,
    re: /disk [\d.]+ GB, over the [\d.]+ GB limit/,
  },
  // A character of a two-character farm missed its turn. Bot 1.1 names the character.
  {
    type: 'character_skipped',
    outcome: 'alert',
    re: /switch to the (?:second starred character|starred character .+) failed; it is skipped|could not switch to the first starred character; skipping/,
  },

  // Login hiccups the bot fixes itself by logging in again.
  { type: 'login', outcome: 'warning', re: /this account must log in again|The game lost its connection on/ },
  // PC / emulator trouble the bot recovers from (MuMu, ADB).
  { type: 'pc_trouble', outcome: 'ignore', re: /^Restarting MuMu's main program/ }, // repeats the line before it
  {
    type: 'pc_trouble',
    outcome: 'warning',
    re: /MuMuManager .* gave no answer|lost the connection to ADB|could not reconnect to ADB|The ADB server stopped answering|instances in a row did not boot|more instances did not boot after restarting ADB|MuMu has answered from its files instead of its main program/,
  },
  // A restart that took force or didn't help. When nothing is left to try, the bot skips the farm's
  // turn, and that line is the alert (turn_skipped).
  {
    type: 'restart_problem',
    outcome: 'warning',
    re: /MuMu instance \d+ didn't close .*ending its process|could not restart the (?:game|MuMu instance)$/,
  },
  {
    type: 'name_taken',
    outcome: 'warning',
    re: /the game names it .+, but another account already has that name; not renamed/,
  },
  // The farms of a tribe give nothing until an R4 or R5 picks a skill; the bot says so once a day.
  { type: 'tribe_research', outcome: 'warning', re: /Tribe \S+ has no recommended skill/ },
  // The game got stuck on a screen and the bot worked its way out.
  {
    type: 'game_stuck',
    outcome: 'warning',
    re: /Back keeps reaching 'Exit the game\?'|Could not reach ".*" within \d+ steps|Ivana (?:says|waits)|the game is still stuck after its restart|the game got stuck|ignored \d+ taps on the map button|Restarting the game on/,
  },
  // Characters and stars don't match what the bot expects, but the turn went on.
  {
    type: 'character_switch',
    outcome: 'warning',
    re: /Character switch stopped|After switching, .+ is active instead|no starred character active|could not read its character names|the names on the cards \(.*\) don't match the known characters|the character logged in isn't starred, but another one on this IGG ID is|set to \d+ characters?, but .+ is starred too/,
  },
];

// Known warnings that need nobody: the bot tries again by itself, or another line says it better.
// Listed so that they don't count as unrecognised.
const ROUTINE = [
  /No free march at the Staging Post/,
  /Prosperity shop: .+: the popup with "x\w+" wasn't read/,
  // One more try of an action; when that fails too, its own "Failed" line is shown.
  /the game is stuck on a screen the bot can't leave, so it restarts the game and tries the action once more/,
  /Tribe Mine attempt \d+ of \d+ failed .*trying again/,
  /Tribe Mine on \S+: the coordinate link was tapped, but/,
  /Tribe Resource Center on \S+: City Territory did not open/,
  /sending a ".+" march got stuck \(attempt \d+ of \d+\); trying again/,
  /".+": Train did not start a batch; closing the window and trying once more/,
  /Hire left the \d+ cards as they were/,
  /city plate read as /,
  /Label search: could not get back to the City/,
  // The start of the game and the login.
  /A HELP note with Confirm shows during the game start/,
  /Still loading after \d+ s on /,
  /The game froze on its loading screen on /,
  /The game's loading screen on \S+ stayed on a full bar/,
  /IGG's ID list stayed \d+ s after the pick/,
  /The IGG ID on Manage Account was unreadable/, // followed by the skipped turn
  /the game is logged in to IGG ID \d+, not \d+; logging in to the right account/,
  /could not switch to .+ first; the active character plays first/,
  /: Restarting MuMu's main program/,
  /: error while farming$/, // followed by "stuck (…); recovering"
];

// A "Skipped" action is normally routine (not due, nothing to do) and ignored. These skips need a
// person instead, so they become warnings. Matched on the action key and the bot's
// reason after the "—".
const SKIP_RULES = [
  // Tribe research: nobody (R4/R5) has picked the next recommended research, or the recommended one is
  // full. The bot can't tell "full" from "no donation chances left" in the second line.
  {
    type: 'tribe_research',
    action: 'tech',
    // "The tribe has no recommended skill: …" since bot 1.1.2.
    re: /No recommended skill \(thumbs-up\) visible|The tribe has no recommended skill|the recommended skill is full/,
    message: (detail) => `Tribe Tech skipped — ${detail}`,
  },
];

// -> { type, message } when a skipped action should be a warning, else null.
function categorizeSkip(actionKey, detail) {
  const rule = SKIP_RULES.find((r) => r.action === actionKey && r.re.test(detail || ''));
  return rule ? { type: rule.type, message: rule.message(detail) } : null;
}

// "<Farm>: skipped this turn (reason)", for the reasons that no other line reports.
const SKIPPED_TURN_RULES = [
  {
    type: 'igg_id_missing',
    re: /IGG ID was not found or not confirmed/,
    message: 'Skipped this turn: its IGG ID was not found or not confirmed',
  },
];

// -> { type, message } when a skipped turn should be an alert, else null.
function categorizeSkippedTurn(reason) {
  const rule = SKIPPED_TURN_RULES.find((r) => r.re.test(reason));
  return rule ? { type: rule.type, message: rule.message } : null;
}

// -> { type, outcome } for a line without its own handling; `once` when one unread alert per
// farm is enough, `every` (ms) when one per farm in that time is; `unknown` when no rule knows it.
function categorize(message, level) {
  for (const { re, ...rule } of RULES) if (re.test(message)) return rule;
  if (ROUTINE.some((re) => re.test(message)) && level !== 'ERROR')
    return { type: 'routine', outcome: 'ignore' };
  if (level === 'ERROR') return { type: 'bot_error', outcome: 'alert', unknown: true };
  if (level === 'WARNING') return { type: 'other', outcome: 'ignore', unknown: true };
  return { type: 'other', outcome: 'ignore' };
}

module.exports = { categorize, categorizeSkip, categorizeSkippedTurn, RULES, ROUTINE, SKIP_RULES };
