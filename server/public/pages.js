'use strict';

// pages.js — renderers for the Alerts, Resources, Performance, Action Config and
// Players pages. Uses the window.fd namespace populated by app.js.

const fd = window.fd;
const RES_LABEL = { food: 'Food', wood: 'Wood', stone: 'Stone', gold: 'Gold' };
// Column widths shared by more than one table.
const RES_FARM_WIDTH = 210;
const PERF_FARM_WIDTH = 190;
const PERF_CELL_WIDTH = 92;
// Click-to-sort state per table ({ key, dir }); fd.sortable applies it. Empty cells always
// sort last; a Total or Median row stays on top whatever the sort.
const tableSort = {
  matrix: { key: null, dir: 1 },
  actions: { key: null, dir: 1 },
  res: { key: null, dir: 1 },
  tax: { key: null, dir: 1 },
};

// The tables here whose columns can be made wider or narrower; the browser remembers the widths.
const resizable = (id, header, reset) =>
  fd.resizableTable(id, document.getElementById(header), document.getElementById(reset));
const resWidths = resizable('resources', 'resHeaderRow', 'resWidthsReset');
const taxWidths = resizable('tax', 'taxHeaderRow', 'taxWidthsReset');
const matrixWidths = resizable('farm-timings', 'perfMatrixHeaderRow', 'perfMatrixWidthsReset');
// The Alerts log's header is in index.html, in this order. Event takes the space that is left until
// it is given a width of its own.
resizable('alerts-log', 'alertsHeaderRow', 'alertsWidthsReset').show([
  { key: 'time', width: 120 },
  { key: 'level', width: 112 },
  { key: 'farm', width: 170 },
  { key: 'event', width: 'minmax(240px, 1fr)', min: 240, max: 1600 },
  { key: 'source', width: 120 },
  { key: 'status', width: 110 },
]);

/* ============================ ALERTS ============================ */
// Log filters: two groups, level and source. A group with nothing selected doesn't
// filter, so by default the log shows everything; picking "Vending" shows all
// Vending lines, and "Vending" + "Error" narrows to Vending errors.
const alertsState = {
  all: [], // every unread alert and the recent read ones; with showOlder, all of them
  showOlder: false, // until the page is closed
  acked: new Set(),
  openGroups: new Set(), // the inbox groups that are open, by key, so a rebuild keeps them open
  sortMode: 'severity',
  levels: new Set(),
  sources: new Set(),
  term: '',
};
const passesLogFilters = (a) =>
  (!alertsState.levels.size || alertsState.levels.has(a.level)) &&
  (!alertsState.sources.size || alertsState.sources.has(a.source));
const activityState = { events: [] };

function relTime(ms) {
  if (!ms) return '—';
  const d = Math.round((Date.now() - ms) / 1000);
  if (d < 60) return d + 's ago';
  if (d < 3600) return Math.round(d / 60) + 'm ago';
  if (d < 86400) return Math.round(d / 3600) + 'h ago';
  return Math.round(d / 86400) + 'd ago';
}
function absTime(ms) {
  if (!ms) return '—';
  const d = new Date(ms),
    p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Inbox titles per alert type. Vending Machine's: server/ingest/vending/logCategories.js.
const ALERT_TYPE_TITLES = {
  login_rejected: 'Login refused — wrong password or security check',
  wrong_account: 'Logged into the wrong account',
  turn_skipped: 'Farm skipped — still stuck after restarts',
  turn_failed: 'Turn failed',
  character_skipped: 'Character skipped — switch failed',
  character_new: 'New character found',
  character_retired: 'Character retired — not seen for 5 days',
  login_held: 'Login on hold — fill in the IGG ID',
  igg_id_missing: 'Farm skipped — IGG ID not found or not confirmed',
  login_page_failed: "Login didn't finish",
  turn_frozen: "Frozen turn didn't stop",
  device_id_shared: 'Same device ID on two instances',
  instances_not_booting: 'Instances not booting — restart Vending Machine or the PC',
  disk_full: 'Disk over its limit',
  server_down: 'No data from the bot PC for 30 minutes',
  // The dashboard's own (server/api/alertsEngine.js)
  late: 'No activity — farm past its expected cycle',
  slow: 'Visit longer than usual',
  abort_spike: 'Many recoveries in 24 hours',
  // Auto Rally (server/api/rallyAlerts.js)
  rally_quiet: 'Auto Rally — nothing started or joined',
  rally_rendering: "Auto Rally — MuMu isn't drawing the map",
  rally_war: 'Auto Rally — Tribe → War not opening',
  rally_presets: 'Auto Rally — every preset out',
  rally_infirmary: 'Auto Rally — infirmary filling up',
};
// An error of the bot that the dashboard doesn't know shows its text.
function alertTitle(a) {
  if (ALERT_TYPE_TITLES[a.type]) return ALERT_TYPE_TITLES[a.type];
  const text = (a.type !== 'bot_error' && a.type) || a.message || '';
  return text.length > 74 ? text.slice(0, 74) + '…' : text;
}
function normMsg(m) {
  return (m || '').replace(/\d+(\.\d+)?/g, 'N').trim();
}
function isUnread(a) {
  return !a.acknowledged_at && !alertsState.acked.has(a.id);
}
// Unread, and this viewer can change that: what the Read buttons are for.
const canRead = (a) => isUnread(a) && fd.canMarkRead(a);
// Alerts per 24 hours, counted back from now, oldest first: the last 24 hours and the 7 days
// before them (always the last 24 hours, never from midnight).
function dailyCounts(pred) {
  const now = Date.now();
  const out = new Array(8).fill(0);
  for (const a of alertsState.all) {
    const daysAgo = Math.floor(Math.max(0, now - a.created_at) / fd.DAY_MS);
    if (daysAgo < out.length && pred(a)) out[out.length - 1 - daysAgo]++;
  }
  return out;
}
// `tone` is one of the stylesheet's tone classes (warning, error, dashboard, bot): it sets the
// colour of the label, the bars and the pill dot.
function spark(vals, tone) {
  const max = Math.max(...vals, 1);
  return `<svg viewBox="0 0 100 30" preserveAspectRatio="none" class="spark tone-${tone}">${vals.map((v, i) => `<rect x="${(i * (100 / vals.length) + 1).toFixed(2)}" y="${30 - Math.max(2, Math.round((v / max) * 26))}" width="${(100 / vals.length - 2).toFixed(2)}" height="${Math.max(2, Math.round((v / max) * 26))}" opacity="${(0.45 + i * 0.08).toFixed(2)}"/>`).join('')}</svg>`;
}
function trendRow(label, tone, pred) {
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const counts = dailyCounts(pred),
    vals = counts.slice(1),
    total = sum(vals),
    avg = sum(counts.slice(0, 7)) / 7, // the 7 days before the last 24 hours
    lastDay = counts[7];
  const pct = avg > 0 ? Math.round(((lastDay - avg) / avg) * 100) : 0;
  const change = `<b class="tone-text ${pct > 0 ? 'tone-worse' : 'tone-better'}" title="The last 24 hours (${lastDay}) against the average day of the 7 days before (${avg.toFixed(1)})">${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}%</b> vs 7d avg`;
  return `<div class="alert-trend-row"><span class="alert-trend-lbl tone-text tone-${tone}">${label}</span>${spark(vals, tone)}<span class="alert-trend-val">${total} in 7d · ${avg > 0 ? change : 'no history'}</span></div>`;
}
// A pill such as "3 Warning": coloured text and dot from the tone.
const pill = (tone, text) =>
  `<span class="alert-pill tone-text tone-${tone}"><span class="dot tone-fill"></span>${text}</span>`;

function renderAlertsStat() {
  const lastDay = alertsState.all.filter((a) => a.created_at > Date.now() - fd.DAY_MS);
  const warn = lastDay.filter((a) => a.level === 'warning').length,
    err = lastDay.filter((a) => a.level === 'error').length;
  const bot = lastDay.filter((a) => a.source === 'bot').length,
    dash = lastDay.filter((a) => a.source === 'dashboard').length;
  document.getElementById('statHero').textContent = lastDay.length;
  document.getElementById('statLevelPills').innerHTML =
    pill('warning', `${warn} Warning`) + pill('error', `${err} Error`);
  document.getElementById('statSourcePills').innerHTML =
    pill('dashboard', `${dash} Dashboard`) + pill('bot', `${bot} Vending Machine`);
  document.getElementById('statLevelTrend').innerHTML =
    trendRow('Warnings', 'warning', (a) => a.level === 'warning') +
    trendRow('Errors', 'error', (a) => a.level === 'error');
  document.getElementById('statSourceTrend').innerHTML =
    trendRow('Dashboard', 'dashboard', (a) => a.source === 'dashboard') +
    trendRow('Vending Machine', 'bot', (a) => a.source === 'bot');
  const all7 = dailyCounts(() => true).slice(1),
    max = Math.max(...all7, 1);
  document.getElementById('stat7d').innerHTML = all7
    .map(
      (v, i) =>
        `<rect x="${(i * (100 / 7) + 1).toFixed(2)}" y="${34 - Math.max(2, Math.round((v / max) * 32))}" width="${(100 / 7 - 2).toFixed(2)}" height="${Math.max(2, Math.round((v / max) * 32))}" opacity="${(0.45 + i * 0.08).toFixed(2)}"><title>${v}</title></rect>`,
    )
    .join('');
  document.getElementById('stat7dCap').innerHTML =
    `${all7.reduce((a, b) => a + b, 0)} total · peak <b class="strong-accent">${max}/day</b>`;
  const share = lastDay.length ? err / lastDay.length : 0;
  document
    .getElementById('alertStatCard')
    .style.setProperty(
      '--tile-color',
      share > 0.6 ? 'var(--level-error)' : share > 0.3 ? 'var(--status-slow)' : 'var(--status-running)',
    );
}

function alertGroups() {
  const map = new Map();
  alertsState.all.filter(isUnread).forEach((a) => {
    const key = (a.level || '') + '|' + (a.source || '') + '|' + normMsg(a.message || a.type);
    if (!map.has(key))
      map.set(key, {
        key,
        level: a.level,
        source: a.source,
        title: alertTitle(a),
        items: [],
        farms: new Set(),
        latest: 0,
      });
    const g = map.get(key);
    g.items.push(a);
    g.farms.add(a.farm_name || 'Server');
    if ((a.created_at || 0) > g.latest) g.latest = a.created_at;
  });
  const groups = [...map.values()];
  const sev = { error: 0, warning: 1, info: 2, success: 3 };
  groups.sort((a, b) =>
    alertsState.sortMode === 'count'
      ? b.items.length - a.items.length
      : alertsState.sortMode === 'recent'
        ? b.latest - a.latest
        : sev[a.level] - sev[b.level] || b.items.length - a.items.length,
  );
  return groups;
}

function renderInbox() {
  const groups = alertGroups();
  document.getElementById('inboxCount').textContent =
    groups.reduce((s, g) => s + g.items.length, 0) + ' open';
  const el = document.getElementById('inbox');
  const { openGroups } = alertsState;
  const keys = groups.map((g) => g.key);
  openGroups.forEach((key) => keys.includes(key) || openGroups.delete(key));
  if (!groups.length) {
    el.innerHTML = '<div class="inbox-clear">Inbox clear — nothing needs a decision.</div>';
    return;
  }
  el.innerHTML = groups
    .map((g) => {
      const farmPreview =
        [...g.farms].slice(0, 3).join(', ') + (g.farms.size > 3 ? ` +${g.farms.size - 3}` : '');
      const members = g.items
        .slice()
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, 25)
        .map(
          (a) => `
      <div class="member"><div><div class="m-farm">${fd.esc(a.farm_name || 'Server')}</div><div class="m-msg">${fd.esc(a.message)}</div></div><div class="m-time">${absTime(a.created_at)} · ${relTime(a.created_at)}</div>${canRead(a) ? `<button class="m-read" data-ack="${a.id}">Read</button>` : ''}</div>`,
        )
        .join('');
      const toRead = g.items.filter(canRead).length;
      const readGroup = toRead
        ? `<div class="grp-actions"><button class="grp-read" data-ackgroup="${fd.esc(g.key)}">Read group (${toRead})</button></div>`
        : '';
      return `<div class="grp${openGroups.has(g.key) ? ' open' : ''}"><div class="grp-head" data-group="${fd.esc(g.key)}" role="button" tabindex="0"><span class="g-dot tone-fill tone-${g.level === 'error' ? 'error' : 'warning'}"></span><div><div class="grp-title">${fd.esc(g.title)}</div><div class="grp-sub">${g.level === 'error' ? 'Error' : 'Warning'} · ${g.source === 'bot' ? 'Vending Machine' : 'Dashboard'}</div></div><span class="count-badge">${g.items.length}</span><span class="grp-farms">${fd.esc(farmPreview)}</span><span class="grp-latest">${relTime(g.latest)}</span></div><div class="grp-body">${readGroup}${members}</div></div>`;
    })
    .join('');
  el.querySelectorAll('.grp-head').forEach((h) =>
    h.addEventListener('click', () => {
      if (h.parentElement.classList.toggle('open')) openGroups.add(h.dataset.group);
      else openGroups.delete(h.dataset.group);
    }),
  );
  el.querySelectorAll('[data-ack]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      ack([Number(b.dataset.ack)]);
    }),
  );
  el.querySelectorAll('[data-ackgroup]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      ack(
        groups
          .find((g) => g.key === b.dataset.ackgroup)
          .items.filter(canRead)
          .map((a) => a.id),
      );
    }),
  );
}

