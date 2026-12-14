'use strict';

// VendingDash frontend — vanilla JS, no build step. Served as static files by the
// Express app (server/public/). Shared helpers + shell live here; each page's
// renderer lives in pages.js (loaded after this file).

/* ============================ helpers ============================ */
const STATUS_LABEL = { running: 'Running', idle: 'Idle', slow: 'Slow', late: 'Late', unknown: 'Unknown' };
const STATUS_PRIORITY = { running: 0, idle: 1, slow: 2, late: 3, unknown: 4 };

function fmtShort(n) {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  // Each unit starts where the one below would round up to 1000 (owner, 13 Dec 2026):
  // 999,960 is "1.0m", not "1000.0k".
  if (a >= 999.95e6) return (n / 1e9).toFixed(2) + 'B';
  if (a >= 999.95e3) return (n / 1e6).toFixed(1) + 'm';
  if (a >= 999.5) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.round(n));
}
function fmtMinAgo(ms) {
  if (ms === null || ms === undefined) return '—';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60),
    r = m % 60;
  return h + 'h' + (r ? ' ' + r + 'm' : '') + ' ago';
}
function fmtDelta(sec) {
  if (sec === null || sec === undefined) return '—';
  const m = Math.round(sec / 60);
  return (m > 0 ? '+' : '') + m + 'm';
}
function fmtHours(min) {
  if (min === null || min === undefined) return '—';
  return (min / 60).toFixed(1) + 'h';
}
function fmtDur(sec) {
  if (sec === null || sec === undefined) return '—';
  if (sec < 60) return sec.toFixed(0) + 's';
  const m = Math.floor(sec / 60),
    s = Math.round(sec % 60);
  return m + 'm ' + String(s).padStart(2, '0') + 's';
}
function esc(s) {
  return (s == null ? '' : String(s)).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}
// Player links live at /p/<token>; their API is scoped under /p/<token>/api.
// The operator SPA at / has no token and calls /api directly. Detected once.
const PLAYER_TOKEN = (window.location.pathname.match(/^\/p\/([^/]+)/) || [])[1] || null;
const API_BASE = PLAYER_TOKEN ? '/p/' + PLAYER_TOKEN : '';
let signedIn = false; // true once the operator's pages have loaded; a later 401 means the session ended
// The viewer's own time zone: the server starts Home's "today" at this zone's midnight. Every
// time on the pages is already shown in it by the browser.
const VIEWER_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(API_BASE + path, {
      headers: { 'Content-Type': 'application/json', 'X-Time-Zone': VIEWER_TIME_ZONE },
      ...opts,
    });
  } catch {
    throw new Error("the dashboard didn't answer (it may be restarting)");
  }
  if (res.status === 401) {
    if (signedIn && !PLAYER_TOKEN) sessionEnded();
    throw Object.assign(new Error('not signed in'), { status: 401 });
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      // The error body wasn't JSON: keep the status text.
    }
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return res.json();
}

/* ============================ messages ============================ */
// A short message in the corner: what didn't work and why. Click to close; it goes by itself
// after a few seconds.
function notify(message, kind = 'error') {
  let box = document.getElementById('toasts');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toasts';
    box.className = 'toasts';
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
  }
  const toast = document.createElement('div');
  toast.className = `toast toast-${kind}`;
  toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  toast.textContent = message;
  toast.addEventListener('click', () => toast.remove());
  box.appendChild(toast);
  setTimeout(() => toast.remove(), kind === 'error' ? 8000 : 4000);
}
// For `.catch(failed('save the CH level'))`: an action that didn't work says so, instead of
// failing silently. A sign-in that ended is handled by api() itself.
function failed(what) {
  return (err) => {
    if (err && err.status === 401) return;
    notify(`Couldn't ${what}: ${(err && err.message) || 'unknown error'}`);
  };
}

/* ============================ shared table helpers ============================ */
// Every table on every page uses these, so a cell, a column layout or a sort works the same
// way everywhere and is defined once.
//
// Column layout: each table's columns are set once, as the --cols variable on its scroll
// container. The header row and every data row read it from the stylesheet
// (grid-template-columns: var(--cols)), so no row carries its own copy of the layout.
//
// A table whose columns are all fixed widths (numbers) is also marked .fixed-cols: the
// browser then skips laying out and drawing rows that are scrolled out of view, which makes
// sorting a few hundred rows 10–20× faster (styles.css).
function setColumns(el, widths) {
  const container = el.closest('.table-scroll, .ac-matrix-scroll') || el;
  container.style.setProperty('--cols', widths.map((w) => (typeof w === 'number' ? w + 'px' : w)).join(' '));
  container.classList.toggle(
    'fixed-cols',
    widths.every((w) => typeof w === 'number'),
  );
}

const DASH = '<span class="dash">—</span>';
const TWO_CHAR_BADGE =
  '<span class="ch-badge" title="Two-character farm (one game account, two characters)">2CH</span>';

// A table cell. `cls` adds classes (e.g. 'frozen', 'center', 'divider').
function cell(content, cls = '') {
  return `<div class="cell${cls ? ' ' + cls : ''}">${content}</div>`;
}
// The farm column: name, the 2CH badge for a two-character farm, and the owner underneath.
// `extra` is trusted HTML added after the name (e.g. the hide button on Home).
// `ownerExtra` is trusted HTML added after the owner (the hide-player button on Home).
function farmLabel(name, { twoChar = false, owner = null, extra = '', ownerExtra = '' } = {}) {
  return (
    `<div class="farm-name">${esc(name)}${twoChar ? TWO_CHAR_BADGE : ''}${extra}</div>` +
    (owner ? `<div class="farm-owner">${esc(owner)}${ownerExtra}</div>` : '')
  );
}
// A resource amount (e.g. 14.0B), or a dash when unknown.
function resourceValue(v) {
  return v == null ? DASH : `<span class="resource">${fmtShort(v)}</span>`;
}
// A signed change per day, green when up and red when down, plain 0 when unchanged, or a
// dash when unknown.
function signedValue(v) {
  if (v == null) return DASH;
  return `<span class="${v > 0 ? 'rate-pos' : v < 0 ? 'rate-neg' : ''}">${v > 0 ? '+' : v < 0 ? '−' : ''}${fmtShort(Math.abs(v))}</span>`;
}
// A duration (e.g. 2m 05s), or a dash when unknown.
function durationValue(sec) {
  return sec == null ? DASH : fmtDur(sec);
}
// Whole minutes (e.g. 42m) from seconds, or a dash when unknown.
function minutesValue(sec) {
  return sec == null ? DASH : (sec / 60).toFixed(0) + 'm';
}
// A count: highlighted with `cls` when above 0, a faint 0, or a dash when unknown.
function countValue(n, cls) {
  if (n == null) return DASH;
  return n > 0 ? `<span class="${cls}">${n}</span>` : '<span class="dash">0</span>';
}

