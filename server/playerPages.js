'use strict';

// Which pages a player link shows, and whether Home has the System card. An admin picks them on Players & farms: a default for everyone,
// and a player's own list where it should differ (migration 035). Home is always on, the admin pages
// never are. Only ticked pages are stored, so a page added here later stays off until it is ticked.
const PAGE_CHOICES = [
  { id: 'alerts', label: 'Alerts' },
  { id: 'resources', label: 'Resources' },
  { id: 'progress', label: 'Progress' },
  { id: 'rally', label: 'Auto Rally' },
  { id: 'performance', label: 'Performance' },
  { id: 'actionconfig', label: 'Action Config' },
  { id: 'numbers', label: "How it's calculated" },
  { id: 'system', label: 'System card on Home' }, // a card, not a page of its own
];
// Until the default is changed: everything but Alerts and the System card.
const DEFAULT_PAGES = PAGE_CHOICES.map((p) => p.id).filter((id) => id !== 'alerts' && id !== 'system');

// The data under a player link, by the first part of its address: the page it belongs to, or null
// when every player link needs it. Anything not listed is refused, so a new route on the shared
// router (server/index.js) has to be added here.
const PAGE_OF_DATA = {
  overview: null, // Home
  farms: null, // CH level, tribe and "New" on the player's own farms
  themes: null,
  alerts: 'alerts',
  resources: 'resources',
  progress: 'progress',
  rally: 'rally',
  timing: 'performance',
  actions: 'actionconfig',
  system: 'system',
};

const isPageList = (value) =>
  Array.isArray(value) && value.every((id) => PAGE_CHOICES.some((p) => p.id === id));
// In menu order, each page once.
const tidy = (ids) => PAGE_CHOICES.map((p) => p.id).filter((id) => ids.includes(id));
const parse = (json) => (json == null ? null : tidy(JSON.parse(json)));

function playerPages(db) {
  const readDefault = db.prepare('SELECT pages FROM player_pages_default WHERE id = 1');
  const writeDefault = db.prepare(
    `INSERT INTO player_pages_default (id, pages, updated_at) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET pages = excluded.pages, updated_at = excluded.updated_at`,
  );
  const writeOwn = db.prepare('UPDATE players SET pages = ? WHERE id = ? AND is_operator = 0');
  const getDefault = () => parse(readDefault.get()?.pages) ?? DEFAULT_PAGES;
  return {
    getDefault,
    setDefault: (ids, now = Date.now()) => writeDefault.run(JSON.stringify(tidy(ids)), now),
    // `stored` is players.pages: the player's own list, or null for the default.
    own: parse,
    pagesOf: (stored) => parse(stored) ?? getDefault(),
    // `ids` null: back to the default. False when there is no such player.
    setOwn: (playerId, ids) => writeOwn.run(ids && JSON.stringify(tidy(ids)), playerId).changes > 0,
  };
}

// After playerScope: refuses the data of a page this player link doesn't show.
function requirePlayerPage(req, res, next) {
  const page = PAGE_OF_DATA[req.path.split('/')[1].toLowerCase()];
  if (page === undefined) return res.status(404).json({ error: 'not found' });
  if (page && !req.scope.pages.includes(page))
    return res.status(403).json({ error: "this page isn't part of your link" });
  next();
}

module.exports = { PAGE_CHOICES, DEFAULT_PAGES, PAGE_OF_DATA, isPageList, playerPages, requirePlayerPage };