function renderAlertsLog() {
  // Alerts plus activity-log entries (warnings and successes). Every Vending Machine line is
  // already sorted into one of these by the log reader, so raw log lines aren't listed here.
  const combined = [
    ...alertsState.all.map((a) => ({ ...a, isLog: false })),
    ...activityState.events.map((e) => ({
      id: 'evt' + e.id,
      farm_id: e.farm_id,
      farm_name: e.farm_name,
      level: e.level,
      message: e.message,
      source: e.type === 'recovery' ? 'recovery' : 'bot',
      created_at: e.ts,
      acknowledged_at: 1,
      isLog: true,
    })),
  ];
  const rows = combined
    .filter(passesLogFilters)
    .filter(
      (a) =>
        !alertsState.term ||
        ((a.message || '') + ' ' + (a.farm_name || '')).toLowerCase().includes(alertsState.term),
    )
    .sort((a, b) => b.created_at - a.created_at);
  const el = document.getElementById('alertsBodyRows');
  el.innerHTML = rows.length
    ? rows
        .map((a) => {
          const ack = a.isLog || !isUnread(a);
          const status = a.isLog
            ? '<span class="dash">—</span>'
            : ack
              ? '<span class="dash">Read</span>'
              : '<span class="unread-dot"></span> Unread';
          // An unread alert gets a coloured left edge by level (data-unread, styled in CSS).
          const unread = ack ? '' : ` data-unread="${a.level === 'error' ? 'error' : 'warning'}"`;
          const source = a.source === 'bot' ? 'Vending' : a.source === 'recovery' ? 'Recovery' : 'Dashboard';
          return (
            `<div class="data-row${ack ? ' acked' : ''}"${unread}>` +
            fd.cell(`${absTime(a.created_at)}<br><span class="muted">${relTime(a.created_at)}</span>`) +
            fd.cell(`<span class="level-pill level-${fd.esc(a.level)}">${fd.esc(a.level)}</span>`) +
            fd.cell(fd.esc(a.farm_name || 'Server'), 'alert-farm') +
            `<div class="cell cell-msg" title="${fd.esc(a.message)}">${fd.esc(a.message)}</div>` +
            fd.cell(`<span class="alert-src">${source}</span>`) +
            fd.cell(status) +
            '</div>'
          );
        })
        .join('')
    : '<div class="table-empty">No matching alerts.</div>';
  el.querySelectorAll('.data-row').forEach((r, i) => {
    if (rows[i].isLog || !fd.canMarkRead(rows[i])) return;
    r.addEventListener('click', () => ack([rows[i].id]));
  });
}

// Those the server refused stay unread.
async function ack(ids) {
  if (!ids.length) return;
  (await fd.markRead(ids)).forEach((id) => alertsState.acked.add(id));
  renderInbox();
  renderAlertsLog();
}

const olderAlertsBtn = document.getElementById('olderAlertsBtn');
const readAlerts = (get) =>
  Promise.all([
    get('/api/alerts' + (alertsState.showOlder ? '?show=all' : '')),
    get('/api/events').catch(() => ({ events: [] })),
  ]);
function showAlerts([a, e]) {
  alertsState.all = a.alerts;
  activityState.events = e.events;
  olderAlertsBtn.hidden = !a.older_count;
  olderAlertsBtn.textContent = `Show ${a.older_count} older alert${a.older_count === 1 ? '' : 's'}`;
  renderAlertsStat();
  renderInbox();
  renderAlertsLog();
}
olderAlertsBtn.addEventListener('click', () => {
  alertsState.showOlder = true;
  fd.refresh();
});
document.getElementById('inboxSort').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  alertsState.sortMode = b.dataset.sort;
  document.querySelectorAll('#inboxSort .chip').forEach((x) => x.classList.toggle('on', x === b));
  renderInbox();
});
document
  .getElementById('ackAllInbox')
  .addEventListener('click', () => ack(alertsState.all.filter(canRead).map((a) => a.id)));
document.getElementById('levelChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const l = b.dataset.level;
  alertsState.levels.has(l) ? alertsState.levels.delete(l) : alertsState.levels.add(l);
  b.classList.toggle('on');
  renderAlertsLog();
});
document.getElementById('sourceChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const s = b.dataset.source;
  alertsState.sources.has(s) ? alertsState.sources.delete(s) : alertsState.sources.add(s);
  b.classList.toggle('on');
  renderAlertsLog();
});
// Make the chip visuals authoritative from the filter Sets. The static HTML
// classes and the default Sets can drift (e.g. 'success' is in the default set
// but its chip had no 'on' class), which silently inverts that chip — clicking
// it looked like it turned on while actually removing the level from the filter.
function syncAlertChips() {
  document
    .querySelectorAll('#levelChips .chip')
    .forEach((c) => c.classList.toggle('on', alertsState.levels.has(c.dataset.level)));
  document
    .querySelectorAll('#sourceChips .chip')
    .forEach((c) => c.classList.toggle('on', alertsState.sources.has(c.dataset.source)));
}
syncAlertChips();
document.getElementById('ackAllBtn').addEventListener('click', () => {
  const visible = alertsState.all
    .filter(passesLogFilters)
    .filter(
      (a) =>
        !alertsState.term ||
        ((a.message || '') + ' ' + (a.farm_name || '')).toLowerCase().includes(alertsState.term),
    )
    .filter(canRead);
  ack(visible.map((a) => a.id));
});
document.getElementById('alertSearch').addEventListener('input', (e) => {
  alertsState.term = e.target.value.toLowerCase();
  renderAlertsLog();
});
fd.livePage('alerts', readAlerts, showAlerts);

/* ============================ RESOURCES ============================ */
const RANGE_DAYS = { '24h': 1, '48h': 2, '7d': 7, '30d': 30, '90d': 90 };
const resState = {
  data: null,
  periods: new Set(['7d']),
  tribe: false, // the Tribe column, off until its chip is clicked
  range: '7d',
  legend: new Set(fd.RESOURCES),
};

function renderResSummary() {
  const d = resState.data;
  const cards = [...fd.RESOURCES, 'total']
    .map((r) => {
      const gross = r === 'total' ? fd.RESOURCES.reduce((s, x) => s + (d.totals[x] || 0), 0) : d.totals[r];
      const after =
        r === 'total'
          ? fd.RESOURCES.reduce((s, x) => s + (d.after_tax_totals[x] || 0), 0)
          : d.after_tax_totals[r];
      return `<div class="res-card"><p class="lbl">${r === 'total' ? 'Total' : RES_LABEL[r]}</p><p class="gross">${fd.fmtShort(gross)}</p><p class="after">After tax: ${fd.fmtShort(after)}</p><p class="excl">excl. ${d.after_tax_totals.excluded_farm_count} farms — no CH level set</p></div>`;
    })
    .join('');
  document.getElementById('resSummaryGrid').innerHTML = cards;
}