// Click-to-sort for the page tables. `state` is { key, dir }; empty values always sort last.
function sortOrder(items, state, valueOf) {
  const idx = items.map((_, i) => i);
  if (!state.key) return idx;
  return idx.sort((a, b) => {
    const av = valueOf(items[a], state.key),
      bv = valueOf(items[b], state.key);
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    return (av > bv ? 1 : av < bv ? -1 : 0) * state.dir;
  });
}
function sortHead(state, key, label, cls = '', title = '') {
  const on = state.key === key;
  return `<div class="header-cell${cls}${on ? ' sorted' : ''}" data-sort="${esc(key)}" role="button" tabindex="0"${title ? ` title="${esc(title)}"` : ''}>${label}${on ? `<span class="arrow">${state.dir === 1 ? '▲' : '▼'}</span>` : ''}</div>`;
}
// Shows the sort on the header cells (class + arrow) without rebuilding them.
function markSorted(headerEl, key, dir, attr) {
  headerEl.querySelectorAll(`[data-${attr}]`).forEach((el) => {
    const on = el.dataset[attr] === key;
    el.classList.toggle('sorted', on);
    const arrow = el.querySelector('.arrow');
    if (arrow) arrow.remove();
    if (on) el.insertAdjacentHTML('beforeend', `<span class="arrow">${dir === 1 ? '▲' : '▼'}</span>`);
  });
}
// Puts the body's existing rows (each marked data-i = its index in the data) in the given
// order. Rows without data-i (a Total or Median row) stay on top. Moving rows is far cheaper
// than rebuilding them, and keeps their event listeners.
function reorderRows(bodyEl, order) {
  const byIndex = new Map();
  bodyEl.querySelectorAll(':scope > [data-i]').forEach((el) => byIndex.set(Number(el.dataset.i), el));
  const frag = document.createDocumentFragment();
  order.forEach((i) => {
    const el = byIndex.get(i);
    if (el) frag.appendChild(el);
  });
  bodyEl.appendChild(frag);
}
// Wires a freshly built table: header cells with data-sort sort it, by moving the rows.
function sortable({ headerEl, bodyEl, state, items, valueOf }) {
  const apply = () => {
    markSorted(headerEl, state.key, state.dir, 'sort');
    reorderRows(bodyEl, sortOrder(items, state, valueOf));
  };
  headerEl.querySelectorAll('[data-sort]').forEach((el) =>
    el.addEventListener('click', () => {
      if (state.key === el.dataset.sort) state.dir = -state.dir;
      else {
        state.key = el.dataset.sort;
        state.dir = 1;
      }
      apply();
    }),
  );
  apply();
}

/* ============================ shared table component ============================ */
// The configurable table used on Home and Progress: column picker, drag to reorder columns,
// click a header to sort. Sorting moves the existing rows; only a change of columns or data
// rebuilds them.
function makeTable(opts) {
  const columnOrder = opts.columns.filter((c) => !c.frozen).map((c) => c.key);
  const visible = new Set(opts.defaultVisible);
  let sortKey = opts.defaultSort,
    sortDir = 1,
    dragKey = null;

  function ordered() {
    const frozen = opts.columns.find((c) => c.frozen);
    return frozen
      ? [frozen, ...columnOrder.map((k) => opts.columns.find((c) => c.key === k))]
      : columnOrder.map((k) => opts.columns.find((c) => c.key === k));
  }
  function activeCols() {
    return ordered().filter((c) => c.frozen || visible.has(c.key));
  }
  let rows = []; // the data the body was last built from, in data order (data-i)

  // Sort the rows already in the body (no rebuild).
  function applySort() {
    markSorted(opts.headerEl, sortKey, sortDir, 'key');
    const order = rows.map((_, i) => i);
    order.sort((a, b) => {
      const av = opts.sortValueFn(rows[a], sortKey),
        bv = opts.sortValueFn(rows[b], sortKey);
      return (av > bv ? 1 : av < bv ? -1 : 0) * sortDir;
    });
    reorderRows(opts.bodyEl, order);
  }

  // Build the header and body from the current columns and data.
  function render() {
    const cols = activeCols();
    setColumns(
      opts.headerEl,
      cols.map((c) => c.width),
    );
    opts.headerEl.innerHTML = cols
      .map(
        (c) =>
          `<div class="header-cell${c.frozen ? ' frozen-head' : ''}" data-key="${c.key}" role="button" tabindex="0"${c.title ? ` title="${esc(c.title)}"` : ''}>${c.label}</div>`,
      )
      .join('');
    opts.headerEl.querySelectorAll('.header-cell').forEach((el) => {
      el.addEventListener('click', () => {
        const key = el.dataset.key;
        if (sortKey === key) sortDir = -sortDir;
        else {
          sortKey = key;
          sortDir = 1;
        }
        applySort();
      });
    });
    rows = opts.getData().slice();
    opts.bodyEl.innerHTML = rows
      .map((row, i) => {
        const cells = cols
          .map((c) =>
            cell(opts.cellRenderer(row, c.key), (c.frozen ? 'frozen' : '') + (c.center ? ' center' : '')),
          )
          .join('');
        const statusAttr = opts.rowStatusKey ? ` data-status="${esc(row[opts.rowStatusKey])}"` : '';
        return `<div class="data-row" data-i="${i}"${statusAttr}>${cells}</div>`;
      })
      .join('');
    applySort();
  }

  function renderColsPanel() {
    if (!opts.colsListEl) return;
    opts.colsListEl.innerHTML = columnOrder
      .map((k) => {
        const c = opts.columns.find((x) => x.key === k);
        return `<div class="col-row" draggable="true" data-key="${k}"><span class="grip">⠿</span><span class="lbl">${c.label}</span><input type="checkbox" data-key="${k}" ${visible.has(k) ? 'checked' : ''}></div>`;
      })
      .join('');
    opts.colsListEl.querySelectorAll('input').forEach((inp) => {
      inp.addEventListener('click', (e) => e.stopPropagation());
      inp.addEventListener('change', () => {
        if (inp.checked) visible.add(inp.dataset.key);
        else visible.delete(inp.dataset.key);
        render();
      });
    });
    opts.colsListEl.querySelectorAll('.col-row').forEach((row) => {
      row.addEventListener('dragstart', () => {
        dragKey = row.dataset.key;
      });
      row.addEventListener('dragover', (e) => e.preventDefault());
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const target = row.dataset.key;
        if (!dragKey || dragKey === target) return;
        const from = columnOrder.indexOf(dragKey),
          to = columnOrder.indexOf(target);
        columnOrder.splice(from, 1);
        columnOrder.splice(to, 0, dragKey);
        renderColsPanel();
        render();
      });
    });
  }

  if (opts.colsBtnEl && opts.colsPanelEl) {
    opts.colsBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.colsPanelEl.classList.toggle('open');
    });
    document.addEventListener('click', (e) => {
      if (!opts.colsPanelEl.contains(e.target) && e.target !== opts.colsBtnEl)
        opts.colsPanelEl.classList.remove('open');
    });
  }
  if (opts.colsSelectAllEl)
    opts.colsSelectAllEl.addEventListener('click', () => {
      columnOrder.forEach((k) => visible.add(k));
      renderColsPanel();
      render();
    });
  if (opts.colsDeselectAllEl)
    opts.colsDeselectAllEl.addEventListener('click', () => {
      visible.clear();
      renderColsPanel();
      render();
    });

  renderColsPanel();
  render();
  // setSort: lets a page option (e.g. Progress "Sort by level") pick the sort column.
  return {
    render,
    setSort(key, dir = 1) {
      sortKey = key;
      sortDir = dir;
      applySort();
    },
  };
}

