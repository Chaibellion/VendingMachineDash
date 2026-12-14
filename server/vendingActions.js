'use strict';

// Vending Machine's actions: the one place their names and order live.
//
// An action's key is the bot's own action name, lower-cased ("mail", "tribeshop"), as
// it appears in settings.json (Accounts[].Actions) and in log lines
// ("<Farm>/0: mail "Success" — …"). The list follows the bot's routine order.
//
// Expandable on purpose: an action the bot adds later needs no code change. It is
// stored under its own key, shown with a name made from the key ("newthing" ->
// "Newthing", "auto_rally" -> "Auto Rally") and sorted after the known ones. To give it
// a better name or place, add one line below.
const ACTIONS = [
  { key: 'codes', name: 'Gift Codes' },
  { key: 'mail', name: 'Mail' },
  { key: 'gifts', name: 'Tribe Gifts' },
  { key: 'tech', name: 'Tribe Tech' },
  { key: 'summon', name: 'Hero Summon' },
  { key: 'prosperity', name: 'Prosperity' },
  { key: 'resources', name: 'Resource Count' },
  { key: 'build', name: 'Build' },
  { key: 'research', name: 'Research' },
  { key: 'train', name: 'Train' },
  { key: 'mercenaries', name: 'Mercenaries' },
  { key: 'tribeshop', name: 'Tribe Shop' },
  { key: 'prosperityshop', name: 'Prosperity Shop' },
  { key: 'buffs', name: 'Buffs' },
  { key: 'mine', name: 'Tribe Mine' },
  { key: 'gather', name: 'Gather' },
  { key: 'niflung', name: 'Niflung Hunt' },
];

const BY_KEY = new Map(ACTIONS.map((a, i) => [a.key, { ...a, order: i }]));

// The bot's action name -> stored key.
function actionKey(name) {
  return String(name)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function isKnownAction(key) {
  return BY_KEY.has(key);
}

function actionName(key) {
  const known = BY_KEY.get(key);
  if (known) return known.name;
  return key
    .split('_')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

// Sort comparator: known actions in routine order, then new ones alphabetically.
function compareActions(a, b) {
  const oa = BY_KEY.has(a) ? BY_KEY.get(a).order : Infinity;
  const ob = BY_KEY.has(b) ? BY_KEY.get(b).order : Infinity;
  return oa === ob ? a.localeCompare(b) : oa - ob;
}

module.exports = { ACTIONS, actionKey, actionName, isKnownAction, compareActions };