function renderResChart() {
  const d = resState.data;
  const now = Date.now();
  const days = RANGE_DAYS[resState.range];
  const cutoff = days ? now - days * fd.DAY_MS : 0; // no days: "All"
  const series = d.series.map((s) => ({
    resource: s.resource,
    points: s.points.filter(([ts]) => ts >= cutoff),
  }));
  const hasData = series.some((s) => s.points.length > 0);
  document.getElementById('chartEmpty').hidden = hasData;
  const svg = document.getElementById('chartSvg');
  const legend = document.getElementById('chartLegend');
  legend.innerHTML = fd.RESOURCES.map(
    (r) =>
      `<div class="legend-item${resState.legend.has(r) ? '' : ' off'}" data-k="${r}" role="button" tabindex="0"><span class="sw res-swatch res-${r}"></span>${RES_LABEL[r]}</div>`,
  ).join('');
  legend.querySelectorAll('.legend-item').forEach((el) =>
    el.addEventListener('click', () => {
      const k = el.dataset.k;
      resState.legend.has(k) ? resState.legend.delete(k) : resState.legend.add(k);
      renderResChart();
    }),
  );
  if (!hasData) {
    svg.innerHTML = '';
    return;
  }
  const active = series.filter((s) => resState.legend.has(s.resource) && s.points.length > 0);
  if (!active.length) {
    svg.innerHTML = '';
    return;
  }
  // Size the viewBox to the SVG's actual rendered pixel size. This keeps text and
  // strokes 1:1 even though the element used preserveAspectRatio="none" before —
  // a mismatched viewBox aspect was what stretched the axis text and thick lines.
  const rect = svg.getBoundingClientRect();
  const W = Math.max(Math.round(rect.width) || 640, 200);
  const H = Math.max(Math.round(rect.height) || 240, 120);
  const padL = 52,
    padR = 16,
    padT = 14,
    padB = 30;
  const plotW = W - padL - padR,
    plotH = H - padT - padB;
  const allVals = active.flatMap((s) => s.points.map(([, v]) => v));
  const max = Math.max(...allVals, 1);
  const min = Math.min(0, ...allVals);
  const t0 = Math.min(...active.flatMap((s) => s.points.map(([ts]) => ts)));
  const span = Math.max(now - t0, 1);
  const x = (ts) => padL + ((ts - t0) / span) * plotW;
  const y = (v) => padT + plotH - ((v - min) / (max - min || 1)) * plotH;
  let out = '';
  // Y-axis gridlines + value labels.
  const ticks = 4;
  for (let t = 0; t <= ticks; t++) {
    const v = min + ((max - min) * t) / ticks,
      gy = y(v);
    out += `<line x1="${padL}" y1="${gy.toFixed(1)}" x2="${W - padR}" y2="${gy.toFixed(1)}" class="chart-gridline"/>`;
    out += `<text x="${padL - 8}" y="${(gy + 3.5).toFixed(1)}" text-anchor="end" class="chart-axis-label">${fd.fmtShort(v)}</text>`;
  }
  // X-axis date/time labels. When ticks are under a day apart, include the hour
  // so labels don't collapse into duplicates (e.g. two "Sep 11"s).
  const xTickCount = 6;
  const spacing = span / (xTickCount - 1);
  const labelOpts =
    spacing <= fd.DAY_MS
      ? { month: 'short', day: 'numeric', hour: 'numeric' }
      : { month: 'short', day: 'numeric' };
  for (let i = 0; i < xTickCount; i++) {
    const ts = t0 + (span * i) / (xTickCount - 1);
    const label = new Date(ts).toLocaleString(undefined, labelOpts);
    out += `<text x="${x(ts).toFixed(1)}" y="${H - 10}" text-anchor="middle" class="chart-axis-label">${label}</text>`;
  }
  // Stepped lines (snapshots are point-in-time) + end dot.
  const paths = active
    .map((s) => {
      const pts = s.points;
      let d = `M${x(pts[0][0]).toFixed(1)},${y(pts[0][1]).toFixed(1)}`;
      for (let i = 1; i < pts.length; i++) {
        d += `L${x(pts[i][0]).toFixed(1)},${y(pts[i - 1][1]).toFixed(1)}L${x(pts[i][0]).toFixed(1)},${y(pts[i][1]).toFixed(1)}`;
      }
      const last = pts[pts.length - 1];
      // Colours come from the stylesheet (.res-<resource>: --res-food …).
      return `<path d="${d}" fill="none" stroke-width="2" class="res-line res-${s.resource}"/><circle cx="${x(last[0]).toFixed(1)}" cy="${y(last[1]).toFixed(1)}" r="3.5" class="res-dot res-${s.resource}"/>`;
    })
    .join('');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = out + paths;
}

function renderResTable() {
  const d = resState.data;
  const periods = [...Object.keys(RANGE_DAYS), 'all'].filter((p) => resState.periods.has(p));
  const cols = [];
  if (resState.tribe) cols.push({ key: 'tribe', sub: 'Tribe', width: 124, divider: true });
  fd.RESOURCES.forEach((r) => {
    cols.push({ key: r + 'Total', group: r, sub: RES_LABEL[r], total: true, width: 82, divider: true });
    periods.forEach((p) =>
      cols.push({ key: r + 'Rate_' + p, group: r, sub: '/DAY ' + p.toUpperCase(), width: 78, period: p }),
    );
  });
  cols.push({ key: 'gathering', sub: 'Gathering', width: 200, divider: true });
  const header = document.getElementById('resHeaderRow'),
    body = document.getElementById('resBodyRows');
  const sort = tableSort.res;
  header.innerHTML =
    fd.sortHead(sort, 'farm', 'Farm', ' frozen-head') +
    cols
      .map((c) =>
        fd.sortHead(sort, c.key, c.sub, `${c.divider ? ' divider' : ''}${c.period ? ' rate-head' : ''}`),
      )
      .join('');
  resWidths.show([{ key: 'farm', width: RES_FARM_WIDTH }, ...cols]);
  // Click a header to sort (again to reverse); the Total row stays on top.
  const colByKey = Object.fromEntries(cols.map((c) => [c.key, c]));
  const resValue = (f, key) => {
    if (key === 'farm') return f.name.toLowerCase();
    if (key === 'tribe') return fd.tribeSort(f);
    if (key === 'gathering') return f.gathering_summary ? f.gathering_summary.toLowerCase() : null;
    const c = colByKey[key];
    if (!c) return null;
    return c.total ? f.totals[c.group] : f.daily_rates[c.period][c.group];
  };
  // The text columns (tribe, gathering); undefined for a resource column.
  const textCell = (c, f) => {
    if (c.key === 'tribe') return fd.cell(fd.tribeValue(f), 'divider');
    if (c.key === 'gathering') return fd.cell(fd.esc(f.gathering_summary || '—'), 'divider');
  };
  // One cell for a column, from a resource total and a per-day rate getter.
  const resCell = (c, total, rate) => {
    if (c.total) return fd.cell(fd.resourceValue(total(c.group)), 'divider');
    return fd.cell(fd.signedValue(rate(c.period, c.group)), 'rate');
  };
  // Summary row: fleet total per resource, and the fleet-wide total per-day rate
  // for each period column — the sum of every farm's /day rate, i.e. how much the
  // whole fleet gains (+) or loses (−) per day on average over that period.
  const fleetRate = (period, group) => {
    const vals = d.farms.map((f) => f.daily_rates[period][group]).filter((v) => v != null);
    return vals.length ? Math.round(vals.reduce((s, v) => s + v, 0)) : null;
  };
  const totalCells = cols
    .map((c) =>
      c.key === 'gathering' || c.key === 'tribe'
        ? fd.cell(fd.DASH, 'divider')
        : resCell(c, (g) => d.totals[g], fleetRate),
    )
    .join('');
  const totalsRow = `<div class="data-row summary-row">${fd.cell(fd.farmLabel('Total'), 'frozen')}${totalCells}</div>`;
  body.innerHTML =
    totalsRow +
    d.farms
      .map((f, i) => {
        const cells = cols
          .map(
            (c) =>
              textCell(c, f) ??
              resCell(
                c,
                (g) => f.totals[g],
                (p, g) => f.daily_rates[p][g],
              ),
          )
          .join('');
        return `<div class="data-row" data-i="${i}">${fd.cell(fd.farmLabel(f.name, { owner: f.owner_name }), 'frozen')}${cells}</div>`;
      })
      .join('');
  fd.sortable({ headerEl: header, bodyEl: body, state: sort, items: d.farms, valueOf: resValue });
}

const TAX_COLS = [
  { key: 'farm', label: 'Farm', width: RES_FARM_WIDTH },
  { key: 'ch', label: 'CH level', width: 100 },
  { key: 'rate', label: 'Tax rate', width: 100 },
  { key: 'food', label: 'Food after tax', width: 130 },
  { key: 'wood', label: 'Wood after tax', width: 130 },
  { key: 'stone', label: 'Stone after tax', width: 130 },
  { key: 'gold', label: 'Gold after tax', width: 130 },
  { key: 'total', label: 'Total after tax', width: 140 },
];
function renderTaxTable() {
  const d = resState.data;
  const header = document.getElementById('taxHeaderRow'),
    body = document.getElementById('taxBodyRows');
  const sort = tableSort.tax;
  header.innerHTML = TAX_COLS.map((c, i) =>
    fd.sortHead(sort, c.key, c.label, i === 0 ? ' frozen-head' : ''),
  ).join('');
  taxWidths.show(TAX_COLS);
  const afterTaxTotal = (f) =>
    fd.RESOURCES.every((r) => f.after_tax[r] == null)
      ? null
      : fd.RESOURCES.reduce((s, r) => s + (f.after_tax[r] || 0), 0);
  const taxValue = (f, key) => {
    if (key === 'farm') return f.name.toLowerCase();
    if (key === 'ch') return f.ch_level ?? null;
    if (key === 'rate') return f.tax_rate ?? null;
    if (key === 'total') return afterTaxTotal(f);
    return f.after_tax[key] ?? null;
  };
  body.innerHTML = d.after_tax_farms
    .map((f, i) => {
      // Dragon Crystal rates have decimals (9.85%), so up to two are shown.
      const rate = f.tax_rate == null ? fd.DASH : +(f.tax_rate * 100).toFixed(2) + '%';
      // Only while the bot has read none: its reading comes first, so a typed level would change nothing.
      const chLevel = !f.ch_editable
        ? `<span title="Read by the bot">${fd.esc(f.ch_level)}</span>`
        : `<span class="ch-edit-wrap" data-farm="${fd.esc(f.farm_id)}" role="button" tabindex="0" aria-label="Edit CH level"><span class="ch-edit">${fd.esc(f.ch_level ?? '—')}</span><span class="ch-edit-icon">✎</span></span>`;
      return (
        `<div class="data-row" data-i="${i}">` +
        fd.cell(fd.farmLabel(f.name), 'frozen') +
        fd.cell(chLevel) +
        fd.cell(rate) +
        fd.RESOURCES.map((r) => fd.cell(fd.resourceValue(f.after_tax[r]))).join('') +
        fd.cell(fd.resourceValue(afterTaxTotal(f))) +
        '</div>'
      );
    })
    .join('');
  fd.sortable({ headerEl: header, bodyEl: body, state: sort, items: d.after_tax_farms, valueOf: taxValue });
  body.querySelectorAll('.ch-edit-wrap').forEach((span) =>
    span.addEventListener('click', () => {
      const farmId = span.dataset.farm;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'ch-input';
      input.value = d.after_tax_farms[span.closest('[data-i]').dataset.i].ch_level ?? '';
      span.replaceWith(input);
      input.focus();
      input.select();
      let committed = false;
      const commit = async () => {
        // Enter, then the blur as the input goes away: save once.
        if (committed) return;
        committed = true;
        // The allowed range is a game rule kept on the server (server/settings.js): a level
        // outside it comes back as an error message.
        const val = parseInt(input.value, 10);
        if (input.value.trim() === '' || Number.isNaN(val)) {
          loadResources();
          return;
        }
        await fd
          .api('/api/farms/' + farmId + '/ch-level', {
            method: 'PATCH',
            body: JSON.stringify({ ch_level: val }),
          })
          .catch(fd.failed('save the CH level'));
        loadResources();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          committed = true; // cancel: the blur that follows must not save
          loadResources();
        }
      });
      input.addEventListener('blur', commit);
    }),
  );
}