/* ============================ shared state ============================ */
const pageLoaders = {}; // page id -> async loader fn (filled by app.js + pages.js)
let currentPage = 'home';
const filters = { tabs: new Set(), players: new Set(), farms: new Set() };
let FARM_LIST = []; // [{id, name}] for the farm filter

function filterQuery() {
  const p = new URLSearchParams();
  filters.tabs.forEach((name) => p.append('tabs[]', name));
  filters.players.forEach((id) => p.append('players[]', id));
  filters.farms.forEach((id) => p.append('farms[]', id));
  const s = p.toString();
  return s ? '?' + s : '';
}

/* ============================ auth ============================ */
const $app = document.getElementById('app');
const $login = document.getElementById('login');
function showLogin(err) {
  $app.hidden = true;
  $login.hidden = false;
  document.getElementById('loginError').textContent = err || '';
  document.getElementById('loginPassword').value = '';
}
function showApp() {
  $login.hidden = true;
  $app.hidden = false;
}

// The operator's session ran out while the dashboard was open: back to the sign-in box. The
// page address (#/…) stays, so signing in returns to the same page.
function sessionEnded() {
  signedIn = false;
  showLogin('Your session has ended. Please sign in again.');
}

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const password = document.getElementById('loginPassword').value;
  try {
    await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ password }) });
  } catch (err) {
    showLogin(err.status === 401 ? 'Incorrect password' : err.message || 'Sign-in failed');
    return;
  }
  await boot();
});
document.getElementById('logoutBtn').addEventListener('click', async () => {
  await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); // signing out anyway
  signedIn = false;
  showLogin();
});

/* ============================ pages and their addresses ============================ */
// Each page has its own address: <dashboard>/#/resources, or <player link>#/resources on a
// player link (the /p/<code> part, which identifies the player, never changes). Refresh,
// Back and bookmarks work; an unknown or empty address opens Home.
const PAGES = {
  home: 'Home',
  alerts: 'Alerts',
  resources: 'Resources',
  progress: 'Progress',
  rally: 'Auto Rally',
  performance: 'Performance',
  actionconfig: 'Action Config',
  admin: 'Players',
};
function pageFromAddress() {
  const m = window.location.hash.match(/^#\/([\w-]+)/);
  const page = m ? m[1] : 'home';
  if (!PAGES[page] || (page === 'admin' && PLAYER_TOKEN)) return 'home';
  return page;
}
function showPage(page, { load = true } = {}) {
  currentPage = page;
  document.querySelectorAll('.nav-item[data-page]').forEach((n) => {
    const on = n.dataset.page === page;
    n.classList.toggle('active', on);
    if (on) n.setAttribute('aria-current', 'page');
    else n.removeAttribute('aria-current');
  });
  document.querySelectorAll('.page').forEach((p) => (p.hidden = p.id !== 'page-' + page));
  document.title = `${PAGES[page]} · VendingDash`;
  if (load) loadPage(page);
}
// Go to a page by changing the address; the hashchange below shows it.
function navigate(page) {
  const target = '#/' + page;
  if (window.location.hash === target) showPage(page);
  else window.location.hash = target;
}
window.addEventListener('hashchange', () => {
  if (signedIn || PLAYER_TOKEN) showPage(pageFromAddress());
});

// Loads a page's data. If it fails, the page says so at the top (with "Try again") instead of
// quietly showing nothing or old numbers; the notice goes once a load works.
function loadPage(page) {
  const loader = pageLoaders[page];
  if (!loader) return Promise.resolve();
  return Promise.resolve()
    .then(loader)
    .then(
      () => pageNotice(page, null),
      (err) => {
        if (err && err.status === 401) return;
        pageNotice(page, `Couldn't load ${PAGES[page]}: ${err.message || 'unknown error'}`);
      },
    );
}
function pageNotice(page, message) {
  const pageEl = document.getElementById('page-' + page);
  let el = pageEl.querySelector(':scope > .page-error');
  if (!message) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('div');
    el.className = 'page-error';
    el.setAttribute('role', 'alert');
    const h1 = pageEl.querySelector(':scope > .page-h1');
    if (h1) h1.after(el);
    else pageEl.prepend(el);
  }
  el.innerHTML = `<span>${esc(message)}</span><button type="button" class="chip">Try again</button>`;
  el.querySelector('button').addEventListener('click', () => loadPage(page));
}

