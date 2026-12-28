'use strict';

// Titles and order for lists of actions. The actions themselves: server/vendingActions.js.
const { actionShortName, compareActions } = require('../vendingActions');

// Column titles for a list of actions, as { key: title }. No two are the same: a title already
// taken gets its key added.
function columnTitles(keys) {
  const titles = {};
  const taken = new Set();
  for (const key of keys) {
    const title = actionShortName(key);
    titles[key] = taken.has(title.toLowerCase()) ? `${title} (${key})` : title;
    taken.add(titles[key].toLowerCase());
  }
  return titles;
}

// Order for lists of actions (Actions and Timing pages): the bot's routine order.
const sortActionKeys = (keys) => [...keys].sort(compareActions);

module.exports = { columnTitles, sortActionKeys };