function readResources(get) {
  const fq = fd.filterQuery();
  const rangeQ = 'range=' + encodeURIComponent(resState.range);
  return get('/api/resources' + (fq ? fq + '&' + rangeQ : '?' + rangeQ));
}
function showResources(d) {
  resState.data = d;
  renderResSummary();
  renderResChart();
  renderResTable();
  renderTaxTable();
}
const loadResources = fd.livePage('resources', readResources, showResources);
document.getElementById('periodChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const p = b.dataset.period;
  resState.periods.has(p) ? resState.periods.delete(p) : resState.periods.add(p);
  b.classList.toggle('on');
  renderResTable();
});
fd.editTribe(document.getElementById('resBodyRows'), () => resState.data.farms);
document.getElementById('resTribeChip').addEventListener('click', (e) => {
  resState.tribe = !resState.tribe;
  e.currentTarget.classList.toggle('on', resState.tribe);
  renderResTable();
});
document.getElementById('rangeChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  resState.range = b.dataset.range;
  document.querySelectorAll('#rangeChips .chip').forEach((x) => x.classList.toggle('on', x === b));
  loadResources();
});
let resResizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resResizeTimer);
  resResizeTimer = setTimeout(() => {
    if (!document.getElementById('page-resources').hidden) renderResChart();
  }, 150);
});

/* ============================ PERFORMANCE ============================ */
const perfState = { data: null, range: '7d' };
// How far a timing is above its reference (the fleet median): 0 = normal, up to 4 = far
// above. The stylesheet colours cells by their data-tier attribute.
function slowTier(ratio) {
  return ratio <= 1.2 ? 0 : ratio <= 1.5 ? 1 : ratio <= 2 ? 2 : ratio <= 3 ? 3 : 4;
}
// A timing cell, shaded by how far `v` is above `ref`. One or two runs say too little to colour.
const TIER_MIN_RUNS = 3;
function tierCell(v, ref, runs, cls = '') {
  const tier = v != null && ref && runs >= TIER_MIN_RUNS ? slowTier(v / ref) : 0;
  return `<div class="cell${cls ? ' ' + cls : ''}"${tier ? ` data-tier="${tier}"` : ''}>${fd.durationValue(v)}</div>`;
}
// Shorter header labels for the narrow Farm-timings columns; the Actions-timings table keeps full names.
const PERF_SHORT = { divination: 'Div' };

function renderPerfMatrix() {
  const d = perfState.data;
  const keys = d.action_keys;
  const header = document.getElementById('perfMatrixHeaderRow'),
    body = document.getElementById('perfMatrixBodyRows');
  const sort = tableSort.matrix;
  header.innerHTML =
    fd.sortHead(sort, 'farm', 'Farm', ' frozen-head') +
    keys
      .map((k) =>
        fd.sortHead(sort, k.action_key, fd.esc(PERF_SHORT[k.action_key] || k.name), ' center', k.name),
      )
      .join('');
  matrixWidths.show([
    { key: 'farm', width: PERF_FARM_WIDTH },
    ...keys.map((k) => ({ key: k.action_key, width: PERF_CELL_WIDTH })),
  ]);
  const medianOf = (f, key) =>
    f.cells[key] && f.cells[key].median_seconds != null ? f.cells[key].median_seconds : null;
  const medianRow =
    '<div class="data-row summary-row perf-median-row">' +
    fd.cell(fd.farmLabel('Median'), 'frozen') +
    keys.map((k) => fd.cell(fd.durationValue(d.fleet_medians[k.action_key]), 'center')).join('') +
    '</div>';
  body.innerHTML =
    medianRow +
    d.matrix
      .map(
        (f, i) =>
          `<div class="data-row" data-i="${i}">` +
          fd.cell(fd.farmLabel(f.name, { chars: f.character_count, owner: f.owner_name }), 'frozen') +
          keys
            .map((k) =>
              tierCell(
                medianOf(f, k.action_key),
                d.fleet_medians[k.action_key],
                f.cells[k.action_key]?.count,
                'center',
              ),
            )
            .join('') +
          '</div>',
      )
      .join('');
  fd.sortable({
    headerEl: header,
    bodyEl: body,
    state: sort,
    items: d.matrix,
    valueOf: (f, key) => (key === 'farm' ? f.name.toLowerCase() : medianOf(f, key)),
  });
}

function perfMedian(values) {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b),
    m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// One row per action. After the fleet columns, one column per group (player): the median of
// that group's farms for the action. Farms with no player are "No group".
function renderPerfActions() {
  const d = perfState.data;
  const header = document.getElementById('perfActionsHeaderRow'),
    body = document.getElementById('perfActionsBodyRows');
  const NO_GROUP = 'No group';
  const groups = [...new Set(d.matrix.map((f) => f.owner_name || NO_GROUP))].sort(
    (a, b) => (a === NO_GROUP) - (b === NO_GROUP) || a.localeCompare(b),
  );
  fd.setColumns(header, [180, 90, 110, 110, ...groups.map(() => 112)]);
  const sort = tableSort.actions;
  header.innerHTML =
    fd.sortHead(sort, 'name', 'Action', ' frozen-head') +
    fd.sortHead(sort, 'farms', 'Farms') +
    fd.sortHead(sort, 'median', 'Median') +
    fd.sortHead(sort, 'runs', 'Total runs') +
    groups
      .map((g, i) => fd.sortHead(sort, 'g' + i, fd.esc(g), ' divider-first', `${g}: median of its farms`))
      .join('');
  const rows = d.action_keys.map((k) => {
    let farms = 0,
      runs = 0;
    const perGroup = groups.map(() => []);
    const groupRuns = groups.map(() => 0);
    d.matrix.forEach((f) => {
      const c = f.cells[k.action_key];
      if (!c || !(c.count > 0)) return;
      farms++;
      runs += c.count;
      const g = groups.indexOf(f.owner_name || NO_GROUP);
      groupRuns[g] += c.count;
      if (c.median_seconds != null) perGroup[g].push(c.median_seconds);
    });
    return {
      name: k.name,
      farms,
      runs,
      median: d.fleet_medians[k.action_key],
      groupMedians: perGroup.map(perfMedian),
      groupRuns,
    };
  });
  const actionValue = (r, key) =>
    key === 'name'
      ? r.name.toLowerCase()
      : key[0] === 'g' && key !== 'g'
        ? r.groupMedians[Number(key.slice(1))]
        : r[key];
  body.innerHTML = rows
    .map(
      (r, i) =>
        `<div class="data-row" data-i="${i}">` +
        fd.cell(fd.farmLabel(r.name), 'frozen') +
        fd.cell(r.farms) +
        fd.cell(fd.durationValue(r.median)) +
        fd.cell(r.runs) +
        r.groupMedians.map((v, g) => tierCell(v, r.median, r.groupRuns[g])).join('') +
        '</div>',
    )
    .join('');
  fd.sortable({ headerEl: header, bodyEl: body, state: sort, items: rows, valueOf: actionValue });
}

function renderPerfRecoveries() {
  const d = perfState.data;
  const rec = d.recoveries || { total: 0, by_reason: [], by_farm: [] };
  document.getElementById('perfRecSummary').textContent = rec.total
    ? `${rec.total} total` +
      (rec.by_reason.length
        ? ' · ' +
          rec.by_reason
            .slice(0, 4)
            .map((r) => `${r.count}× ${r.reason}`)
            .join(', ')
        : '')
    : 'none in this range';
  const header = document.getElementById('perfRecHeaderRow'),
    body = document.getElementById('perfRecBodyRows');
  fd.setColumns(header, [200, 110, '1fr', 150]);
  header.innerHTML = ['Farm', 'Recoveries', 'Reasons', 'Last']
    .map((h, i) => `<div class="header-cell${i === 0 ? ' frozen-head' : ''}">${h}</div>`)
    .join('');
  const farms = rec.by_farm || [];
  body.innerHTML = farms.length
    ? farms
        .map((f) => {
          const reasons = f.reasons.map((r) => `${r.reason} ×${r.count}`).join(', ');
          return (
            '<div class="data-row">' +
            fd.cell(fd.farmLabel(f.name, { chars: f.character_count, owner: f.owner_name }), 'frozen') +
            fd.cell(f.count) +
            `<div class="cell" title="${fd.esc(reasons)}">${fd.esc(reasons)}</div>` +
            fd.cell(fd.fmtMinAgo(f.last_at)) +
            '</div>'
          );
        })
        .join('')
    : '<div class="table-empty">No recoveries in this range.</div>';
}

const readPerformance = (get) =>
  get('/api/timing?range=' + perfState.range + (fd.filterQuery() ? '&' + fd.filterQuery().slice(1) : ''));
function showPerformance(d) {
  perfState.data = d;
  renderPerfMatrix();
  renderPerfActions();
  renderPerfRecoveries();
}
const loadPerformance = fd.livePage('performance', readPerformance, showPerformance);
document.getElementById('perfMatrixRangeChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  perfState.range = b.dataset.range;
  document.querySelectorAll('#perfMatrixRangeChips .chip').forEach((x) => x.classList.toggle('on', x === b));
  loadPerformance();
});