document
  .getElementById('sidebarToggle')
  .addEventListener('click', () => document.getElementById('sidebar').classList.toggle('expanded'));

/* ============================ menus and keyboard ============================ */
// A filter list, the column picker or the theme menu closes when you click anywhere else or
// press Escape; opening one closes the others.
function closeMenus(keep = null) {
  document.querySelectorAll('.filter-panel.open, .cols-panel.open, .theme-menu.open').forEach((m) => {
    const owner = m.closest('.filter-wrap, .theme-select, .cols-wrap') || m;
    if (!keep || !owner.contains(keep)) m.classList.remove('open');
  });
}
document.addEventListener('click', (e) => closeMenus(e.target));
// Things that act like buttons but aren't <button>s (sortable headers, chart legend, a farm
// in Action Config, …) carry role="button" and tabindex="0": Enter or Space clicks them.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenus();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role="button"]:not(button)')) {
    e.preventDefault();
    e.target.click();
  }
});

async function loadFilterLists() {
  try {
    const { players } = await api('/api/players');
    const pl = document.getElementById('playersList');
    // A hidden player (and their farms) is off the dashboard, so not offered as a filter either.
    pl.innerHTML = players
      .filter((p) => !p.hidden)
      .map(
        (p) =>
          `<div class="filter-row"><input type="checkbox" data-player="${p.id}"${filters.players.has(p.id) ? ' checked' : ''}> ${esc(p.name)}</div>`,
      )
      .join('');
    pl.querySelectorAll('input').forEach((inp) =>
      inp.addEventListener('change', () => {
        if (inp.checked) filters.players.add(Number(inp.dataset.player));
        else filters.players.delete(Number(inp.dataset.player));
        refreshPlayersCount();
        refresh();
      }),
    );
  } catch {
    // player-scoped requests can't list players (or filter by tab); hide those buttons
    document.getElementById('playersBtn').hidden = true;
    document.getElementById('tabsBtn').hidden = true;
  }
}
// Hide or restore a whole player and all their farms (migration 023). A hidden player also
// leaves the Players filter, so a filter left on them can't empty every page.
async function setPlayerHidden(playerId, hidden) {
  await api('/api/players/' + playerId + '/hidden', {
    method: 'PATCH',
    body: JSON.stringify({ hidden }),
  });
  if (hidden) filters.players.delete(Number(playerId));
  refreshPlayersCount();
  await loadFilterLists();
}
// Wired once (not in loadFilterLists, which runs again after signing in again).
document.getElementById('playersSelectAll').addEventListener('click', () => {
  document.querySelectorAll('#playersList input').forEach((i) => {
    i.checked = true;
    filters.players.add(Number(i.dataset.player));
  });
  refreshPlayersCount();
  refresh();
});
document.getElementById('playersDeselectAll').addEventListener('click', () => {
  document.querySelectorAll('#playersList input').forEach((i) => {
    i.checked = false;
  });
  filters.players.clear();
  refreshPlayersCount();
  refresh();
});
function refreshPlayersCount() {
  document.getElementById('playersCount').textContent = filters.players.size || 'All';
}

// Tabs filter: the bot tabs that have farms (from the Home overview's tab list, loaded
// unfiltered at start). Choosing tabs narrows every page to farms in those tabs.
function loadTabsFilterList() {
  const tabs = (OVERVIEW.tab_summary || []).filter((t) => t.farms > 0);
  const list = document.getElementById('tabsList');
  list.innerHTML = tabs
    .map(
      (t) =>
        `<div class="filter-row"><input type="checkbox" data-tab="${esc(t.name)}" ${filters.tabs.has(t.name) ? 'checked' : ''}> ${esc(t.name)}</div>`,
    )
    .join('');
  list.querySelectorAll('input').forEach((inp) =>
    inp.addEventListener('change', () => {
      if (inp.checked) filters.tabs.add(inp.dataset.tab);
      else filters.tabs.delete(inp.dataset.tab);
      refreshTabsCount();
      refresh();
    }),
  );
  if (!tabs.length) document.getElementById('tabsBtn').hidden = true;
}
function refreshTabsCount() {
  document.getElementById('tabsCount').textContent = filters.tabs.size || 'All';
}
document.getElementById('tabsSelectAll').addEventListener('click', () => {
  document.querySelectorAll('#tabsList input').forEach((i) => {
    i.checked = true;
    filters.tabs.add(i.dataset.tab);
  });
  refreshTabsCount();
  refresh();
});
document.getElementById('tabsDeselectAll').addEventListener('click', () => {
  document.querySelectorAll('#tabsList input').forEach((i) => {
    i.checked = false;
  });
  filters.tabs.clear();
  refreshTabsCount();
  refresh();
});
document
  .getElementById('tabsBtn')
  .addEventListener('click', () => document.getElementById('tabsPanel').classList.toggle('open'));

function renderFarmFilterList(term) {
  const list = document.getElementById('farmsList');
  list.innerHTML = FARM_LIST.filter((f) => !term || f.name.toLowerCase().includes(term))
    .map(
      (f) =>
        `<div class="filter-row"><input type="checkbox" data-farm="${f.id}" ${filters.farms.has(f.id) ? 'checked' : ''}> ${esc(f.name)}</div>`,
    )
    .join('');
  list.querySelectorAll('input').forEach((inp) =>
    inp.addEventListener('change', () => {
      if (inp.checked) filters.farms.add(inp.dataset.farm);
      else filters.farms.delete(inp.dataset.farm);
      refreshFarmsCount();
      refresh();
    }),
  );
}
function refreshFarmsCount() {
  document.getElementById('farmsCount').textContent = filters.farms.size || 'All';
}
// Keeps the farm-filter list in step after a farm is hidden/restored elsewhere,
// without clobbering whatever the operator is currently typing in the search box.
function setFarmList(list) {
  FARM_LIST = list;
  renderFarmFilterList((document.getElementById('farmsSearch').value || '').toLowerCase());
}
document
  .getElementById('farmsSearch')
  .addEventListener('input', (e) => renderFarmFilterList(e.target.value.toLowerCase()));
