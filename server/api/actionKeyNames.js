'use strict';

// Display names for action keys. Vending Machine's actions come from the single list in
// server/vendingActions.js (new bot actions get a name made from their key); the few
// names below come from the previous bot and stay for data recorded in its format.
const { actionName, isKnownAction, compareActions } = require('../vendingActions');

const LEGACY_NAMES = {
  collect_mail: 'Collect Mail',
  prosperity_merchant: 'Prosperity Merchant',
  dailies: 'Dailies',
  tribe: 'Tribe',
  tribe_mine: 'Tribe Mine',
  upgrade: 'Upgrade',
  divination: 'Divination',
};

function displayNameForActionKey(key) {
  if (isKnownAction(key)) return actionName(key);
  return LEGACY_NAMES[key] || actionName(key);
}

// Order for lists of actions (Actions and Timing pages): the bot's routine order.
const sortActionKeys = (keys) => [...keys].sort(compareActions);

module.exports = { displayNameForActionKey, sortActionKeys };
