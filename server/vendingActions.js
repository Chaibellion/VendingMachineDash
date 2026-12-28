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
//
// `short` is for narrow column titles (Action Config), only where the name is too long for one.
const ACTIONS = [
  { key: 'codes', name: 'Gift Codes' },
  { key: 'wolfking', name: 'Wolf King' },
  { key: 'mail', name: 'Mail' },
  { key: 'gifts', name: 'Tribe Gifts' },
  { key: 'tech', name: 'Tribe Tech' },
  { key: 'summon', name: 'Hero Summon' },
  { key: 'prosperity', name: 'Prosperity' },
  { key: 'dungeon', name: 'Mystic Realm' },
  { key: 'dailypack', name: 'Daily Pack' },
  { key: 'monthlypack', name: 'Monthly Pack' },
  { key: 'resources', name: 'Resource Count', short: 'Resources' },
  { key: 'build', name: 'Build' },
  { key: 'research', name: 'Research' },
  { key: 'train', name: 'Train' },
  { key: 'mercenaries', name: 'Mercenaries', short: 'Mercs' },
  { key: 'dragon', name: 'Dragon Cave' },
  { key: 'tribeshop', name: 'Tribe Shop' },
  { key: 'prosperityshop', name: 'Prosperity Shop', short: 'Prosp. Shop' },
  { key: 'divination', name: 'Divination Shack', short: 'Divination' },
  { key: 'buffs', name: 'Buffs' },
  { key: 'staging', name: 'Staging Post' },
  { key: 'mine', name: 'Tribe Mine' },
  { key: 'rune', name: 'Rune Search' },
  { key: 'gather', name: 'Gather' },
  { key: 'caravan', name: 'Caravan' },
  { key: 'quests', name: 'Quests' },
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

function actionName(key) {
  const known = BY_KEY.get(key);
  if (known) return known.name;
  return key
    .split('_')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

// The name for a narrow column title: the short one where there is one.
function actionShortName(key) {
  const known = BY_KEY.get(key);
  return (known && known.short) || actionName(key);
}

// Sort comparator: known actions in routine order, then new ones alphabetically.
function compareActions(a, b) {
  const oa = BY_KEY.has(a) ? BY_KEY.get(a).order : Infinity;
  const ob = BY_KEY.has(b) ? BY_KEY.get(b).order : Infinity;
  return oa === ob ? a.localeCompare(b) : oa - ob;
}

module.exports = { ACTIONS, actionKey, actionName, actionShortName, compareActions };