document.getElementById('farmsSelectAll').addEventListener('click', () => {
  FARM_LIST.forEach((f) => filters.farms.add(f.id));
  renderFarmFilterList('');
  refreshFarmsCount();
  refresh();
});
document.getElementById('farmsDeselectAll').addEventListener('click', () => {
  filters.farms.clear();
  renderFarmFilterList('');
  refreshFarmsCount();
  refresh();
});
document
  .getElementById('playersBtn')
  .addEventListener('click', () => document.getElementById('playersPanel').classList.toggle('open'));
document
  .getElementById('farmsBtn')
  .addEventListener('click', () => document.getElementById('farmsPanel').classList.toggle('open'));

function refresh() {
  return loadPage(currentPage);
}

/* ============================ Home ============================ */
let OVERVIEW = { server_summary: {}, farm_rows: [] };
let ALERTS = [];

const TODAY_TIP = `Today, from midnight your time (${VIEWER_TIME_ZONE || 'the server default'})`;
const HOME_COLUMNS = [
  { key: 'farm', label: 'Farm', width: 190, frozen: true },
  { key: 'instance', label: '#', width: 60 },
  { key: 'status', label: 'Status', width: 118 },
  { key: 'lastRun', label: 'Last run', width: 116 },
  { key: 'avgCycle', label: 'Avg cycle', width: 108 },
  { key: 'lastCycle', label: 'Last cycle', width: 108 },
  { key: 'vsMedian', label: 'vs median', width: 108 },
  { key: 'ch', label: 'CH', width: 56 },
  { key: 'food', label: 'Food', width: 96 },
  { key: 'wood', label: 'Wood', width: 96 },
  { key: 'stone', label: 'Stone', width: 96 },
  { key: 'gold', label: 'Gold', width: 96 },
  { key: 'recoveries', label: 'Recoveries', width: 104, title: TODAY_TIP },
  { key: 'uptime', label: 'Uptime %', width: 100, title: TODAY_TIP },
  { key: 'success12h', label: 'Success 12h', width: 104 },
  { key: 'success24h', label: 'Success 24h', width: 104 },
  { key: 'notes', label: 'Notes', width: 260 },
];
function homeCell(row, key) {
  switch (key) {
    case 'farm':
      return farmLabel(row.name, {
        twoChar: row.is_character,
        owner: row.owner_name,
        extra: `<button class="farm-hide" data-hide="${esc(row.farm_id)}" title="Hide from dashboard"><i class="ti ti-eye-off"></i></button>`,
        // Operator only: a player link can't hide players.
        ownerExtra:
          row.player_id == null || PLAYER_TOKEN
            ? ''
            : `<button class="farm-hide" data-hide-player="${esc(row.player_id)}" data-name="${esc(row.owner_name)}" title="Hide ${esc(row.owner_name)} and all their farms"><i class="ti ti-eye-off"></i></button>`,
      });
    case 'instance':
      return row.instance_id == null ? '—' : esc(row.instance_id);
    case 'status':
      return `<span class="status-${esc(row.status)}"><span class="status-dot"></span><span class="status-text">${esc(STATUS_LABEL[row.status] || row.status)}</span></span>`;
    case 'lastRun':
      return fmtMinAgo(row.last_run_ended_at);
    case 'avgCycle':
      return minutesValue(row.farm_cycle_7d_median_seconds);
    case 'lastCycle':
      return minutesValue(row.last_run_duration_seconds);
    case 'vsMedian': {
      const v = row.vs_median_seconds;
      if (v == null) return DASH;
      return `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : 'flat'}">${fmtDelta(v)}</span>`;
    }
    case 'ch':
      return row.ch_level == null ? DASH : `<span class="resource">${esc(row.ch_level)}</span>`;
    case 'food':
    case 'wood':
    case 'stone':
    case 'gold':
      return resourceValue(row[key]);
    case 'recoveries':
      return countValue(row.recovery_count_today, 'pos');
    case 'uptime':
      return row.uptime_pct_today == null
        ? DASH
        : row.uptime_pct_today < 70
          ? `<span class="uptime-low">${row.uptime_pct_today}%</span>`
          : `${row.uptime_pct_today}%`;
    case 'success12h':
      return countValue(row.success_count_12h, 'resource');
    case 'success24h':
      return countValue(row.success_count_24h, 'resource');
    case 'notes':
      return row.notes ? esc(row.notes) : DASH;
    default:
      return '';
  }
}
function homeSort(row, key) {
  switch (key) {
    case 'farm':
      return row.name.toLowerCase();
    case 'instance':
      return row.instance_id ?? 999999;
    case 'status':
      return STATUS_PRIORITY[row.status] ?? 5;
    case 'lastRun':
      return row.last_run_ended_at ?? -1;
    case 'avgCycle':
      return row.farm_cycle_7d_median_seconds ?? -1;
    case 'lastCycle':
      return row.last_run_duration_seconds ?? -1;
    case 'vsMedian':
      return row.vs_median_seconds ?? -99999;
    case 'ch':
      return row.ch_level ?? -1;
    case 'food':
      return row.food ?? -1;
    case 'wood':
      return row.wood ?? -1;
    case 'stone':
      return row.stone ?? -1;
    case 'gold':
      return row.gold ?? -1;
    case 'recoveries':
      return row.recovery_count_today ?? -1;
    case 'uptime':
      return row.uptime_pct_today ?? -1;
    case 'success12h':
      return row.success_count_12h ?? -1;
    case 'success24h':
      return row.success_count_24h ?? -1;
    case 'notes':
      return (row.notes || '').toLowerCase();
    default:
      return 0;
  }
}
const homeTable = makeTable({
  headerEl: document.getElementById('homeHeaderRow'),
  bodyEl: document.getElementById('homeBodyRows'),
  colsBtnEl: document.getElementById('homeColsBtn'),
  colsPanelEl: document.getElementById('homeColsPanel'),
  colsListEl: document.getElementById('homeColsList'),
  colsSelectAllEl: document.getElementById('homeColsSelectAll'),
  colsDeselectAllEl: document.getElementById('homeColsDeselectAll'),
  columns: HOME_COLUMNS,
  defaultVisible: [
    'instance',
    'status',
    'lastRun',
    'avgCycle',
    'lastCycle',
    'vsMedian',
    'recoveries',
    'uptime',
    'success12h',
    'success24h',
  ],
  getData: () => OVERVIEW.farm_rows,
  cellRenderer: homeCell,
  sortValueFn: homeSort,
  rowStatusKey: 'status',
  defaultSort: 'instance',
});