/* ============================ ACTION CONFIG ============================ */
const acState = {
  data: null,
  selected: null, // the farm shown in the card below the grid
  term: '',
  missing: false, // only farms without one of the common actions
  action: '', // only farms with this action…
  want: 'on', // …switched on or off
  showOff: false, // list switched-off farms too
  showUnused: false, // show the columns of actions no listed farm has on
  sort: 'name',
  kind: '', // only problems of this kind
  open: new Set(), // the problem groups showing their farms
};
const acEl = (id) => document.getElementById(id);
const acOn = (f, key) => !!(f.cells[key] && f.cells[key].enabled);

// The farms this page is about: the top bar's choice, without switched-off farms unless asked for.
const acFarms = () => acState.data.accounts.filter((f) => f.active || acState.showOff);
// Common actions: on for at least 90% of the switched-on farms the top bar left. Worked out from
// the farms themselves, so it follows whatever the bot's profiles run.
function acCommon() {
  const farms = acState.data.accounts.filter((f) => f.active);
  if (!farms.length) return [];
  return acState.data.actions.filter(
    (a) => farms.filter((f) => acOn(f, a.action_key)).length * 10 >= farms.length * 9,
  );
}
// The columns: actions at least one farm has on, and the picked one. The rest are folded away.
function acColumns() {
  if (acState.showUnused) return acState.data.actions;
  const farms = acFarms();
  return acState.data.actions.filter(
    (a) => a.action_key === acState.action || farms.some((f) => acOn(f, a.action_key)),
  );
}
function acVisible() {
  let rows = acFarms();
  if (acState.term) rows = rows.filter((f) => f.name.toLowerCase().includes(acState.term));
  if (acState.missing) {
    const common = acCommon();
    rows = rows.filter((f) => common.some((a) => !acOn(f, a.action_key)));
  }
  if (acState.action) rows = rows.filter((f) => acOn(f, acState.action) === (acState.want === 'on'));
  return rows.sort((a, b) =>
    acState.sort === 'enabled'
      ? enabledCount(b) - enabledCount(a) || a.name.localeCompare(b.name)
      : a.name.localeCompare(b.name),
  );
}
function enabledCount(f) {
  return acState.data.actions.filter((a) => acOn(f, a.action_key)).length;
}
const acOffBadge = (f) =>
  f.active ? '' : ' <span class="ac-off" title="Switched off in Vending Machine">off</span>';

// --- Problems: actions that are on but don't work (the server sends them to the operator only) ---
const AC_KINDS = { failing: 'Failing', needs_you: 'Needs you' };
const acAgo = (ms) => {
  const days = Math.floor((Date.now() - ms) / fd.DAY_MS);
  return days < 2 ? fd.fmtMinAgo(ms) : days + ' days ago';
};
const acPlural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The problems of the farms the top bar and the search leave, of every kind.
function acProblems() {
  const farms = new Map(acState.data.accounts.map((f) => [f.id, f]));
  return acState.data.problems
    .map((p) => ({ ...p, farm: farms.get(p.farm_id).name }))
    .filter((p) => p.farm.toLowerCase().includes(acState.term));
}
// Many farms share a reason, so they are listed once per action and reason, most farms first.
// Reasons that differ only in their numbers ("at 2/5", "at 3/5") are one, shown as last written.
function acProblemGroups(problems) {
  const groups = new Map();
  for (const p of problems) {
    const key = [p.kind, p.action_key, (p.reason || '').replace(/\d+/g, '#')].join('|');
    if (!groups.has(key)) groups.set(key, { key, newest: p, items: [] });
    const g = groups.get(key);
    g.items.push(p);
    if (p.last_at > g.newest.last_at) g.newest = p;
  }
  const byName = (a, b) =>
    a.farm.localeCompare(b.farm) || (a.character || '').localeCompare(b.character || '');
  for (const g of groups.values()) g.items.sort(byName);
  return [...groups.values()].sort(
    (a, b) => b.items.length - a.items.length || b.newest.last_at - a.newest.last_at,
  );
}

function acProblemGroup(g, i) {
  const { kind, action_key: key, reason, advice } = g.newest;
  const name = acState.data.actions.find((a) => a.action_key === key).name;
  const open = acState.open.has(g.key);
  const farms = new Set(g.items.map((p) => p.farm_id)).size;
  const item = (p) => {
    const facts = [
      p.kind === 'failing' && `failed ${p.failures} times`,
      p.last_success_at ? `last worked ${acAgo(p.last_success_at)}` : 'no success on record',
    ];
    return (
      `<li><button type="button" class="ac-prob-farm" data-farm="${fd.esc(p.farm_id)}">` +
      `<b>${fd.esc(p.farm)}</b>${p.character ? `<span>${fd.esc(p.character)}</span>` : ''}` +
      `<small>${facts.filter(Boolean).join(' · ')}</small></button></li>`
    );
  };
  return (
    `<div class="ac-prob"><button type="button" class="ac-prob-head" data-group="${i}" aria-expanded="${open}">` +
    `<span class="ac-prob-kind ${kind}">${AC_KINDS[kind]}</span>` +
    `<span class="ac-prob-text"><b>${fd.esc(name)}</b> ${fd.esc(reason || 'No reason given')}</span>` +
    `<span class="ac-prob-n">${acPlural(farms, 'farm')}</span></button>` +
    (advice ? `<p class="ac-prob-advice">${fd.esc(advice)}</p>` : '') +
    (open ? `<ul class="ac-prob-farms">${g.items.map(item).join('')}</ul>` : '') +
    '</div>'
  );
}

