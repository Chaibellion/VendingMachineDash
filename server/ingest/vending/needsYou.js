'use strict';

// "Skipped" reasons a person can do something about: the "Needs you" problems on Action Config
// (server/api/actionProblems.js). Every other skip is normal (builders busy, no event, no free
// march, …), and so is one worded in a way not listed here. This is the only list: to add a reason,
// add a line. `action` limits a rule to one action key. The list is used when the page is opened,
// so a new rule also covers results already stored.
const NEEDS_YOU = [
  {
    // "This character is in no tribe: join one in the game (Tribe Gifts, Tech and Mine need one)."
    re: /\bis in no tribe\b/i,
    advice: 'Join a tribe in the game, or switch this action off in the bot.',
  },
  {
    action: 'train',
    re: /^No training orders\b/i,
    advice: 'Give this farm training orders in the bot, or switch Train off.',
  },
];

// -> what to do about a skipped action, or null when it needs nobody.
function adviceFor(actionKey, reason) {
  const rule = NEEDS_YOU.find((r) => (!r.action || r.action === actionKey) && r.re.test(reason || ''));
  return rule ? rule.advice : null;
}

module.exports = { NEEDS_YOU, adviceFor };