// Per-row "hide from dashboard" control (operator only — the button is only in
// the operator's Home table; player links never see it). Hiding is reversible
// via Admin → Hidden farms, so a confirm is enough.
document.getElementById('homeBodyRows').addEventListener('click', async (e) => {
  const playerBtn = e.target.closest('[data-hide-player]');
  if (playerBtn) return hidePlayerFromHome(playerBtn);
  const btn = e.target.closest('[data-hide]');
  if (!btn) return;
  if (!confirm('Hide this farm from the dashboard? You can restore it later from Admin → Hidden farms.'))
    return;
  await api('/api/farms/' + btn.dataset.hide + '/hidden', {
    method: 'PATCH',
    body: JSON.stringify({ hidden: true }),
  }).catch(failed('hide the farm'));
  await loadHome();
  setFarmList([
    ...new Map(
      OVERVIEW.farm_rows.map((f) => [f.farm_id, { id: f.farm_id, name: f.account_name || f.name }]),
    ).values(),
  ]);
});

// The hide-player button next to a farm's owner on Home: hides the player and all their farms.
async function hidePlayerFromHome(btn) {
  const id = Number(btn.dataset.hidePlayer);
  const farms = new Set(OVERVIEW.farm_rows.filter((f) => f.player_id === id).map((f) => f.farm_id)).size;
  const msg = `Hide ${btn.dataset.name} and all ${farms} of their farm${farms === 1 ? '' : 's'}? You can restore them from Players → Hidden players.`;
  if (!confirm(msg)) return;
  try {
    await setPlayerHidden(id, true);
  } catch (err) {
    return failed('hide the player')(err);
  }
  await loadHome();
  setFarmList([
    ...new Map(
      OVERVIEW.farm_rows.map((f) => [f.farm_id, { id: f.farm_id, name: f.account_name || f.name }]),
    ).values(),
  ]);
}

function renderStatus() {
  const s = OVERVIEW.server_summary || {};
  const running = !!s.bot_running;
  document.getElementById('botDot').className = 'bot-dot' + (running ? '' : ' stopped');
  document.getElementById('botLabel').textContent = running ? 'Running' : 'Stopped';
  document.getElementById('botLabel').className = 'bot-label' + (running ? '' : ' stopped');
  document.getElementById('statusUpdatedVal').textContent = s.last_ingest_at
    ? fmtMinAgo(s.last_ingest_at)
    : '—';
  // Bot watchdog (docs/Bot_Watchdog_Plan.md): on / paused / stopped, dry run or live.
  const wd = s.watchdog;
  const wdLine = document.getElementById('watchdogLine');
  if (!wd) {
    wdLine.textContent = '';
  } else {
    const dry = wd.mode === 'live' ? '' : ' (dry run)';
    const text =
      {
        on: 'Watchdog: on' + dry,
        paused: 'Watchdog: paused' + (wd.paused_until ? ' until ' + fmtClock(wd.paused_until) : ''),
        given_up: 'Watchdog: stopped after failed restarts',
        not_running: 'Watchdog: not running',
      }[wd.state] || 'Watchdog: ' + wd.state;
    const last = wd.last_restart
      ? ' · last ' + (wd.last_restart.dry_run ? 'would-restart ' : 'restart ') + fmtMinAgo(wd.last_restart.at)
      : '';
    wdLine.textContent = text + last;
    wdLine.classList.toggle('st-slow', wd.state !== 'on');
  }
  document.getElementById('serverCycleVal').textContent = fmtHours(s.current_server_cycle_minutes);
  document.getElementById('serverCycleSub').textContent =
    (s.server_cycle_tab ? s.server_cycle_tab + ' tab · ' : '') +
    '7d median: ' +
    fmtHours(s.usual_server_cycle_minutes);
  // One whole visit per farm (a two-character farm's rows each show only their character's share).
  // Auto Rally farms stay out: their visits last hours by design (rally.js).
  const active = [
    ...new Map(
      OVERVIEW.farm_rows
        .filter((f) => f.active && f.tab_kind !== 'Rally' && f.visit_7d_median_seconds != null)
        .map((f) => [f.farm_id, f]),
    ).values(),
  ];
  const avg = active.length
    ? Math.round(active.reduce((sum, f) => sum + f.visit_7d_median_seconds, 0) / active.length / 60)
    : null;
  document.getElementById('avgCycleVal').textContent = avg == null ? '—' : avg + 'm';
  document.getElementById('avgCycleSub').textContent = active.length
    ? 'across ' + active.length + ' active farms'
    : '—';
  // Characters, not accounts (docs/Characters.md): a two-character farm counts twice.
  document.getElementById('fleetRunning').textContent = s.characters_running ?? '—';
  document.getElementById('fleetIdle').textContent = s.characters_idle ?? '—';
  document.getElementById('fleetSlow').textContent = s.characters_slow ?? '—';
  document.getElementById('fleetLate').textContent = s.characters_late ?? '—';
  document.getElementById('fleetTotal').textContent = s.characters_total ?? '—';
  document.getElementById('fleetAccounts').textContent =
    s.farms_total == null ? '' : `${s.farms_total} account${s.farms_total === 1 ? '' : 's'}`;
}
function renderAlerts() {
  const list = document.getElementById('homeAlertList');
  const unread = ALERTS.filter((a) => !a.acknowledged_at);
  const line = document.getElementById('statusAlertLine');
  if (unread.length === 0) {
    line.textContent = 'No active alerts';
    line.className = 'alert-line none-active';
    list.innerHTML =
      '<div class="alerts-summary-collapsed empty"><span class="all-clear">Alerts — All clear</span></div>';
    return;
  }
  line.innerHTML = `<a href="#/alerts" class="alert-line-link">⚠ ${unread.length} active alert${unread.length === 1 ? '' : 's'} →</a>`;
  line.className = 'alert-line';
  list.innerHTML = unread
    .map(
      (a) => `
    <div class="alert-row" data-id="${a.id}" role="button" tabindex="0">
      <span class="alert-dot tone-fill tone-${a.level === 'error' ? 'error' : 'warning'}"></span>
      <div class="alert-main"><div class="farm">${esc(a.farm_name || 'Server')}</div>${a.owner_name ? `<div class="owner">${esc(a.owner_name)}</div>` : ''}</div>
      <div class="alert-desc">${esc(a.message)}</div>
      <span class="alert-src-badge">${a.source === 'bot' ? 'Vending' : 'Dashboard'}</span>
      <span class="alert-time">${fmtMinAgo(a.created_at)}</span>
    </div>`,
    )
    .join('');
  list.querySelectorAll('.alert-row').forEach((el) =>
    el.addEventListener('click', async () => {
      await api('/api/alerts/' + el.dataset.id + '/acknowledge', { method: 'POST' }).catch(
        failed('mark the alert as read'),
      );
      await loadHome();
    }),
  );
}
document
  .getElementById('alertsCardHead')
  .addEventListener('click', () => document.getElementById('alertsCard').classList.toggle('collapsed'));