function renderAcProblems() {
  const has = !!acState.data.problems;
  acEl('acProblems').hidden = !has;
  acEl('acProblemLegend').hidden = !has;
  if (!has) return;
  const all = acProblems();
  const shown = all.filter((p) => !acState.kind || p.kind === acState.kind);
  document.querySelectorAll('#acKinds .chip').forEach((b) => {
    const { kind } = b.dataset;
    const on = kind === acState.kind;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
    b.textContent = `${AC_KINDS[kind] || 'All'} ${kind ? all.filter((p) => p.kind === kind).length : all.length}`;
  });
  acEl('acProblemSummary').textContent = shown.length
    ? `${acPlural(shown.length, 'problem')} on ${acPlural(new Set(shown.map((p) => p.farm_id)).size, 'farm')}`
    : '';
  acState.groups = acProblemGroups(shown);
  const nothing = () => {
    if (!acState.data.problems_recorded)
      return 'No results recorded yet. They come in as the farms take their turns.';
    if (!acState.data.problems.length) return 'No problems found.';
    return 'No problems match the search and filter.';
  };
  acEl('acProblemList').innerHTML =
    acState.groups.map(acProblemGroup).join('') || `<div class="muted">${nothing()}</div>`;
}
acEl('acKinds').addEventListener('click', (e) => {
  const b = e.target.closest('[data-kind]');
  if (b) setAcState({ kind: b.dataset.kind });
});
acEl('acProblemList').addEventListener('click', (e) => {
  const farm = e.target.closest('[data-farm]');
  if (farm) return showProblemFarm(farm.dataset.farm);
  const head = e.target.closest('[data-group]');
  if (!head) return;
  const { key } = acState.groups[Number(head.dataset.group)];
  if (!acState.open.delete(key)) acState.open.add(key);
  renderAcProblems();
  acEl('acProblemList').querySelector(`[data-group="${head.dataset.group}"]`).focus(); // drawn anew
});
// Selects a problem's farm below; the grid's own filters give way when they hide it.
function showProblemFarm(id) {
  if (!acVisible().some((f) => f.id === id)) Object.assign(acState, { missing: false, action: '' });
  acState.selected = id;
  renderAcFarms();
  acEl('acFarmCard').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// Draws everything after any change: the problems, the controls, the grid and the farm below it.
function renderActionConfig() {
  renderAcProblems();
  renderAcFarms();
}
function renderAcFarms() {
  const visible = acVisible();
  if (!visible.some((f) => f.id === acState.selected))
    acState.selected = visible.length ? visible[0].id : null;
  renderAcControls(visible);
  renderAcMatrix(visible);
  renderAcDrill(visible);
}

function renderAcControls(visible) {
  const { accounts, actions } = acState.data;
  const press = (el, on) => {
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', on);
  };
  acEl('acSummary').textContent =
    `${visible.length} of ${acFarms().length} farms · ${acColumns().length} of ${actions.length} actions`;
  press(acEl('acAll'), !acState.missing && !acState.action);
  press(acEl('acMissing'), acState.missing);
  document.querySelectorAll('#acSorts .chip').forEach((b) => press(b, b.dataset.s === acState.sort));

  acEl('acAction').innerHTML =
    '<option value="">Any action</option>' +
    actions.map((a) => `<option value="${fd.esc(a.action_key)}">${fd.esc(a.name)}</option>`).join('');
  acEl('acAction').value = acState.action;
  acEl('acWant').hidden = !acState.action;
  document.querySelectorAll('#acWant [data-want]').forEach((b) => press(b, b.dataset.want === acState.want));

  const common = acCommon();
  acEl('acCommon').hidden = !acState.missing;
  acEl('acCommon').textContent = common.length
    ? `Common actions (on for at least 90% of switched-on farms): ${common.map((a) => a.name).join(', ')}.`
    : 'No action is on for at least 90% of switched-on farms, so none counts as common.';

  const off = accounts.filter((f) => !f.active).length;
  acEl('acShowOffWrap').hidden = !off;
  acEl('acShowOff').checked = acState.showOff;
  acEl('acOffCount').textContent = off;

  const farms = acFarms();
  const unused = actions.filter((a) => !farms.some((f) => acOn(f, a.action_key))).length;
  acEl('acUnused').hidden = !unused || !farms.length;
  acEl('acUnused').textContent =
    `${acState.showUnused ? 'Hide' : 'Show'} ${unused} unused action${unused === 1 ? '' : 's'}`;
  acEl('acUnused').setAttribute('aria-expanded', acState.showUnused);
}

const AC_HINT = 'Click a column title for its full name, or a farm to see it below.';
function renderAcMatrix(farms) {
  const matrix = acEl('acMatrix');
  const columns = acColumns();
  // The bot's group and profile: the server sends them to the operator only.
  const botInfo = acState.data.accounts.some((f) => 'bot_group' in f);
  fd.setColumns(matrix, ['var(--ac-farm-w)', ...(botInfo ? [130, 190] : []), ...columns.map(() => 68)]);
  acEl('acColInfo').textContent = AC_HINT;
  const text = (value) =>
    `<div class="ac-cell text" title="${fd.esc(value)}"><span class="ac-clip">${value ? fd.esc(value) : fd.DASH}</span></div>`;
  const head =
    '<div class="ac-row head"><div class="ac-head frozen">Farm</div>' +
    (botInfo ? '<div class="ac-head text">Group</div><div class="ac-head text">Profile</div>' : '') +
    columns
      .map(
        (a) =>
          `<button type="button" class="ac-head act" data-key="${fd.esc(a.action_key)}" title="${fd.esc(a.name)}" aria-label="${fd.esc(a.name)}"><span>${fd.esc(a.short_name)}</span></button>`,
      )
      .join('') +
    '</div>';
  const marks = new Map(); // "<farm id> <action key>" -> its problems
  for (const p of acState.data.problems || []) {
    const key = `${p.farm_id} ${p.action_key}`;
    marks.set(key, [...(marks.get(key) || []), p]);
  }
  const row = (f) => {
    const cells = columns
      .map((a) => {
        const on = acOn(f, a.action_key);
        const found = marks.get(`${f.id} ${a.action_key}`) || [];
        // Failing is the louder mark when a farm's characters differ.
        const mark = found.find((p) => p.kind === 'failing') || found[0];
        const title = [
          a.name + (on ? ' — enabled' : ' — disabled'),
          ...found.map(
            (p) => `${AC_KINDS[p.kind]}: ${p.character ? p.character + ' · ' : ''}${p.reason || ''}`,
          ),
        ].join('\n');
        return `<div class="ac-cell" title="${fd.esc(title)}"><i class="ac-dot ${on ? 'on' : 'off'}${mark ? ' ' + mark.kind : ''}"></i></div>`;
      })
      .join('');
    const cls = (f.id === acState.selected ? ' sel' : '') + (f.active ? '' : ' is-off');
    return (
      `<div class="ac-row${cls}" data-id="${fd.esc(f.id)}" role="button" tabindex="0">` +
      `<div class="ac-cell frozen"><div class="ac-name" title="${fd.esc(f.name)}">${fd.esc(f.name)}</div>${acOffBadge(f)}</div>` +
      (botInfo ? text(f.bot_group) + text(f.routine_profile) : '') +
      `${cells}</div>`
    );
  };
  matrix.innerHTML = farms.length
    ? head + farms.map(row).join('')
    : '<div class="table-empty">No farms match.</div>';
}

// Shows another farm in the card below: moves the highlight, without rebuilding the grid.
function selectAcFarm(id) {
  acState.selected = id;
  acEl('acMatrix')
    .querySelectorAll('.ac-row[data-id]')
    .forEach((r) => r.classList.toggle('sel', r.dataset.id === id));
  renderAcDrill(acVisible());
}
// One listener for the whole grid: a column title gives its full name, a farm is selected.
acEl('acMatrix').addEventListener('click', (e) => {
  const title = e.target.closest('.ac-head[data-key]');
  if (title) {
    const { action_key: key, name } = acState.data.actions.find((a) => a.action_key === title.dataset.key);
    const farms = acFarms();
    const on = farms.filter((f) => acOn(f, key)).length;
    acEl('acColInfo').textContent = `${name}: on for ${on} of ${farms.length} farms`;
    return;
  }
  const row = e.target.closest('.ac-row[data-id]');
  if (row) selectAcFarm(row.dataset.id);
});

function fmtSched(s) {
  if (!s || !s.enabled) return '—';
  const days = s.days || [],
    f = s.frequency || {};
  if (f.kind === 'every_hours') return 'every ' + f.hours + 'h';
  if (days.length === 7) return 'daily';
  // One day table for both cases (0 = Sun … 6 = Sat), so one day reads the same as in a list.
  const N = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const L = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
  if (days.length === 1) return L[days[0]];
  return days.map((d) => N[d]).join(' ');
}

function renderAcDrill(visible) {
  const { actions } = acState.data;
  const f = visible.find((x) => x.id === acState.selected);
  acEl('acPrev').disabled = acEl('acNext').disabled = visible.length < 2;
  if (!f) {
    acEl('acTitle').textContent = 'No farm to show';
    acEl('acSub').textContent = '';
    acEl('acDrill').innerHTML = '<div class="muted">No farm matches the search and filters above.</div>';
    return;
  }
  const enabled = actions.filter((a) => acOn(f, a.action_key));
  const disabled = actions.filter((a) => !acOn(f, a.action_key));
  acEl('acTitle').innerHTML = fd.esc(f.name) + acOffBadge(f);
  acEl('acSub').textContent = [
    `${enabled.length} enabled · ${disabled.length} disabled`,
    f.bot_group && `Group: ${f.bot_group}`,
    f.routine_profile && `Profile: ${f.routine_profile}`,
  ]
    .filter(Boolean)
    .join(' · ');
  // The bot sends no days or options today; both show again as soon as it does.
  const card = (a) => {
    const c = f.cells[a.action_key];
    const cfg = c.config || {};
    const vals = Object.entries(cfg).filter(([, v]) => typeof v !== 'boolean' && v !== '' && v != null);
    const flags = Object.entries(cfg)
      .filter(([, v]) => v === true)
      .map(([k]) => k);
    let body = c.schedule ? `<div class="a-meta">${fd.esc(fmtSched(c.schedule))}</div>` : '';
    body += vals
      .map(
        ([k, v]) =>
          `<div class="ac-kv"><span class="k">${fd.esc(k)}</span><span class="v">${fd.esc(String(v))}</span></div>`,
      )
      .join('');
    if (flags.length)
      body += `<div class="ac-flags">${flags.map((k) => `<span class="ac-flag">${fd.esc(k)}</span>`).join('')}</div>`;
    return `<div class="ac-card"><div class="a-head"><span class="ac-dot on"></span><span class="a-name">${fd.esc(a.name)}</span><span class="ac-pill">enabled</span></div>${body}</div>`;
  };
  acEl('acDrill').innerHTML =
    `<div class="ac-cards">${enabled.map(card).join('') || '<div class="muted">No actions enabled on this farm.</div>'}</div>` +
    (disabled.length
      ? `<details class="ac-grp"><summary>${disabled.length} disabled on this farm</summary><div class="ac-chips">${disabled.map((a) => `<span class="ac-tag">${fd.esc(a.name)}</span>`).join('')}</div></details>`
      : '');
}

async function loadActionConfig() {
  acState.data = await fd.api('/api/actions' + fd.filterQuery());
  // A picked action the bot no longer has can't be shown in the list, so it is dropped.
  if (!acState.data.actions.some((a) => a.action_key === acState.action)) acState.action = '';
  renderActionConfig();
}
// Changes one choice and draws the page again (nothing to draw before the first load).
function setAcState(change) {
  Object.assign(acState, change);
  if (acState.data) renderActionConfig();
}
acEl('acSearch').addEventListener('input', (e) => setAcState({ term: e.target.value.trim().toLowerCase() }));
acEl('acAll').addEventListener('click', () => setAcState({ missing: false, action: '' }));
acEl('acMissing').addEventListener('click', () => setAcState({ missing: !acState.missing }));
acEl('acAction').addEventListener('change', (e) => setAcState({ action: e.target.value }));
acEl('acWant').addEventListener('click', (e) => {
  const b = e.target.closest('[data-want]');
  if (b) setAcState({ want: b.dataset.want });
});
acEl('acClear').addEventListener('click', () => {
  setAcState({ action: '' });
  acEl('acAction').focus(); // the × just clicked is gone
});
acEl('acShowOff').addEventListener('change', (e) => setAcState({ showOff: e.target.checked }));
acEl('acUnused').addEventListener('click', () => setAcState({ showUnused: !acState.showUnused }));
acEl('acSorts').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (b) setAcState({ sort: b.dataset.s });
});
// The arrows walk through the listed farms and start again at the end.
function stepAcFarm(by) {
  if (!acState.data) return;
  const rows = acVisible();
  if (!rows.length) return;
  const i = rows.findIndex((f) => f.id === acState.selected);
  selectAcFarm(rows[(i + by + rows.length) % rows.length].id);
}
acEl('acPrev').addEventListener('click', () => stepAcFarm(-1));
acEl('acNext').addEventListener('click', () => stepAcFarm(1));
fd.pageLoaders.actionconfig = loadActionConfig;

/* ============================ ADMIN / PLAYERS ============================ */
let adminPlayers = [];
let adminFarms = []; // [{farm_id, name, player_id}] — from /api/overview
let adminHidden = []; // [{farm_id, name, instance_id, owner_name}] — from /api/farms/hidden
let adminPatterns = []; // [{id, pattern, created_at}] — from /api/farms/hidden-patterns
let adminPages = { page_choices: [], default_pages: [] }; // from /api/players
const adminExpanded = new Set();
function adminLink(p) {
  return window.location.origin + '/p/' + p.token;
}
function adminFarmsOf(playerId) {
  return adminFarms.filter((f) => f.player_id === playerId);
}
function adminUnassigned() {
  return adminFarms.filter((f) => f.player_id == null);
}
function adminToast(html) {
  const t = document.getElementById('adminToast');
  if (!t) return;
  t.innerHTML = html;
  t.classList.add('on');
  clearTimeout(adminToast._t);
  adminToast._t = setTimeout(() => t.classList.remove('on'), 7000);
}

// The tick boxes for the pages player links show (server/playerPages.js): the default (`p` null) or
// one player's. A player without a list of their own shows the default's ticks.
const DEFAULT_KEY = 'default';
const pagesKey = (p) => 'pages:' + (p ? p.id : DEFAULT_KEY);
const editButton = (p) =>
  `<button class="admin-btn" data-act="toggle" data-p="${pagesKey(p)}" aria-expanded="${adminExpanded.has(pagesKey(p))}" title="Choose which pages ${p ? fd.esc(p.name) + ' sees' : 'players see'}">Edit</button>`;
function pagesPanel(p) {
  if (!adminExpanded.has(pagesKey(p))) return '';
  const custom = !!p && p.pages !== null;
  const ticked = custom ? p.pages : adminPages.default_pages;
  const boxes = adminPages.page_choices
    .map(
      (c) =>
        `<label class="page-tick"><input type="checkbox" data-pages-of="${p ? p.id : DEFAULT_KEY}" data-page-id="${c.id}"${ticked.includes(c.id) ? ' checked' : ''}> ${fd.esc(c.label)}</label>`,
    )
    .join('');
  let note = 'For every player without their own choice. Home is always on. The admin pages never show.';
  if (p)
    note = custom
      ? 'Own choice: changes to the default don’t reach this player.'
      : 'Follows the default. Tick or untick to change only this player.';
  const reset = custom
    ? `<button class="admin-btn" data-act="resetpages" data-p="${p.id}">Back to default</button>`
    : '';
  return `<div class="admin-subrow"><div class="page-ticks" role="group" aria-label="Pages ${p ? fd.esc(p.name) + ' sees' : 'players see'}">${boxes}${reset}</div><div class="admin-empty">${note}</div></div>`;
}
// One save at a time, so quick clicks reach the server in the order they were made.
let pagesSaving = Promise.resolve();
function savePages(playerId, pages) {
  const isDefault = playerId === DEFAULT_KEY;
  if (isDefault) adminPages.default_pages = pages;
  else adminPlayers.find((p) => String(p.id) === playerId).pages = pages;
  renderAdmin();
  pagesSaving = pagesSaving
    .then(() =>
      isDefault
        ? fd.api('/api/players/default-pages', { method: 'PUT', body: JSON.stringify({ pages }) })
        : fd.api(`/api/players/${playerId}/pages`, { method: 'PATCH', body: JSON.stringify({ pages }) }),
    )
    .catch((err) => {
      fd.failed('save the pages')(err);
      return loadAdmin().catch(() => {}); // back to what the server has
    });
}

