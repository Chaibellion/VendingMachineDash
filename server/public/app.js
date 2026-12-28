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
  // Each unit starts where the one below would round up to 1000:
  // 999,960 is "1.0m", not "1000.0k".
  if (a >= 999.95e6) return (n / 1e9).toFixed(2) + 'B';
  if (a >= 999.95e3) return (n / 1e6).toFixed(1) + 'm';
  if (a >= 999.5) return (n / 1e3).toFixed(1) + 'k';
  return String(Math.round(n));
}
const DAY_MS = 86400000;
const RESOURCES = ['food', 'wood', 'stone', 'gold'];
function fmtMinAgo(ms) {
  if (ms === null || ms === undefined) return '—';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60),
    r = m % 60;
  return h + 'h' + (r ? ' ' + r + 'm' : '') + ' ago';
}
// The same, but days from a day ago on.
function fmtDaysAgo(ms) {
  const days = Math.floor((Date.now() - ms) / DAY_MS);
  return days < 1 ? fmtMinAgo(ms) : `${days}d ago`;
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
  const whole = Math.round(sec); // first, or 119.6 would read "1m 60s"
  if (whole < 60) return whole + 's';
  const m = Math.floor(whole / 60),
    s = whole % 60;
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
// `auto`: the page is refreshing itself, so nobody asked for this one. On a player link the server
// then leaves it out of the visit log (server/api/scope.js).
const atSignIn = []; // what page scripts want to run once the operator is signed in
let savesRunning = 0;
async function api(path, { auto = false, ...opts } = {}) {
  const saving = (opts.method || 'GET') !== 'GET';
  if (saving) savesRunning++;
  try {
    return await request(path, opts, auto);
  } finally {
    if (saving) savesRunning--;
  }
}
async function request(path, opts, auto) {
  let res;
  try {
    res = await fetch(API_BASE + path, {
      headers: {
        'Content-Type': 'application/json',
        ...(auto ? { 'X-Auto-Refresh': '1' } : {}),
      },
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

/* ============================ marking alerts as read ============================ */
// Used by Home and Alerts. Answers with the ids the server says are read, so only those are shown as
// read; one message covers all that failed. A few requests at a time, however many alerts there are.
const MARK_READ_AT_ONCE = 5;
// A player link also shows alerts about the whole server (no farm), which only the operator can mark
// (server/api/alertsRoutes.js). The pages don't offer it there.
const canMarkRead = (a) => !PLAYER_TOKEN || a.farm_id != null;
// Read already, e.g. on another device. Not every 404 is that: a player link that no longer exists
// answers 404 too (server/api/scope.js).
const alreadyRead = (err) => err.status === 404 && /already acknowledged/.test(err.message);
async function markRead(ids) {
  const read = [];
  const waiting = [...ids];
  let problem = null;
  async function work() {
    while (waiting.length) {
      const id = waiting.shift();
      try {
        await api('/api/alerts/' + id + '/acknowledge', { method: 'POST' });
        read.push(id);
      } catch (err) {
        if (alreadyRead(err)) read.push(id);
        else if (!problem || err.status === 401) problem = err;
        if (err.status === 401) waiting.length = 0; // signed out: the rest can't work either
      }
    }
  }
  await Promise.all(Array.from({ length: MARK_READ_AT_ONCE }, work));
  const what = ids.length === 1 ? 'the alert' : `${ids.length - read.length} of ${ids.length} alerts`;
  if (problem) failed(`mark ${what} as read`)(problem);
  return read;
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

/* ---------------- what the browser remembers about a table ---------------- */
// A setting kept in this browser. Storage that is blocked, full or damaged never breaks a page:
// what it can't take is kept here until the page closes.
const unsaved = new Map();
function readText(name) {
  if (unsaved.has(name)) return unsaved.get(name);
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}
function writeText(name, text) {
  try {
    if (text === null) localStorage.removeItem(name);
    else localStorage.setItem(name, text);
    unsaved.delete(name);
  } catch {
    unsaved.set(name, text);
  }
}
// The same for a list or an object.
function readStored(name) {
  try {
    return JSON.parse(readText(name));
  } catch {
    return null;
  }
}
const writeStored = (name, value) => writeText(name, JSON.stringify(value));
const plainObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// One table's saved choices: { order, shown, sort, widths }. Whatever isn't in it is the default.
// The operator's pages and player links share a web address, so each has its own copy (the
// player's code is never part of the name). A table without an id remembers nothing.
function tableLayout(id) {
  const name = `vd-table-${PLAYER_TOKEN ? 'player' : 'admin'}-${id}`;
  const saved = id ? plainObject(readStored(name)) : {};
  return {
    saved,
    save(part) {
      Object.assign(saved, part);
      if (id) writeStored(name, saved);
    },
  };
}

// Column widths the viewer can change: drag the right edge of a header cell, double-click it to go
// back to the normal width, Escape to cancel a drag. Only --cols changes meanwhile, so no row is
// rebuilt. `resetEl` is an optional "Reset widths" button, there while a width is changed.
// Call show() with the columns ({ key, width, min, max }) each time the header is built.
const MIN_COL_WIDTH = 40;
const MAX_COL_WIDTH = 600;
const RESIZE_HANDLE =
  '<span class="col-resize" aria-hidden="true" title="Drag to change the width. Double-click for the normal width."></span>';
// The click that ends a drag lands on the handle, inside the header cell: it must not sort.
const isResizeClick = (e) => !!e.target.closest('.col-resize');
function columnWidths({ headerEl, layout, resetEl }) {
  const container = headerEl.closest('.table-scroll') || headerEl;
  const widths = new Map(
    Object.entries(plainObject(layout.saved.widths)).filter(([, w]) => Number.isFinite(w)),
  );
  let cols = [];
  let drag = null; // { col, pointerId, x, start, before }

  const clamp = (col, w) => Math.round(Math.min(col.max ?? MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, w)));
  const widthOf = (col) => (widths.has(col.key) ? clamp(col, widths.get(col.key)) : col.width);
  function apply() {
    const now = cols.map(widthOf);
    setColumns(headerEl, now);
    // With a column that stretches, rows are at least this wide; narrower screens scroll sideways.
    const least = now.reduce((sum, w, i) => sum + (typeof w === 'number' ? w : cols[i].min || 0), 0);
    container.style.setProperty('--cols-min', least + 'px');
    if (resetEl) resetEl.hidden = !widths.size;
  }
  function changed() {
    layout.save({ widths: widths.size ? Object.fromEntries(widths) : undefined });
    apply();
  }
  function endDrag({ cancel = false } = {}) {
    if (!drag) return;
    const { col, before } = drag;
    const moved = widths.get(col.key) !== before;
    drag = null;
    container.classList.remove('resizing');
    if (!moved) return;
    if (!cancel) {
      if (widths.get(col.key) === col.width) widths.delete(col.key); // back to normal
      return changed();
    }
    if (before === undefined) widths.delete(col.key);
    else widths.set(col.key, before);
    apply();
  }
  function reset() {
    endDrag({ cancel: true });
    widths.clear();
    changed();
  }
  // The column whose edge an event is on, if any.
  function colAt(e) {
    const handle = e.target.closest('.col-resize');
    return handle ? cols[[...headerEl.children].indexOf(handle.parentElement)] : undefined;
  }

  // On the header row, which stays when its cells are rebuilt.
  headerEl.addEventListener('pointerdown', (e) => {
    const col = colAt(e);
    if (!col || drag || e.button) return;
    const width = widthOf(col);
    drag = {
      col,
      pointerId: e.pointerId,
      x: e.clientX,
      // A stretching column starts from the width it has right now.
      start: typeof width === 'number' ? width : e.target.parentElement.getBoundingClientRect().width,
      before: widths.get(col.key),
    };
    e.target.setPointerCapture(e.pointerId);
    container.classList.add('resizing');
  });
  headerEl.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    // Pressing without moving isn't a change (it would fix the width of a stretching column).
    if (e.clientX === drag.x && widths.get(drag.col.key) === drag.before) return;
    widths.set(drag.col.key, clamp(drag.col, drag.start + e.clientX - drag.x));
    apply();
  });
  const ofDrag = (e) => drag && e.pointerId === drag.pointerId;
  headerEl.addEventListener('pointerup', (e) => ofDrag(e) && endDrag());
  headerEl.addEventListener('lostpointercapture', (e) => ofDrag(e) && endDrag());
  headerEl.addEventListener('pointercancel', (e) => ofDrag(e) && endDrag({ cancel: true }));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') endDrag({ cancel: true });
  });
  headerEl.addEventListener('dblclick', (e) => {
    const col = colAt(e);
    if (col && widths.delete(col.key)) changed();
  });
  if (resetEl) resetEl.addEventListener('click', reset);

  return {
    show(columns) {
      endDrag(); // the cell being dragged is gone: keep the width it had reached
      cols = columns;
      apply();
      [...headerEl.children].forEach((el) => el.insertAdjacentHTML('beforeend', RESIZE_HANDLE));
    },
    reset,
  };
}
// The same for a table without a column picker: only its widths are remembered.
function resizableTable(id, headerEl, resetEl) {
  return columnWidths({ headerEl, layout: tableLayout(id), resetEl });
}
// "2CH", "3CH", …: the farm has several characters on one game account. Nothing for one.
function charBadge(n) {
  return n > 1
    ? `<span class="ch-badge" title="One of this farm's ${n} characters (one game account)">${n}CH</span>`
    : '';
}

// A table cell. `cls` adds classes (e.g. 'frozen', 'center', 'divider').
function cell(content, cls = '') {
  return `<div class="cell${cls ? ' ' + cls : ''}">${content}</div>`;
}
// The farm column: name, the badge of a farm with several characters (`chars`), and the owner underneath.
// `extra` is trusted HTML added after the name (e.g. the hide button on Home).
// `ownerExtra` is trusted HTML added after the owner (the hide-player button on Home).
// `lead` goes in front of the name: a long name pushes what follows it out of a narrow column.
function farmLabel(name, { chars = 1, owner = null, lead = '', extra = '', ownerExtra = '' } = {}) {
  return (
    `<div class="farm-name">${lead}${esc(name)}${charBadge(chars)}${extra}</div>` +
    (owner ? `<div class="farm-owner">${esc(owner)}${ownerExtra}</div>` : '')
  );
}
// A farm's or character's tribe (e.g. [SAGE]), "No tribe" when the game said so (tribe_none), or a
// dash when the bot hasn't read it. A tag corrected
// by hand has a ✎, with the bot's own reading in the tooltip. Click it to correct it (editTribe).
const botTribe = (row) => row.tribe_read || (row.tribe_none ? 'no tribe' : 'nothing yet');
function tribeValue(row) {
  const mark = row.tribe_edited ? '<span class="ch-edit-icon">✎</span>' : '';
  const tip = row.tribe_edited ? `Set by hand. The bot read: ${botTribe(row)}` : '';
  const none = row.tribe_none ? '<span class="dash">No tribe</span>' : DASH;
  const text = (row.tribe ? esc(row.tribe) : none) + mark;
  return `<span class="tribe ch-edit-wrap" data-tribe="${esc(row.row_key)}" role="button" tabindex="0" title="${esc(tip || 'Click to correct')}">${text}</span>`;
}
// Sorts by tag, then "No tribe"; not read yet (null) goes last.
function tribeSort(row) {
  if (row.tribe) return row.tribe.toLowerCase();
  return row.tribe_none ? '\uffff' : null;
}
// Makes the tribe cells of a table's body editable. Enter or leaving the box saves, Escape
// cancels; an empty box or ↺ goes back to the bot's reading.
function editTribe(bodyEl, getRows) {
  bodyEl.addEventListener('click', (e) => {
    const cellEl = e.target.closest('[data-tribe]');
    const row = cellEl && getRows().find((r) => r.row_key === cellEl.dataset.tribe);
    if (!row) return;
    const box = document.createElement('span');
    box.className = 'tribe-edit';
    box.innerHTML =
      '<input type="text" class="ch-input" maxlength="12" spellcheck="false" aria-label="Tribe tag" />' +
      (row.tribe_edited
        ? `<button type="button" class="icon-btn" title="${esc(`Use the bot's reading: ${botTribe(row)}`)}">↺</button>`
        : '');
    const input = box.querySelector('input');
    const before = row.tribe || '';
    input.value = before;
    cellEl.replaceWith(box);
    input.focus();
    input.select();
    let done = false; // Enter, then the blur as the box goes away: save once
    const finish = async (tribe) => {
      if (done) return;
      done = true;
      if (tribe !== undefined) {
        await api('/api/farms/' + encodeURIComponent(row.farm_id) + '/tribe', {
          method: 'PATCH',
          body: JSON.stringify({ tribe, character_id: row.character_id ?? null }),
        }).catch(failed('save the tribe'));
      }
      await refresh();
    };
    const commit = () => {
      const typed = input.value.trim();
      finish(typed === before ? undefined : typed || null);
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') commit();
      if (ev.key === 'Escape') finish();
    });
    input.addEventListener('blur', commit);
    const reset = box.querySelector('button');
    if (reset) {
      reset.addEventListener('mousedown', (ev) => ev.preventDefault()); // no blur before the click
      reset.addEventListener('click', () => finish(null));
    }
  });
}
// Plain text, in full in the tooltip when the column cuts it off, or a dash for none.
function textValue(text) {
  return text ? `<span title="${esc(text)}">${esc(text)}</span>` : DASH;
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
    el.addEventListener('click', (e) => {
      if (isResizeClick(e)) return;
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
// click a header to sort, drag a header's edge to change its width. Sorting moves the existing
// rows; only a change of columns or data rebuilds them. With an `id`, all of it is remembered in
// this browser (tableLayout). `onSort(key, dir)` hears when the viewer changes the sort.
function makeTable(opts) {
  const defaultOrder = opts.columns.filter((c) => !c.frozen).map((c) => c.key);
  const layout = tableLayout(opts.id);
  const { columnOrder, visible } = savedColumns();
  let sortKey = opts.defaultSort,
    sortDir = 1,
    dragKey = null;
  const { sort } = layout.saved;
  const restoredSort =
    !!sort && opts.columns.some((c) => c.key === sort.key) && (sort.dir === 1 || sort.dir === -1);
  if (restoredSort) {
    sortKey = sort.key;
    sortDir = sort.dir;
  }
  const sizes = columnWidths({ headerEl: opts.headerEl, layout });

  // The saved order and ticks. Columns that no longer exist are left out; one that is new since
  // they were saved goes in its usual place, shown or hidden as by default.
  function savedColumns() {
    const { order, shown } = layout.saved;
    const known = Array.isArray(order) ? defaultOrder.filter((k) => order.includes(k)) : [];
    const columnOrder = known.sort((a, b) => order.indexOf(a) - order.indexOf(b)).slice();
    defaultOrder.forEach((k, i) => {
      if (!known.includes(k)) columnOrder.splice(i ? columnOrder.indexOf(defaultOrder[i - 1]) + 1 : 0, 0, k);
    });
    const isShown = (k) =>
      Array.isArray(shown) && known.includes(k) ? shown.includes(k) : opts.defaultVisible.includes(k);
    return { columnOrder, visible: new Set(defaultOrder.filter(isShown)) };
  }
  const saveColumns = () => layout.save({ order: [...columnOrder], shown: [...visible] });
  const saveSort = () => layout.save({ sort: { key: sortKey, dir: sortDir } });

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
    reorderRows(opts.bodyEl, sortOrder(rows, { key: sortKey, dir: sortDir }, opts.sortValueFn));
  }

  // Build the header and body from the current columns and data.
  function render() {
    const cols = activeCols();
    opts.headerEl.innerHTML = cols
      .map(
        (c) =>
          `<div class="header-cell${c.frozen ? ' frozen-head' : ''}" data-key="${c.key}" role="button" tabindex="0"${c.title ? ` title="${esc(c.title)}"` : ''}>${c.label}</div>`,
      )
      .join('');
    sizes.show(cols);
    opts.headerEl.querySelectorAll('.header-cell').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (isResizeClick(e)) return;
        const key = el.dataset.key;
        if (sortKey === key) sortDir = -sortDir;
        else {
          sortKey = key;
          sortDir = 1;
        }
        applySort();
        saveSort();
        if (opts.onSort) opts.onSort(sortKey, sortDir);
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
        saveColumns();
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
        saveColumns();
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
      saveColumns();
      renderColsPanel();
      render();
    });
  if (opts.colsDeselectAllEl)
    opts.colsDeselectAllEl.addEventListener('click', () => {
      visible.clear();
      saveColumns();
      renderColsPanel();
      render();
    });
  // Everything as it first was: columns, order, sort and widths.
  if (opts.colsResetEl)
    opts.colsResetEl.addEventListener('click', () => {
      layout.save({ order: undefined, shown: undefined, sort: undefined });
      columnOrder.splice(0, columnOrder.length, ...defaultOrder);
      visible.clear();
      opts.defaultVisible.forEach((k) => visible.add(k));
      sortKey = opts.defaultSort;
      sortDir = 1;
      sizes.reset();
      renderColsPanel();
      render();
      if (opts.onSort) opts.onSort(sortKey, sortDir);
    });

  renderColsPanel();
  render();
  // setSort: lets a page option (e.g. Progress "Sort by level") pick the sort column.
  // restoredSort: the sort it started with, when that came from an earlier visit.
  return {
    render,
    restoredSort: restoredSort ? { key: sortKey, dir: sortDir } : null,
    setSort(key, dir = 1) {
      sortKey = key;
      sortDir = dir;
      applySort();
      saveSort();
    },
  };
}

/* ============================ shared state ============================ */
const pageLoaders = {}; // page id -> async loader fn (filled by app.js + pages.js)
let currentPage = 'home';
const filters = { tabs: new Set(), groups: new Set(), players: new Set(), farms: new Set() };
let FARM_LIST = []; // [{id, name}] for the farm filter

function filterQuery() {
  const p = new URLSearchParams();
  filters.tabs.forEach((name) => p.append('tabs[]', name));
  filters.groups.forEach((name) => p.append('groups[]', name));
  filters.players.forEach((id) => p.append('players[]', id));
  filters.farms.forEach((id) => p.append('farms[]', id));
  const s = p.toString();
  return s ? '?' + s : '';
}

/* ============================ pages that refresh themselves ============================ */
// Home, Alerts, Resources, Progress, Auto Rally and Performance load again every minute while they
// are open. Players and Action Config don't: they have forms and choices a reload would lose.
const AUTO_REFRESH_MS = 60_000;
const livePages = {}; // page id -> its loads: { no, newest, running, startedAt }
let autoTimer;

// Registers such a page and returns its loader. `read(get)` fetches the data with `get(path)`;
// `show(data)` puts it on the page. Only the newest load is ever shown: an older one that answers
// late ends the way the newest does. A loader answers false when it left the page as it was.
function livePage(page, read, show) {
  const loads = (livePages[page] = { no: 0, newest: null, running: 0, startedAt: 0 });
  async function run(mine, auto) {
    let data;
    loads.running++;
    try {
      data = await read((path) => api(path, { auto }));
    } catch (err) {
      if (mine !== loads.no) return loads.newest;
      throw err;
    } finally {
      loads.running--;
    }
    if (mine !== loads.no) return loads.newest;
    if (!auto) return show(data);
    // The viewer may have started something, or left the page, while the answer was on its way.
    if (currentPage !== page || viewerBusy()) return false;
    keepView(page, () => show(data));
  }
  pageLoaders[page] = ({ auto = false } = {}) => {
    loads.startedAt = Date.now();
    waitForNextRefresh();
    loads.no++;
    loads.newest = run(loads.no, auto);
    return loads.newest;
  };
  return pageLoaders[page];
}

function waitForNextRefresh() {
  clearTimeout(autoTimer);
  autoTimer = setTimeout(autoRefresh, AUTO_REFRESH_MS);
}
// A refresh that comes at a bad moment is skipped; the next one is a minute later.
function autoRefresh() {
  waitForNextRefresh();
  const loads = livePages[currentPage];
  if (!loads || loads.running || document.hidden || !signedIn || $app.hidden || viewerBusy()) return;
  loadPage(currentPage, { auto: true });
}
document.addEventListener('visibilitychange', () => {
  const loads = livePages[currentPage];
  if (!document.hidden && loads && Date.now() - loads.startedAt >= AUTO_REFRESH_MS) autoRefresh();
});

// True while rebuilding the page would get in the viewer's way: a menu is open, they are typing or
// editing a cell, dragging a column's edge, have text selected, or a change is still being saved.
// (Tick boxes are only in the menus, and keep the focus after their menu has closed.)
const OPEN_MENUS = '.filter-panel.open, .cols-panel.open, .theme-menu.open';
const TYPING_IN = 'input:not([type="checkbox"]), textarea, select';
function viewerBusy() {
  const focused = document.activeElement;
  return !!(
    savesRunning ||
    document.querySelector(OPEN_MENUS) ||
    document.querySelector('.table-scroll.resizing') ||
    (focused && focused.matches(TYPING_IN)) ||
    window.getSelection()?.toString()
  );
}

// Changes a page without moving the viewer: the scroll positions stay, and so does the keyboard
// focus when the element that had it was rebuilt.
function keepView(page, change) {
  const pageEl = document.getElementById('page-' + page);
  const scrolled = [document.documentElement, ...pageEl.querySelectorAll('.table-scroll, .alert-list')].map(
    (el) => [el, el.scrollTop, el.scrollLeft],
  );
  const focused = pageEl.contains(document.activeElement) ? document.activeElement : null;
  const findAgain = focused && sameElement(focused);
  change();
  if (focused && !document.contains(focused)) {
    const again = findAgain();
    if (again) again.focus({ preventScroll: true });
  }
  scrolled.forEach(([el, top, left]) => {
    if (el.scrollTop !== top) el.scrollTop = top;
    if (el.scrollLeft !== left) el.scrollLeft = left;
  });
}
// Finds an element again after its surroundings were rebuilt: the same tag with the same data-*
// attributes, in the same part of the page (the nearest element with an id).
function sameElement(el) {
  const part = el.parentElement.closest('[id]').id;
  const names = el.getAttributeNames().filter((n) => n.startsWith('data-'));
  return () =>
    [...document.getElementById(part).querySelectorAll(el.tagName.toLowerCase())].find((other) =>
      names.every((n) => other.getAttribute(n) === el.getAttribute(n)),
    );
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
  numbers: "How it's calculated",
  admin: 'Players & farms',
  bot: 'Bot & alerts',
  themes: 'Themes',
};
const ADMIN_PAGES = ['admin', 'bot', 'themes']; // never on a player link
function pageFromAddress() {
  const m = window.location.hash.match(/^#\/([\w-]+)/);
  const page = m ? m[1] : 'home';
  return PAGES[page] && canSee(page) ? page : 'home';
}
// The pages this player link shows besides Home, as the server says with every load of Home
// (server/playerPages.js). The server refuses the data of the others; here they leave the menu, and
// Home leaves out the Alerts and Auto Rally cards. The resource totals always stay on Home.
let linkPages = [];
function canSee(page) {
  if (!PLAYER_TOKEN || page === 'home') return true;
  return !ADMIN_PAGES.includes(page) && linkPages.includes(page);
}
function setLinkPages(pages) {
  if (!PLAYER_TOKEN) return;
  linkPages = pages;
  document.querySelectorAll('.nav-item[data-page]').forEach((n) => (n.hidden = !canSee(n.dataset.page)));
  document.getElementById('alertsCard').hidden = !canSee('alerts');
  if (window.fdNumbers) window.fdNumbers.refresh();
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
function loadPage(page, { auto = false } = {}) {
  const loader = pageLoaders[page];
  if (!loader) return Promise.resolve();
  return Promise.resolve()
    .then(() => loader({ auto }))
    .then(
      (shown) => {
        if (shown !== false) pageNotice(page, null);
      },
      (err) => {
        if (err && err.status === 401) return;
        pageNotice(page, `Couldn't load ${PAGES[page]}: ${err.message || 'unknown error'}`);
      },
    );
}
// Adds `load` to what a page loads, for a page made of cards that each have their own script.
function addPageLoader(page, load) {
  const before = pageLoaders[page];
  pageLoaders[page] = before ? () => Promise.all([before(), load()]) : load;
}
function pageNotice(page, message) {
  const pageEl = document.getElementById('page-' + page);
  let el = pageEl.querySelector(':scope > .page-error');
  if (!message) {
    if (el) el.remove();
    return;
  }
  // Already said (a refresh that keeps failing): not read out again every minute.
  if (el && el.querySelector('span').textContent === message) return;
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

/* ============================ cards that fold ============================ */
// A card with data-fold="<name>" folds and opens by its title (also with Enter or Space, below).
// It starts as in index.html (open, or folded with class "collapsed"); each browser remembers
// what it chose.
function setFolded(card, folded) {
  card.classList.toggle('collapsed', folded);
  card.querySelector('.card-head').setAttribute('aria-expanded', String(!folded));
}
function foldCard(card, folded) {
  setFolded(card, folded);
  writeText(`vd-${card.dataset.fold}-open`, folded ? '0' : '1');
}
document.querySelectorAll('.card[data-fold]').forEach((card) => {
  const head = card.querySelector('.card-head');
  head.setAttribute('role', 'button');
  head.setAttribute('tabindex', '0');
  const open = readText(`vd-${card.dataset.fold}-open`);
  setFolded(card, open === null ? card.classList.contains('collapsed') : open === '0');
  head.addEventListener('click', () => foldCard(card, !card.classList.contains('collapsed')));
});

/* ============================ menus and keyboard ============================ */
// A filter list, the column picker or the theme menu closes when you click anywhere else or
// press Escape; opening one closes the others.
function closeMenus(keep = null) {
  document.querySelectorAll(OPEN_MENUS).forEach((m) => {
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

// A top-bar filter with a tick list: button, panel, Select all / Deselect all and a count
// (index.html: <id>Btn, <id>Panel, <id>List, …). `chosen` is its Set in `filters`.
function tickFilter(id, chosen) {
  const el = (part) => document.getElementById(id + part);
  let options = []; // [{ value, label }]
  const showCount = () => (el('Count').textContent = chosen.size || 'All');
  function render() {
    showCount();
    el('List').innerHTML = options
      .map(
        (o, i) =>
          `<label class="filter-row"><input type="checkbox" data-option="${i}"${chosen.has(o.value) ? ' checked' : ''}> ${esc(o.label)}</label>`,
      )
      .join('');
  }
  el('List').addEventListener('change', (e) => {
    const { value } = options[Number(e.target.dataset.option)];
    if (e.target.checked) chosen.add(value);
    else chosen.delete(value);
    showCount();
    refresh();
  });
  el('SelectAll').addEventListener('click', () => {
    options.forEach((o) => chosen.add(o.value));
    render();
    refresh();
  });
  el('DeselectAll').addEventListener('click', () => {
    chosen.clear();
    render();
    refresh();
  });
  el('Btn').addEventListener('click', () => el('Panel').classList.toggle('open'));
  return {
    setOptions(list) {
      options = list;
      el('Btn').hidden = false;
      render();
    },
    hide: () => (el('Btn').hidden = true),
  };
}
const tabsFilter = tickFilter('tabs', filters.tabs);
const groupsFilter = tickFilter('groups', filters.groups);
const playersFilter = tickFilter('players', filters.players);

async function loadFilterLists() {
  try {
    const { players } = await api('/api/players');
    // A hidden player (and their farms) is off the dashboard, so not offered as a filter either.
    playersFilter.setOptions(players.filter((p) => !p.hidden).map((p) => ({ value: p.id, label: p.name })));
  } catch {
    // player-scoped requests can't list players (or filter by tab or group); hide those buttons
    for (const f of [playersFilter, tabsFilter, groupsFilter]) f.hide();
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
  await loadFilterLists();
}

// The Tabs and Groups filters: the bot tabs that have farms, and the bot's own groups, both from
// the Home overview loaded at start. Choosing some narrows every page to the farms in them.
function loadTabAndGroupFilters() {
  const tabs = (OVERVIEW.tab_summary || []).filter((t) => t.farms > 0);
  tabsFilter.setOptions(tabs.map((t) => ({ value: t.name, label: t.name })));
  if (!tabs.length) tabsFilter.hide();
  // '' stands for the farms without a group, here and in the request (server/api/scope.js).
  const groups = OVERVIEW.bot_groups || [];
  groupsFilter.setOptions(groups.map((g) => ({ value: g.name ?? '', label: g.name ?? 'No group' })));
  if (!groups.some((g) => g.name)) groupsFilter.hide();
}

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
  .getElementById('farmsBtn')
  .addEventListener('click', () => document.getElementById('farmsPanel').classList.toggle('open'));

function refresh() {
  return loadPage(currentPage);
}

/* ============================ Home ============================ */
let OVERVIEW = { server_summary: {}, farm_rows: [] };
let ALERTS = [];

const DAY_TIP = 'The last 24 hours';
const VISIT_TIP = "from the emulator's launch to its close";
// The rule itself: server/api/visitOutcome.js.
const VISIT_OK_TIP =
  "A visit counts as OK if at most one action failed, or at least 75% of its actions worked. Skipped actions don't count.";
const HOME_COLUMNS = [
  { key: 'farm', label: 'Farm', width: 190, frozen: true },
  { key: 'instance', label: '#', width: 60 },
  { key: 'status', label: 'Status', width: 118 },
  { key: 'chars', label: 'Chars', width: 74, title: 'How many characters the farm plays' },
  { key: 'lastRun', label: 'Last run', width: 116 },
  {
    key: 'avgCycle',
    label: 'Visit length',
    width: 120,
    title: `The usual (median) visit of the last 7 days, ${VISIT_TIP}`,
  },
  { key: 'lastCycle', label: 'Last visit', width: 108, title: `The newest visit, ${VISIT_TIP}` },
  { key: 'vsMedian', label: 'vs usual', width: 108, title: 'Last visit compared with Visit length' },
  { key: 'ch', label: 'CH', width: 56 },
  { key: 'tribe', label: 'Tribe', width: 124 },
  // How the bot is organised: not for player links, and the server doesn't send it to them.
  ...(PLAYER_TOKEN
    ? []
    : [
        { key: 'group', label: 'Group', width: 170, title: "The farm's group in Vending Machine" },
        { key: 'tab', label: 'Tab', width: 130, title: 'The Vending Machine tab that runs the farm' },
      ]),
  { key: 'food', label: 'Food', width: 96 },
  { key: 'wood', label: 'Wood', width: 96 },
  { key: 'stone', label: 'Stone', width: 96 },
  { key: 'gold', label: 'Gold', width: 96 },
  { key: 'recoveries', label: 'Recoveries', width: 104, title: DAY_TIP },
  { key: 'uptime', label: 'Uptime %', width: 100, title: `${DAY_TIP}. ${VISIT_OK_TIP}` },
  { key: 'success12h', label: 'Success 12h', width: 104, title: `OK visits, last 12 hours. ${VISIT_OK_TIP}` },
  { key: 'success24h', label: 'Success 24h', width: 104, title: `OK visits, last 24 hours. ${VISIT_OK_TIP}` },
  { key: 'device', label: 'Device ID', width: 150, title: "The emulator's game device ID at its last turn" },
  { key: 'gameVersion', label: 'Game version', width: 116 },
  { key: 'lastLogout', label: 'Last logout', width: 130, title: 'Why the game last logged the farm out' },
];
// The start of a device ID (all of it in the tooltip), marked when farms on other instances have
// the same one: the game then logs one out when both are online.
function deviceValue(row) {
  if (!row.device_id) return DASH;
  const n = row.device_shared_with || 0;
  const tip = row.device_id + (n ? ` · shared with ${n} farm${n === 1 ? '' : 's'} on other instances` : '');
  const text = esc(row.device_id.slice(0, 8)) + (n ? ` ⚠ ${n + 1}` : '');
  return `<span${n ? ' class="pos"' : ''} title="${esc(tip)}">${text}</span>`;
}
// "KickUserReason_OtherLogin" -> "Other login"; "None" when the bot said so.
function logoutReason(row) {
  if (!row.last_logout_reason) return row.device_info_at ? 'None' : null;
  const words = row.last_logout_reason
    .replace(/^KickUserReason_/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
// The farm's characters. The game's own count of starred ones is the cross-check: a different
// number is marked.
function charsValue(row) {
  const n = row.character_count || 1;
  const game = row.starred_count;
  if (game == null || game === n) return String(n);
  return `<span class="pos" title="${esc(`The game counts ${game} starred`)}">${n} ⚠</span>`;
}
// "New" on a character found in the last 48 hours; × dismisses it for everyone.
function newBadge(row) {
  if (!row.is_new) return '';
  return `<span class="new-badge" title="Found in the last 48 hours">New<button data-dismiss-new="${esc(row.character_id)}" data-farm="${esc(row.farm_id)}" title="Dismiss" aria-label="Dismiss New">×</button></span>`;
}
// "?" while it isn't certain which character played the farm's last visit.
const UNSURE_TEXT =
  "Not sure which character the bot played on this farm's last visit. That visit's resources, CH, tribe " +
  'and progress are left out. This goes away after a visit where it is clear.';
function unsureBadge(row) {
  if (!row.visit_unsure) return '';
  return `<span class="unsure-badge" role="img" title="${esc(UNSURE_TEXT)}" aria-label="${esc(UNSURE_TEXT)}">?</span>`;
}
function homeCell(row, key) {
  switch (key) {
    case 'farm':
      return farmLabel(row.name, {
        chars: row.character_count,
        owner: row.owner_name,
        lead: unsureBadge(row),
        // Hiding is operator only: no buttons for it on a player link.
        extra: PLAYER_TOKEN
          ? newBadge(row)
          : `${newBadge(row)}<button class="farm-hide" data-hide="${esc(row.farm_id)}" title="Hide from dashboard"><i class="ti ti-eye-off"></i></button>`,
        ownerExtra:
          row.player_id == null || PLAYER_TOKEN
            ? ''
            : `<button class="farm-hide" data-hide-player="${esc(row.player_id)}" data-name="${esc(row.owner_name)}" title="Hide ${esc(row.owner_name)} and all their farms"><i class="ti ti-eye-off"></i></button>`,
      });
    case 'instance':
      return row.instance_id == null ? '—' : esc(row.instance_id);
    case 'status':
      return `<span class="status-${esc(row.status)}"><span class="status-dot"></span><span class="status-text">${esc(STATUS_LABEL[row.status] || row.status)}</span></span>`;
    case 'chars':
      return charsValue(row);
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
    case 'tribe':
      return tribeValue(row);
    case 'group':
      return textValue(row.bot_group);
    case 'tab':
      return textValue(row.tab);
    case 'food':
    case 'wood':
    case 'stone':
    case 'gold':
      return resourceValue(row[key]);
    case 'recoveries':
      return countValue(row.recovery_count_24h, 'pos');
    case 'uptime':
      return row.uptime_pct_24h == null
        ? DASH
        : row.uptime_pct_24h < 70
          ? `<span class="uptime-low">${row.uptime_pct_24h}%</span>`
          : `${row.uptime_pct_24h}%`;
    case 'success12h':
      return countValue(row.success_count_12h, 'resource');
    case 'success24h':
      return countValue(row.success_count_24h, 'resource');
    case 'device':
      return deviceValue(row);
    case 'gameVersion':
      return row.game_version ? esc(row.game_version) : DASH;
    case 'lastLogout':
      return esc(logoutReason(row) || '') || DASH;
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
    case 'chars':
      return row.character_count || 1;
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
    case 'tribe':
      return tribeSort(row);
    case 'group':
      return row.bot_group ? row.bot_group.toLowerCase() : null;
    case 'tab':
      return row.tab ? row.tab.toLowerCase() : null;
    case 'food':
      return row.food ?? -1;
    case 'wood':
      return row.wood ?? -1;
    case 'stone':
      return row.stone ?? -1;
    case 'gold':
      return row.gold ?? -1;
    case 'recoveries':
      return row.recovery_count_24h ?? -1;
    case 'uptime':
      return row.uptime_pct_24h ?? -1;
    case 'success12h':
      return row.success_count_12h ?? -1;
    case 'success24h':
      return row.success_count_24h ?? -1;
    case 'device':
      // Shared IDs together, most shared last.
      return String(row.device_shared_with || 0).padStart(5, '0') + (row.device_id || '');
    case 'gameVersion':
      return row.game_version || '';
    case 'lastLogout':
      return logoutReason(row) || '';
    default:
      return 0;
  }
}
// The "New" button above the table, there while any character is new: shows only those.
let homeNewOnly = false;
function renderNewChip() {
  const n = OVERVIEW.farm_rows.filter((r) => r.is_new).length;
  if (!n) homeNewOnly = false;
  const chip = document.getElementById('homeNewChip');
  chip.hidden = !n;
  chip.textContent = `New · ${n}`;
  chip.classList.toggle('on', homeNewOnly);
}
document.getElementById('homeNewChip').addEventListener('click', () => {
  homeNewOnly = !homeNewOnly;
  renderNewChip();
  homeTable.render();
});
const homeTable = makeTable({
  id: 'home',
  headerEl: document.getElementById('homeHeaderRow'),
  bodyEl: document.getElementById('homeBodyRows'),
  colsBtnEl: document.getElementById('homeColsBtn'),
  colsPanelEl: document.getElementById('homeColsPanel'),
  colsListEl: document.getElementById('homeColsList'),
  colsSelectAllEl: document.getElementById('homeColsSelectAll'),
  colsDeselectAllEl: document.getElementById('homeColsDeselectAll'),
  colsResetEl: document.getElementById('homeColsReset'),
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
    // Players see their resources without looking for the columns.
    ...(PLAYER_TOKEN ? RESOURCES : []),
  ],
  getData: () => (homeNewOnly ? OVERVIEW.farm_rows.filter((r) => r.is_new) : OVERVIEW.farm_rows),
  cellRenderer: homeCell,
  sortValueFn: homeSort,
  rowStatusKey: 'status',
  defaultSort: 'instance',
});

editTribe(document.getElementById('homeBodyRows'), () => OVERVIEW.farm_rows);

// Per-row "hide from dashboard" control (operator only — the button is only in
// the operator's Home table; player links never see it). Hiding is reversible
// via Admin → Hidden farms, so a confirm is enough.
document.getElementById('homeBodyRows').addEventListener('click', async (e) => {
  const newBtn = e.target.closest('[data-dismiss-new]');
  if (newBtn) {
    const { farm, dismissNew } = newBtn.dataset;
    await api(`/api/farms/${encodeURIComponent(farm)}/characters/${dismissNew}/dismiss-new`, {
      method: 'POST',
    }).catch(failed('dismiss New'));
    return loadHome();
  }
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
  // Bot watchdog: on / paused / stopped, dry run or live.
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
  // One whole visit per farm (a farm's character rows each show only their character's share).
  // Auto Rally farms stay out: their visits last hours by design (rally.js).
  const active = [
    ...new Map(
      OVERVIEW.farm_rows
        .filter((f) => f.active && f.tab_kind !== 'Rally' && f.visits_7d_count > 0)
        .map((f) => [f.farm_id, f]),
    ).values(),
  ];
  // The average of all their visits, long ones included: what a worker really spends per farm.
  const sum = (key) => active.reduce((n, f) => n + f[key], 0);
  const avg = active.length ? Math.round(sum('visits_7d_seconds') / sum('visits_7d_count') / 60) : null;
  document.getElementById('avgCycleVal').textContent = avg == null ? '—' : avg + 'm';
  document.getElementById('avgCycleSub').textContent = active.length
    ? '7 days · ' + active.length + ' active farms'
    : '—';
  // Characters, not accounts: a farm counts once per character.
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
  if (!canSee('alerts')) {
    line.textContent = '';
    list.innerHTML = '';
    return;
  }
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
    <div class="alert-row" ${canMarkRead(a) ? `data-id="${a.id}" role="button" tabindex="0"` : ''}>
      <span class="alert-dot tone-fill tone-${a.level === 'error' ? 'error' : 'warning'}"></span>
      <div class="alert-main"><div class="farm">${esc(a.farm_name || 'Server')}</div>${a.owner_name ? `<div class="owner">${esc(a.owner_name)}</div>` : ''}</div>
      <div class="alert-desc">${esc(a.message)}</div>
      <span class="alert-src-badge">${a.source === 'bot' ? 'Vending' : 'Dashboard'}</span>
      <span class="alert-time">${fmtMinAgo(a.created_at)}</span>
    </div>`,
    )
    .join('');
  list.querySelectorAll('.alert-row[data-id]').forEach((el) =>
    el.addEventListener('click', async () => {
      await markRead([el.dataset.id]);
      await loadHome();
    }),
  );
}
document
  .getElementById('alertsCardHead')
  .addEventListener('click', () => document.getElementById('alertsCard').classList.toggle('collapsed'));

// Server cycle by tab: one tile per bot tab. "Show idle tabs"
// is remembered in this browser.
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
  const showIdle = readText(TC_IDLE_KEY) === '1';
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
document.getElementById('tabCycleIdleToggle').addEventListener('click', () => {
  writeText(TC_IDLE_KEY, readText(TC_IDLE_KEY) === '1' ? '0' : '1');
  renderTabCycle();
});

async function readHome(get) {
  const overview = get('/api/overview' + filterQuery());
  // A player link first hears which pages it shows, and asks only for their data.
  const pages = PLAYER_TOKEN ? (await overview).pages : null;
  const ifShown = (page, read, without) => (!pages || pages.includes(page) ? read() : without);
  return Promise.all([
    overview,
    ifShown('alerts', () => get('/api/alerts?show=unread'), { alerts: [] }),
    // The Auto Rally card (rally.js): Home still loads if it fails, the card just stays hidden.
    ifShown('rally', () => get('/api/rally' + filterQuery()).catch(() => null), null),
  ]);
}
function showHome([ov, alerts, rally]) {
  OVERVIEW = ov;
  setLinkPages(ov.pages);
  ALERTS = alerts.alerts;
  renderStatus();
  if (window.fdSystem) window.fdSystem.render();
  renderTabCycle();
  if (window.fdRally) window.fdRally.renderHomeCard(rally);
  renderAlerts();
  renderNewChip();
  homeTable.render();
}
const loadHome = livePage('home', readHome, showHome);

/* ============================ themes ============================ */
// The built-in list, the colour names and the hex check: themes.js. Each viewer's choice is kept
// in their browser; the custom themes, the hidden list and the default come from the server
// (/api/themes).
const { DEFAULT_THEME, BUILT_IN_THEMES, COLOR_KEYS, normalizeHex, isLight } = window.fdThemes;
const THEME_KEY = 'fd-theme';
// "yes" when the viewer picked that theme, "no" when it is just the default. Missing in a browser
// from before there was a choice of default: then anything but the built-in one was picked.
const THEME_PICKED_KEY = 'fd-theme-picked';
// A copy of the chosen custom theme, so the next visit starts in its colours instead of showing
// Default until the server has answered.
const THEME_COPY_KEY = 'fd-theme-copy';

// A custom theme as the pages use it, or null if it isn't one. Only real hex colours get through.
function customTheme(t) {
  if (!t || typeof t.id !== 'string' || !t.colors) return null;
  const colors = {};
  for (const key of COLOR_KEYS) {
    const hex = normalizeHex(t.colors[key]);
    if (hex) colors[key] = hex;
  }
  const { id, name, base, manual = [] } = t;
  return { id, name, base, manual, colors, custom: true, swatch: colors['--accent-purple'] || '#888888' };
}
function storedThemeCopy() {
  try {
    return customTheme(readStored(THEME_COPY_KEY));
  } catch {
    return null;
  }
}

let customThemes = [storedThemeCopy()].filter(Boolean);
let hiddenThemes = new Set();
let defaultTheme = DEFAULT_THEME; // the admin's choice
let currentTheme = readText(THEME_KEY) || DEFAULT_THEME;
let themePicked = readText(THEME_PICKED_KEY)
  ? readText(THEME_PICKED_KEY) === 'yes'
  : currentTheme !== DEFAULT_THEME;
const allThemes = () => [...BUILT_IN_THEMES, ...customThemes];
const findTheme = (id) => allThemes().find((t) => t.id === id);

// Puts a theme's colours on the page: a built-in one by its rules in styles.css (data-theme), a
// custom one by its own colours on top of the built-in it is based on.
let shownTheme = null;
function showTheme(t) {
  shownTheme = t;
  const root = document.documentElement;
  const base = t.colors ? t.base : t.id;
  if (!base || base === DEFAULT_THEME) root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', base);
  for (const key of COLOR_KEYS) {
    if (t.colors && t.colors[key]) root.style.setProperty(key, t.colors[key]);
    else root.style.removeProperty(key);
  }
  if (t.colors && t.colors['--bg-base'] && isLight(t.colors['--bg-base']))
    root.style.setProperty('color-scheme', 'light');
  else root.style.removeProperty('color-scheme');
}
// All 33 colours of a theme. A built-in one's are read from the stylesheet, by showing it for a
// moment (nothing is drawn in between).
function themeColors(t) {
  const before = shownTheme;
  showTheme(t);
  const style = getComputedStyle(document.documentElement);
  const colors = Object.fromEntries(
    COLOR_KEYS.map((key) => [key, normalizeHex(style.getPropertyValue(key)) || '#888888']),
  );
  showTheme(before);
  return colors;
}

function applyTheme(id) {
  const t = findTheme(id) || BUILT_IN_THEMES[0];
  currentTheme = t.id;
  writeText(THEME_KEY, t.id);
  writeText(THEME_PICKED_KEY, themePicked ? 'yes' : 'no');
  if (t.custom) writeStored(THEME_COPY_KEY, t);
  else writeText(THEME_COPY_KEY, null);
  showTheme(t);
  document.getElementById('themeLabel').textContent = t.name;
  document.getElementById('themeSw').style.background = t.swatch;
  document
    .querySelectorAll('#themeMenu button')
    .forEach((b) => b.classList.toggle('on', b.dataset.t === t.id));
}
function pickTheme(id) {
  themePicked = true;
  applyTheme(id);
}
function renderThemeMenu() {
  document.getElementById('themeMenu').innerHTML = allThemes()
    .filter((t) => !hiddenThemes.has(t.id))
    .map(
      (t) =>
        `<button data-t="${esc(t.id)}"><span class="sw" style="background:${t.swatch}"></span><span class="lbl">${esc(t.name)}</span><span class="chk">✓</span></button>`,
    )
    .join('');
  document.querySelectorAll('#themeMenu button').forEach((b) =>
    b.addEventListener('click', () => {
      pickTheme(b.dataset.t);
      document.getElementById('themeMenu').classList.remove('open');
    }),
  );
}
// The server's lists ({ custom, hidden, defaultId }): redo the menu, and show the default to anyone
// who hasn't picked a theme or whose theme is now hidden or deleted.
function setThemeLists({ custom, hidden, defaultId }) {
  customThemes = custom.map(customTheme).filter(Boolean);
  hiddenThemes = new Set(hidden);
  defaultTheme = defaultId;
  renderThemeMenu();
  themePicked = themePicked && !!findTheme(currentTheme) && !hiddenThemes.has(currentTheme);
  applyTheme(themePicked ? currentTheme : defaultTheme);
}
// Returns the server's answer; `damaged` in it says what is wrong with the themes file. When nothing
// in the file could be read there are no lists, and the themes here stay as they are.
async function loadThemes() {
  const lists = await api('/api/themes');
  if (lists.custom) setThemeLists(lists);
  return lists;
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
if (!findTheme(currentTheme)) themePicked = false;
applyTheme(currentTheme);

/* ============================ boot ============================ */
async function boot() {
  if (PLAYER_TOKEN) {
    setLinkPages([]); // until the server says which
    // A player link identifies the player itself — no login, no logout, and the
    // operator-only Admin pages are hidden entirely.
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
  if (!PLAYER_TOKEN) atSignIn.forEach((run) => run());
  loadTabAndGroupFilters();
  // If the themes don't load, the one this browser last used simply stays.
  await Promise.all([loadFilterLists(), loadThemes().catch(() => {})]);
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
window.fd = {
  DAY_MS,
  RESOURCES,
  fmtShort,
  isPlayerLink: !!PLAYER_TOKEN,
  canSee,
  fmtMinAgo,
  fmtDaysAgo,
  fmtDelta,
  fmtHours,
  fmtDur,
  esc,
  api,
  makeTable,
  notify,
  failed,
  markRead,
  canMarkRead,
  readText,
  writeText,
  readStored,
  writeStored,
  // shared table helpers
  setColumns,
  resizableTable,
  DASH,
  charBadge,
  cell,
  farmLabel,
  resourceValue,
  tribeValue,
  tribeSort,
  editTribe,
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
  addPageLoader,
  atSignIn,
  foldCard,
  livePage,
  filters,
  setFarmList,
  setPlayerHidden,
  // for the theme editor (themeEditor.js)
  themes: {
    all: allThemes,
    find: findTheme,
    isHidden: (id) => hiddenThemes.has(id),
    isDefault: (id) => id === defaultTheme,
    colorsOf: themeColors,
    load: loadThemes,
    setLists: setThemeLists,
    pick: pickTheme,
    preview: showTheme,
    endPreview: () => applyTheme(currentTheme),
  },
};