// Server cycle by tab (docs/Tab_Cycle_Plan.md): one tile per bot tab. Shown/hidden and
// "show idle tabs" are remembered in this browser.
const TC_OPEN_KEY = 'vd-tabcycle-open';
const TC_IDLE_KEY = 'vd-tabcycle-idle';
// Tile colours come from the stylesheet: .tc-tile[data-status=…] sets --tc.
const TC_STATUS = {
  on_time: { label: 'On time' },
  slow: { label: 'Slow' },
  late: { label: 'Late' },
  new: { label: 'New' },
  idle: { label: 'Idle' },
};
function fmtClock(ms) {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
// "round started 2.1h ago" and the last finished round's length; a round that had to be
// closed with farms still waiting says how many, names in the tooltip.
function roundLine(t) {
  if (t.round_pct == null) return '';
  const started = t.round_started_at
    ? 'started ' + fmtHours((Date.now() - t.round_started_at) / 60000) + ' ago'
    : 'not started';
  let last = '';
  if (t.last_round) {
    const missed = t.last_round.not_reached || [];
    last = missed.length
      ? `<span title="${esc('Not reached: ' + missed.join(', '))}">last round ${fmtHours(t.last_round.minutes)} · ${missed.length} not reached</span>`
      : `<span>last round ${fmtHours(t.last_round.minutes)}</span>`;
  }
  return `<div class="tc-foot"><span>${started}</span>${last}</div>`;
}
function renderTabCycle() {
  const card = document.getElementById('tabCycleCard');
  const tabs = OVERVIEW.tab_summary || [];
  if (!tabs.length) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  card.classList.toggle('collapsed', localStorage.getItem(TC_OPEN_KEY) === '0');
  const showIdle = localStorage.getItem(TC_IDLE_KEY) === '1';
  const idle = tabs.filter((t) => t.status === 'idle');
  const shown = showIdle ? tabs : tabs.filter((t) => t.status !== 'idle');
  const workers = tabs.reduce((n, t) => n + (t.workers || 0), 0);
  document.getElementById('tabCycleHeadSub').textContent =
    tabs.length -
    idle.length +
    ' active tab' +
    (tabs.length - idle.length === 1 ? '' : 's') +
    ' · ' +
    workers +
    ' workers';
  document.getElementById('tabCycleGrid').innerHTML = shown
    .map((t) => {
      const st = TC_STATUS[t.status] || TC_STATUS.new;
      const big = t.current_cycle_minutes ?? null;
      const val =
        big != null
          ? fmtHours(big)
          : t.expected_cycle_minutes != null
            ? '~' + fmtHours(t.expected_cycle_minutes)
            : '—';
      const sub =
        big != null
          ? 'usual ' + fmtHours(t.usual_cycle_minutes) + ' · ' + st.label
          : t.status === 'idle'
            ? 'Idle'
            : 'expected round · not measured yet';
      const workersTxt = t.workers == null ? '' : t.workers + ' worker' + (t.workers === 1 ? '' : 's');
      const pct = t.round_pct;
      const change = t.workers_changed
        ? `<div class="tc-change">workers ${t.workers_changed.from} → ${t.workers_changed.to} at ${fmtClock(t.workers_changed.at)}</div>`
        : '';
      const expectedNote =
        big != null && t.expected_cycle_minutes != null
          ? ' · expected ' + fmtHours(t.expected_cycle_minutes)
          : '';
      return `<div class="tc-tile${t.status === 'idle' ? ' idle' : ''}" data-status="${TC_STATUS[t.status] ? esc(t.status) : 'new'}">
      <div class="tc-top"><span class="tc-name" title="${esc(t.name)}">${esc(t.name)}</span><span class="tc-workers">${workersTxt}</span></div>
      <div class="tc-val">${val}</div>
      <div class="tc-sub">${sub}${expectedNote}</div>
      <div class="tc-bar"><i style="width:${pct ?? 0}%"></i></div>
      <div class="tc-foot"><span>${pct == null ? '—' : pct + '% of round · ' + t.round_done + '/' + t.farms}</span><span>${t.farms} farms · ${t.characters} chars</span></div>
      ${roundLine(t)}
      ${change}
    </div>`;
    })
    .join('');
  const toggle = document.getElementById('tabCycleIdleToggle');
  toggle.hidden = !idle.length;
  toggle.textContent = showIdle
    ? 'Hide idle tabs'
    : 'Show ' + idle.length + ' idle tab' + (idle.length === 1 ? '' : 's');
}
document.getElementById('tabCycleCardHead').addEventListener('click', () => {
  const card = document.getElementById('tabCycleCard');
  card.classList.toggle('collapsed');
  localStorage.setItem(TC_OPEN_KEY, card.classList.contains('collapsed') ? '0' : '1');
});
document.getElementById('tabCycleIdleToggle').addEventListener('click', () => {
  localStorage.setItem(TC_IDLE_KEY, localStorage.getItem(TC_IDLE_KEY) === '1' ? '0' : '1');
  renderTabCycle();
});

async function loadHome() {
  const [ov, alerts, res, rally] = await Promise.all([
    api('/api/overview' + filterQuery()),
    api('/api/alerts'),
    api('/api/resources' + filterQuery()),
    // The Auto Rally card (rally.js): Home still loads if it fails, the card just stays hidden.
    api('/api/rally' + filterQuery()).catch(() => null),
  ]);
  OVERVIEW = ov;
  ALERTS = alerts.alerts;
  const totals = {};
  (res.farms || []).forEach((f) => {
    totals[f.farm_id] = f.totals;
  });
  OVERVIEW.farm_rows.forEach((row) => {
    const t = totals[row.farm_id];
    row.food = t ? t.food : null;
    row.wood = t ? t.wood : null;
    row.stone = t ? t.stone : null;
    row.gold = t ? t.gold : null;
  });
  renderStatus();
  renderTabCycle();
  if (window.fdRally) window.fdRally.renderHomeCard(rally);
  renderAlerts();
  homeTable.render();
}
pageLoaders.home = loadHome;

/* ============================ theme switcher ============================ */
const THEMES = [
  { id: 'default', name: 'Default', swatch: '#6a3aaa' },
  { id: 'mono', name: 'Mono', swatch: '#8a8a8a' },
  { id: 'forest', name: 'Forest', swatch: '#c9a24b' },
  { id: 'eggplant', name: 'Eggplant', swatch: '#8a4fb0' },
  { id: 'seagreen', name: 'Seagreen', swatch: '#4f9d8a' },
  { id: 'slate', name: 'Slate', swatch: '#9dbdd6' },
  { id: 'powder', name: 'Powder', swatch: '#8fb0cf' },
  { id: 'chocolate', name: 'Chocolate', swatch: '#b9925a' },
  { id: 'galleryred', name: 'Gallery Red', swatch: '#7e1b2a' },
];
let currentTheme = localStorage.getItem('fd-theme') || 'default';
function applyTheme(id) {
  currentTheme = id;
  localStorage.setItem('fd-theme', id);
  const t = THEMES.find((x) => x.id === id) || THEMES[0];
  if (id === 'default') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', id);
  document.getElementById('themeLabel').textContent = t.name;
  document.getElementById('themeSw').style.background = t.swatch;
  document.querySelectorAll('#themeMenu button').forEach((b) => b.classList.toggle('on', b.dataset.t === id));
}
function renderThemeMenu() {
  document.getElementById('themeMenu').innerHTML = THEMES.map(
    (t) =>
      `<button data-t="${t.id}"><span class="sw" style="background:${t.swatch}"></span><span class="lbl">${t.name}</span><span class="chk">✓</span></button>`,
  ).join('');
  document.querySelectorAll('#themeMenu button').forEach((b) =>
    b.addEventListener('click', () => {
      applyTheme(b.dataset.t);
      document.getElementById('themeMenu').classList.remove('open');
    }),
  );
}
document.getElementById('themeSelectBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  document.getElementById('themeMenu').classList.toggle('open');
});
document.addEventListener('click', (e) => {
  if (!document.getElementById('themeSelect').contains(e.target))
    document.getElementById('themeMenu').classList.remove('open');
});
renderThemeMenu();
applyTheme(currentTheme);