function renderAdmin() {
  const body = document.getElementById('adminBody');
  if (!body) return;
  // A farm assigned to a hidden player is hidden with them (migration 023).
  const assignOptions = adminPlayers
    .filter((p) => !p.is_operator)
    .map((p) => `<option value="${p.id}">${fd.esc(p.name)}${p.hidden ? ' (hidden)' : ''}</option>`)
    .join('');
  const assignOptionsHidden = assignOptions + '<option value="__hidden">Hidden</option>';

  let html = `<div class="admin-row admin-unassigned">
    <div class="admin-cell name"><span class="admin-caret spacer">›</span>Default</div>
    <div class="admin-cell faint">The pages players see, unless you edit theirs</div>
    <div class="admin-cell center faint">—</div>
    <div class="admin-cell faint">—</div>
    <div class="admin-cell"><div class="row-actions">${editButton(null)}</div></div>
  </div>${pagesPanel(null)}`;

  html += adminPlayers
    .filter((p) => !p.hidden)
    .map((p) => {
      const farms = p.is_operator ? adminFarms : adminFarmsOf(p.id);
      const n = farms.length;
      const canExpand = !p.is_operator;
      const open = adminExpanded.has(String(p.id));
      const caret = canExpand
        ? `<button class="admin-caret${open ? ' open' : ''}" data-act="toggle" data-p="${p.id}" title="Show farms">›</button>`
        : '<span class="admin-caret spacer">›</span>';
      const farmsCell = canExpand
        ? `<button class="farms-toggle" data-act="toggle" data-p="${p.id}">${n} farm${n === 1 ? '' : 's'}</button>`
        : `<span class="farms-toggle static">${n} farms (all)</span>`;
      const actions = p.is_operator
        ? '<span class="faint">—</span>'
        : `${editButton(p)}<button class="admin-btn" data-act="new" data-p="${p.id}">New link</button><button class="admin-btn danger" data-act="rm" data-p="${p.id}">Remove</button>`;
      let row = `<div class="admin-row">
      <div class="admin-cell name">${caret}${fd.esc(p.name)}${p.is_operator ? ' <span class="admin-op">operator</span>' : p.pages ? ' <span class="admin-op" title="This player has their own choice of pages">custom</span>' : ''}</div>
      <div class="admin-cell"><div class="link-cell"><span class="link-text">${fd.esc(adminLink(p))}</span><button class="icon-btn" data-copy="${fd.esc(adminLink(p))}" title="Copy link"><i class="ti ti-copy"></i></button>${p.is_operator ? '' : `<button class="icon-btn" data-act="hidep" data-p="${p.id}" data-name="${fd.esc(p.name)}" data-n="${n}" title="Hide ${fd.esc(p.name)} and all their farms"><i class="ti ti-eye-off"></i></button>`}</div></div>
      <div class="admin-cell center">${farmsCell}</div>
      <div class="admin-cell">${p.last_accessed ? relTime(p.last_accessed) : 'Never'}</div>
      <div class="admin-cell"><div class="row-actions">${actions}</div></div>
    </div>`;
      if (canExpand && open) {
        const chips = farms.length
          ? farms
              .map(
                (f) =>
                  `<span class="farm-chip">${fd.esc(f.name)}<button class="chip-x" data-act="unassign" data-farm="${fd.esc(f.farm_id)}" title="Remove from ${fd.esc(p.name)}">×</button><button class="chip-hide" data-act="hide" data-farm="${fd.esc(f.farm_id)}" title="Hide from dashboard"><i class="ti ti-eye-off"></i></button></span>`,
              )
              .join('')
          : '<span class="admin-empty">No farms assigned.</span>';
        row += `<div class="admin-subrow"><div class="farm-chips">${chips}</div></div>`;
      }
      if (!p.is_operator) row += pagesPanel(p);
      return row;
    })
    .join('');

  const un = adminUnassigned();
  const unOpen = adminExpanded.has('__unassigned');
  html += `<div class="admin-row admin-unassigned">
    <div class="admin-cell name"><button class="admin-caret${unOpen ? ' open' : ''}" data-act="toggle" data-p="__unassigned" title="Show farms">›</button>Unassigned</div>
    <div class="admin-cell faint">Farms with no owner</div>
    <div class="admin-cell center"><button class="farms-toggle" data-act="toggle" data-p="__unassigned">${un.length} farm${un.length === 1 ? '' : 's'}</button></div>
    <div class="admin-cell faint">—</div>
    <div class="admin-cell faint">—</div>
  </div>`;
  if (unOpen) {
    const chips = un.length
      ? un
          .map(
            (f) =>
              `<span class="farm-chip">${fd.esc(f.name)}<select class="chip-assign" data-farm="${fd.esc(f.farm_id)}"><option value="">Assign to…</option>${assignOptionsHidden}</select><button class="chip-hide" data-act="hide" data-farm="${fd.esc(f.farm_id)}" title="Hide from dashboard"><i class="ti ti-eye-off"></i></button></span>`,
          )
          .join('')
      : '<span class="admin-empty">Nothing unassigned.</span>';
    html += `<div class="admin-subrow"><div class="farm-chips">${chips}</div></div>`;
  }

  const hOpen = adminExpanded.has('__hidden');
  html += `<div class="admin-row admin-unassigned">
    <div class="admin-cell name"><button class="admin-caret${hOpen ? ' open' : ''}" data-act="toggle" data-p="__hidden" title="Show farms">›</button>Hidden</div>
    <div class="admin-cell faint">Farms excluded from the dashboard</div>
    <div class="admin-cell center"><button class="farms-toggle" data-act="toggle" data-p="__hidden">${adminHidden.length} farm${adminHidden.length === 1 ? '' : 's'}</button></div>
    <div class="admin-cell faint">—</div>
    <div class="admin-cell faint">—</div>
  </div>`;
  if (hOpen) {
    const chips = adminHidden.length
      ? adminHidden
          .map(
            (f) =>
              `<span class="farm-chip">${fd.esc(f.name)}${f.owner_name ? ` <span class="faint">${fd.esc(f.owner_name)}</span>` : ''}${f.superseded_by ? ` <span class="faint">replaced by ${fd.esc(f.replaced_by_name || f.superseded_by)}</span>` : ''}<select class="chip-assign" data-unhide="1" data-farm="${fd.esc(f.farm_id)}"><option value="">Move to…</option>${assignOptions}</select><button class="chip-restore" data-act="unhide" data-farm="${fd.esc(f.farm_id)}" title="${f.superseded_by ? 'Show this record again (it stays visible)' : 'Restore to dashboard'}"><i class="ti ti-eye"></i></button><button class="chip-purge" data-act="purge" data-farm="${fd.esc(f.farm_id)}" data-name="${fd.esc(f.name)}" title="Delete permanently"><i class="ti ti-trash"></i></button></span>`,
          )
          .join('')
      : '<span class="admin-empty">No hidden farms.</span>';
    // Old records the dashboard hid itself: a farm the bot now reports under
    // a new ID on the same instance. Restore shows the old record again and keeps it shown.
    const superseded = adminHidden.filter((f) => f.superseded_by).length;
    const note = superseded
      ? `<div class="admin-empty">${superseded} record${superseded === 1 ? ' was' : 's were'} hidden because the bot reports the farm under a newer ID. Restore to show one again.</div>`
      : '';
    html += `<div class="admin-subrow">${note}<div class="farm-chips">${chips}</div></div>`;
  }

  // Hidden players (migration 023): the player and all their farms are off the dashboard.
  const hiddenPlayers = adminPlayers.filter((p) => p.hidden);
  const hpOpen = adminExpanded.has('__hiddenPlayers');
  html += `<div class="admin-row admin-unassigned">
    <div class="admin-cell name"><button class="admin-caret${hpOpen ? ' open' : ''}" data-act="toggle" data-p="__hiddenPlayers" title="Show players">›</button>Hidden players</div>
    <div class="admin-cell faint">Players hidden with all their farms</div>
    <div class="admin-cell center"><button class="farms-toggle" data-act="toggle" data-p="__hiddenPlayers">${hiddenPlayers.length} player${hiddenPlayers.length === 1 ? '' : 's'}</button></div>
    <div class="admin-cell faint">—</div>
    <div class="admin-cell faint">—</div>
  </div>`;
  if (hpOpen) {
    const chips = hiddenPlayers.length
      ? hiddenPlayers
          .map(
            (p) =>
              `<span class="farm-chip">${fd.esc(p.name)} <span class="faint">${p.farm_count} farm${p.farm_count === 1 ? '' : 's'}</span><button class="chip-restore" data-act="unhidep" data-p="${p.id}" title="Restore ${fd.esc(p.name)} and their farms"><i class="ti ti-eye"></i></button></span>`,
          )
          .join('')
      : '<span class="admin-empty">No hidden players.</span>';
    html += `<div class="admin-subrow"><div class="farm-chips">${chips}</div></div>`;
  }
  body.innerHTML = html;

  const plist = document.getElementById('hiddenPatternList');
  if (plist) {
    plist.innerHTML = adminPatterns.length
      ? adminPatterns
          .map(
            (p) =>
              `<span class="farm-chip pattern-chip">${fd.esc(p.pattern)}<button class="chip-x" data-act="rmpattern" data-id="${p.id}" title="Remove pattern" aria-label="Remove pattern ${fd.esc(p.pattern)}">×</button></span>`,
          )
          .join('')
      : '<span class="admin-empty">No patterns — nothing is hidden automatically.</span>';
  }

  const sel = document.getElementById('bulkPlayer');
  if (sel) sel.innerHTML = '<option value="">Select player…</option>' + assignOptions;
  updateBulkAssign(); // no player is picked now
}