/* ============================ boot ============================ */
async function boot() {
  if (PLAYER_TOKEN) {
    // A player link identifies the player itself — no login, no logout, and the
    // operator-only Admin/Players page is hidden entirely.
    const adminGroup = document.querySelector('.nav-group.nav-admin');
    if (adminGroup) adminGroup.hidden = true;
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) logoutBtn.hidden = true;
  }
  // Home's data also feeds the Tabs and Farms filters, so it loads first whatever the page.
  let homeError = null;
  try {
    await loadHome();
  } catch (err) {
    if (err.status === 401) {
      showLogin();
      return;
    }
    homeError = err;
  }
  signedIn = true;
  loadTabsFilterList();
  await loadFilterLists();
  // seed FARM_LIST from the overview for the farm filter
  FARM_LIST = OVERVIEW.farm_rows.map((f) => ({ id: f.farm_id, name: f.name }));
  renderFarmFilterList('');
  showApp();
  // Open the page in the address (#/…); Home's data is already loaded.
  const page = pageFromAddress();
  showPage(page, { load: page !== 'home' });
  if (homeError) pageNotice('home', `Couldn't load Home: ${homeError.message}`);
}
boot();

/* expose for pages.js */
// FARM_LIST is repopulated async by boot(), so expose it as a getter rather than
// capturing its (initially empty) value here — otherwise the bulk-assign preview
// always filters an empty list.
window.fd = {
  fmtShort,
  fmtMinAgo,
  fmtDelta,
  fmtHours,
  fmtDur,
  esc,
  api,
  makeTable,
  notify,
  failed,
  // shared table helpers
  setColumns,
  DASH,
  TWO_CHAR_BADGE,
  cell,
  farmLabel,
  resourceValue,
  signedValue,
  durationValue,
  minutesValue,
  countValue,
  sortHead,
  sortable,
  STATUS_LABEL,
  STATUS_PRIORITY,
  filterQuery,
  refresh,
  navigate,
  pageLoaders,
  filters,
  setFarmList,
  setPlayerHidden,
  get FARM_LIST() {
    return FARM_LIST;
  },
};