async function loadAdmin() {
  const [playersRes, overview, hiddenRes, patternsRes] = await Promise.all([
    fd.api('/api/players'),
    fd.api('/api/overview'),
    fd.api('/api/farms/hidden'),
    fd.api('/api/farms/hidden-patterns'),
  ]);
  adminPlayers = playersRes.players;
  adminPages = playersRes;
  adminFarms = overview.farm_rows.map((f) => ({ farm_id: f.farm_id, name: f.name, player_id: f.player_id }));
  adminHidden = hiddenRes.farms;
  adminPatterns = patternsRes.patterns;
  // Hidden farms are gone from /api/overview, so rebuild the farm-filter list
  // too — otherwise a just-hidden farm lingers in the filter.
  fd.setFarmList([
    ...new Map(
      overview.farm_rows.map((f) => [f.farm_id, { id: f.farm_id, name: f.account_name || f.name }]),
    ).values(),
  ]);
  renderAdmin();
}

// Event delegation for the player rows (copy / new link / remove / expand) and
// the unassigned section (expand / assign), plus per-farm unassign via ×.
(function () {
  const body = document.getElementById('adminBody');
  if (!body) return;
  body.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy]');
    if (copyBtn) {
      navigator.clipboard.writeText(copyBtn.dataset.copy).catch(fd.failed('copy the link'));
      adminToast('Link copied.');
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'toggle') {
      const k = b.dataset.p;
      adminExpanded.has(k) ? adminExpanded.delete(k) : adminExpanded.add(k);
      renderAdmin();
      return;
    }
    if (act === 'resetpages') {
      savePages(b.dataset.p, null);
      return;
    }
    if (act === 'rm') {
      if (confirm('Remove this player? Their farms become unassigned.'))
        fd.api('/api/players/' + b.dataset.p, { method: 'DELETE' })
          .then(() => loadAdmin())
          .catch(fd.failed('remove the player'));
      return;
    }
    if (act === 'hidep') {
      const farms = Number(b.dataset.n);
      if (
        confirm(
          `Hide ${b.dataset.name} and all ${farms} of their farm${farms === 1 ? '' : 's'}? You can restore them from Players & farms → Hidden players.`,
        )
      )
        fd.setPlayerHidden(b.dataset.p, true)
          .then(() => loadAdmin())
          .catch(fd.failed('hide the player'));
      return;
    }
    if (act === 'unhidep') {
      fd.setPlayerHidden(b.dataset.p, false)
        .then(() => loadAdmin())
        .catch(fd.failed('restore the player'));
      return;
    }
    if (act === 'new') {
      fd.api('/api/players/' + b.dataset.p + '/token/regenerate', { method: 'POST' })
        .then((r) => {
          if (r) adminToast(`New link: <span class="mono">${adminLink({ token: r.token })}</span>`);
          loadAdmin();
        })
        .catch(fd.failed('make a new link'));
      return;
    }
    if (act === 'unassign') {
      fd.api('/api/farms/' + b.dataset.farm + '/player', {
        method: 'PATCH',
        body: JSON.stringify({ player_id: null }),
      })
        .then(() => loadAdmin())
        .catch(fd.failed('unassign the farm'));
      return;
    }
    if (act === 'hide') {
      fd.api('/api/farms/' + b.dataset.farm + '/hidden', {
        method: 'PATCH',
        body: JSON.stringify({ hidden: true }),
      })
        .then(() => loadAdmin())
        .catch(fd.failed('hide the farm'));
      return;
    }
    if (act === 'unhide') {
      fd.api('/api/farms/' + b.dataset.farm + '/hidden', {
        method: 'PATCH',
        body: JSON.stringify({ hidden: false }),
      })
        .then(() => loadAdmin())
        .catch(fd.failed('restore the farm'));
      return;
    }
    if (act === 'purge') {
      const name = b.dataset.name;
      if (
        confirm(
          `Permanently delete "${name}" and ALL of its history (resources, actions, runs, alerts, log events)?\n\nThis cannot be undone. Its name is added to auto-hide patterns so a future instance stays hidden.`,
        )
      ) {
        fd.api('/api/farms/' + b.dataset.farm, { method: 'DELETE', body: JSON.stringify({ block: true }) })
          .then((r) => {
            if (r) {
              adminToast(`Purged <b>${fd.esc(name)}</b>`);
              loadAdmin();
            }
          })
          .catch(fd.failed('delete the farm'));
      }
      return;
    }
  });
  body.addEventListener('change', (e) => {
    const { pagesOf } = e.target.dataset;
    if (pagesOf) {
      const boxesNow = () => [...body.querySelectorAll(`[data-pages-of="${pagesOf}"]`)];
      const { pageId } = e.target.dataset;
      savePages(
        pagesOf,
        boxesNow()
          .filter((box) => box.checked)
          .map((box) => box.dataset.pageId),
      );
      // The rows were built again: keep the keyboard on the same box.
      boxesNow()
        .find((box) => box.dataset.pageId === pageId)
        .focus();
      return;
    }
    const s = e.target.closest('.chip-assign');
    if (!s) return;
    if (s.value === '__hidden') {
      fd.api('/api/farms/' + s.dataset.farm + '/hidden', {
        method: 'PATCH',
        body: JSON.stringify({ hidden: true }),
      })
        .then(() => loadAdmin())
        .catch(fd.failed('hide the farm'));
      return;
    }
    const pid = s.value ? Number(s.value) : null;
    const jobs = [
      fd.api('/api/farms/' + s.dataset.farm + '/player', {
        method: 'PATCH',
        body: JSON.stringify({ player_id: pid }),
      }),
    ];
    // Moving a hidden farm to a player means it should be visible again.
    if (s.dataset.unhide === '1')
      jobs.push(
        fd.api('/api/farms/' + s.dataset.farm + '/hidden', {
          method: 'PATCH',
          body: JSON.stringify({ hidden: false }),
        }),
      );
    Promise.all(jobs)
      .then(() => loadAdmin())
      .catch(fd.failed('move the farm to that player'));
  });
})();
document.getElementById('adminAddPlayer').addEventListener('click', () => {
  const card = document.getElementById('playersCard');
  const form = document.getElementById('adminAddForm');
  // The form is in the Players card: open that first if it is folded.
  if (card.classList.contains('collapsed')) {
    fd.foldCard(card, false);
    form.classList.add('on');
  } else form.classList.toggle('on');
});
document
  .getElementById('adminAddCancel')
  .addEventListener('click', () => document.getElementById('adminAddForm').classList.remove('on'));
document.getElementById('adminAddCreate').addEventListener('click', async () => {
  const name = document.getElementById('adminAddName').value.trim();
  if (!name) return;
  const r = await fd
    .api('/api/players', { method: 'POST', body: JSON.stringify({ name }) })
    .catch(fd.failed('add the player'));
  if (r) {
    adminToast(`Created <b>${fd.esc(r.name)}</b> — link <span class="mono">${adminLink(r)}</span>`);
    document.getElementById('adminAddName').value = '';
    loadAdmin();
  }
});
// Assign is on only while the preview still says what it would do.
let bulkMatches = 0;
function showBulkMatches(n) {
  bulkMatches = n || 0;
  document.getElementById('bulkResult').innerHTML = n === null ? '' : `<b>${n}</b> farm(s) match`;
  updateBulkAssign();
}
function updateBulkAssign() {
  document.getElementById('bulkAssign').disabled =
    !bulkMatches || !document.getElementById('bulkPlayer').value;
}
document.getElementById('bulkPattern').addEventListener('input', () => showBulkMatches(null));
document.getElementById('bulkPlayer').addEventListener('change', updateBulkAssign);
document.getElementById('bulkPreview').addEventListener('click', async () => {
  const input = document.getElementById('bulkPattern');
  const pattern = input.value.trim();
  if (!pattern) return;
  const r = await fd
    .api('/api/farms/matching?pattern=' + encodeURIComponent(pattern))
    .catch(fd.failed('check the pattern'));
  if (r && input.value.trim() === pattern) showBulkMatches(r.matched.length); // not typed on meanwhile
});
document.getElementById('bulkAssign').addEventListener('click', async () => {
  const pattern = document.getElementById('bulkPattern').value.trim(),
    player = document.getElementById('bulkPlayer').value;
  if (!pattern || !player) return;
  const r = await fd
    .api('/api/farms/assign-bulk', {
      method: 'POST',
      body: JSON.stringify({ pattern, player_id: Number(player) }),
    })
    .catch(fd.failed('assign the farms'));
  if (r) {
    adminToast(`Assigned <b>${r.matched.length}</b> farm(s)`);
    showBulkMatches(null);
    fd.refresh();
    loadAdmin();
  }
});
// What happened to a pattern, shown in the pattern card itself.
function patternResult(html) {
  document.getElementById('hiddenPatternResult').innerHTML = html;
}
document.getElementById('hiddenPatternAdd').addEventListener('click', async () => {
  const input = document.getElementById('hiddenPatternInput');
  const pattern = input.value.trim();
  if (!pattern) return;
  let r;
  try {
    r = await fd.api('/api/farms/hidden-patterns', { method: 'POST', body: JSON.stringify({ pattern }) });
  } catch (err) {
    patternResult(fd.esc(err.message || 'Could not add pattern'));
    return;
  }
  input.value = '';
  patternResult(`Added <b>${fd.esc(r.pattern)}</b> — hid <b>${r.matched}</b> existing farm(s)`);
  fd.refresh();
  loadAdmin();
});
// The pattern list is its own card, outside #adminBody, so it needs its own click handler.
document.getElementById('hiddenPatternList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act="rmpattern"]');
  if (!b) return;
  const { pattern } = adminPatterns.find((p) => String(p.id) === b.dataset.id);
  if (
    !confirm(
      `Remove the auto-hide pattern "${pattern}"? Farms it already hid stay hidden until you restore them.`,
    )
  )
    return;
  b.disabled = true;
  try {
    await fd.api('/api/farms/hidden-patterns/' + b.dataset.id, { method: 'DELETE' });
    patternResult(`Removed <b>${fd.esc(pattern)}</b>`);
  } catch (err) {
    // 404: already removed in another tab, so only the list here is out of date.
    if (err.status !== 404) {
      b.disabled = false;
      patternResult(`Couldn't remove <b>${fd.esc(pattern)}</b>: ${fd.esc(err.message)}`);
      return;
    }
    patternResult(`<b>${fd.esc(pattern)}</b> was already removed`);
  }
  loadAdmin().catch(fd.failed('refresh the list'));
});
fd.pageLoaders.admin = loadAdmin;
