'use strict';

// pages.js — renderers for the Alerts, Resources, Performance, Action Config and
// Players pages. Uses the window.fd namespace populated by app.js.

const fd = window.fd;
const RESOURCES = ['food', 'wood', 'stone', 'gold'];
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

/* ============================ ALERTS ============================ */
// Log filters: two groups, level and source. A group with nothing selected doesn't filter
// (owner, 8 Dec 2026), so by default the log shows everything; picking "Vending" shows all
// Vending lines, and "Vending" + "Error" narrows to Vending errors.
const alertsState = {
  all: [],
  acked: new Set(),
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
// Inbox titles for Vending Machine's alert types (server/ingest/vending/logCategories.js).
const ALERT_TYPE_TITLES = {
  login_rejected: 'Login refused — wrong password or security check',
  wrong_account: 'Logged into the wrong account',
  turn_skipped: 'Farm skipped — still stuck after restarts',
  turn_failed: 'Turn failed',
  character_skipped: 'Character skipped — switch failed',
  instances_not_booting: 'Instances not booting — restart Vending Machine or the PC',
  disk_full: 'Disk over its limit',
  // Auto Rally (server/api/rallyAlerts.js)
  rally_quiet: 'Auto Rally — nothing started or joined',
  rally_rendering: "Auto Rally — MuMu isn't drawing the map",
  rally_war: 'Auto Rally — Tribe → War not opening',
  rally_presets: 'Auto Rally — every preset out',
  rally_infirmary: 'Auto Rally — infirmary filling up',
};
function alertTitle(a) {
  if (ALERT_TYPE_TITLES[a.type]) return ALERT_TYPE_TITLES[a.type];
  const m = a.type === 'bot_error' ? a.message || '' : a.type || a.message || '';
  const rules = [
    [/No activity for/i, 'No activity — farm past its expected cycle'],
    [/run past.*usual/i, 'Current run exceeding usual cycle time'],
    [/recent cycle took/i, 'Recent cycle slower than usual'],
    [/Current run is already/i, 'Current run already past usual time'],
    [/instance is not running/i, 'Instance never launched — launch failed'],
    [/ADB never became responsive/i, 'ADB never became responsive'],
    [/ADB boot timeout/i, 'ADB boot timeout'],
    [/Run aborted: unknown/i, 'Run aborted — unknown reason'],
    [/login aborted.*credentials_rejected/i, 'Login rejected — credentials'],
    [/login aborted/i, 'Login aborted — no retry'],
    [/recoveries in the last hour/i, 'Recovery spike in the last hour'],
  ];
  for (const [re, t] of rules) if (re.test(m)) return t;
  return m.length > 74 ? m.slice(0, 74) + '…' : m;
}
function normMsg(m) {
  return (m || '').replace(/\d+(\.\d+)?/g, 'N').trim();
}
function isUnread(a) {
  return !a.acknowledged_at && !alertsState.acked.has(a.id);
}
function dailyCounts(pred) {
  const out = [],
    now = Date.now();
  for (let i = 6; i >= 0; i--) {
    const s = new Date(now - i * 86400000);
    s.setHours(0, 0, 0, 0);
    out.push(
      alertsState.all.filter(
        (a) => pred(a) && a.created_at >= s.getTime() && a.created_at < s.getTime() + 86400000,
      ).length,
    );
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
  const vals = dailyCounts(pred),
    total = vals.reduce((a, b) => a + b, 0),
    avg = total / 7,
    today = vals[vals.length - 1];
  const pct = avg > 0 ? Math.round(((today - avg) / avg) * 100) : 0;
  const change = `<b class="tone-text ${pct > 0 ? 'tone-worse' : 'tone-better'}">${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}%</b> vs 7d avg`;
  return `<div class="alert-trend-row"><span class="alert-trend-lbl tone-text tone-${tone}">${label}</span>${spark(vals, tone)}<span class="alert-trend-val">${total} in 7d · ${avg > 0 ? change : 'no history'}</span></div>`;
}
// A pill such as "3 Warning": coloured text and dot from the tone.
const pill = (tone, text) =>
  `<span class="alert-pill tone-text tone-${tone}"><span class="dot tone-fill"></span>${text}</span>`;

function renderAlertsStat() {
  const t0 = new Date();
  t0.setHours(0, 0, 0, 0);
  const today = alertsState.all.filter((a) => a.created_at >= t0.getTime());
  const warn = today.filter((a) => a.level === 'warning').length,
    err = today.filter((a) => a.level === 'error').length;
  const bot = today.filter((a) => a.source === 'bot').length,
    dash = today.filter((a) => a.source === 'dashboard').length;
  document.getElementById('statHero').textContent = today.length;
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
  const all7 = dailyCounts(() => true),
    max = Math.max(...all7, 1);
  document.getElementById('stat7d').innerHTML = all7
    .map(
      (v, i) =>
        `<rect x="${(i * (100 / 7) + 1).toFixed(2)}" y="${34 - Math.max(2, Math.round((v / max) * 32))}" width="${(100 / 7 - 2).toFixed(2)}" height="${Math.max(2, Math.round((v / max) * 32))}" opacity="${(0.45 + i * 0.08).toFixed(2)}"><title>${v}</title></rect>`,
    )
    .join('');
  document.getElementById('stat7dCap').innerHTML =
    `${all7.reduce((a, b) => a + b, 0)} total · peak <b class="strong-accent">${max}/day</b>`;
  const share = today.length ? err / today.length : 0;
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
      <div class="member"><div><div class="m-farm">${fd.esc(a.farm_name || 'Server')}</div><div class="m-msg">${fd.esc(a.message)}</div></div><div class="m-time">${absTime(a.created_at)} · ${relTime(a.created_at)}</div><button class="m-read" data-ack="${a.id}">Read</button></div>`,
        )
        .join('');
      return `<div class="grp"><div class="grp-head" role="button" tabindex="0"><span class="g-dot tone-fill tone-${g.level === 'error' ? 'error' : 'warning'}"></span><div><div class="grp-title">${fd.esc(g.title)}</div><div class="grp-sub">${g.level === 'error' ? 'Error' : 'Warning'} · ${g.source === 'bot' ? 'Vending Machine' : 'Dashboard'}</div></div><span class="count-badge">${g.items.length}</span><span class="grp-farms">${fd.esc(farmPreview)}</span><span class="grp-latest">${relTime(g.latest)}</span></div><div class="grp-body"><div class="grp-actions"><button class="grp-read" data-ackgroup="${g.items.map((i) => i.id).join(',')}">Read group (${g.items.length})</button></div>${members}</div></div>`;
    })
    .join('');
  el.querySelectorAll('.grp-head').forEach((h) =>
    h.addEventListener('click', () => h.parentElement.classList.toggle('open')),
  );
  el.querySelectorAll('[data-ack]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      ack(Number(b.dataset.ack));
    }),
  );
  el.querySelectorAll('[data-ackgroup]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      b.dataset.ackgroup.split(',').forEach((id) => ack(Number(id)));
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
    if (rows[i].isLog) return;
    r.addEventListener('click', () => ack(rows[i].id));
  });
}

async function ack(id) {
  await fd
    .api('/api/alerts/' + id + '/acknowledge', { method: 'POST' })
    .catch(fd.failed('mark the alert as read'));
  alertsState.acked.add(id);
  renderInbox();
  renderAlertsLog();
}

async function ackMany(ids) {
  if (!ids.length) return;
  await Promise.all(
    ids.map((id) =>
      fd
        .api('/api/alerts/' + id + '/acknowledge', { method: 'POST' })
        .catch(fd.failed('mark the alert as read')),
    ),
  );
  ids.forEach((id) => alertsState.acked.add(id));
  renderInbox();
  renderAlertsLog();
}

async function loadAlerts() {
  const [a, e] = await Promise.all([
    fd.api('/api/alerts'),
    fd.api('/api/events').catch(() => ({ events: [] })),
  ]);
  alertsState.all = a.alerts;
  activityState.events = e.events;
  renderAlertsStat();
  renderInbox();
  renderAlertsLog();
}
document.getElementById('inboxSort').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  alertsState.sortMode = b.dataset.sort;
  document.querySelectorAll('#inboxSort .chip').forEach((x) => x.classList.toggle('on', x === b));
  renderInbox();
});
document
  .getElementById('ackAllInbox')
  .addEventListener('click', () => ackMany(alertsState.all.filter(isUnread).map((a) => a.id)));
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
    .filter(isUnread);
  ackMany(visible.map((a) => a.id));
});
document.getElementById('alertSearch').addEventListener('input', (e) => {
  alertsState.term = e.target.value.toLowerCase();
  renderAlertsLog();
});
fd.pageLoaders.alerts = loadAlerts;

/* ============================ RESOURCES ============================ */
const resState = {
  data: null,
  periods: new Set(['7d']),
  range: '7d',
  legend: new Set(['food', 'wood', 'stone', 'gold']),
};

function renderResSummary() {
  const d = resState.data;
  const cards = ['food', 'wood', 'stone', 'gold', 'total']
    .map((r) => {
      const gross = r === 'total' ? RESOURCES.reduce((s, x) => s + (d.totals[x] || 0), 0) : d.totals[r];
      const after =
        r === 'total'
          ? RESOURCES.reduce((s, x) => s + (d.after_tax_totals[x] || 0), 0)
          : d.after_tax_totals[r];
      return `<div class="res-card"><p class="lbl">${r === 'total' ? 'Total' : RES_LABEL[r]}</p><p class="gross">${fd.fmtShort(gross)}</p><p class="after">After tax: ${fd.fmtShort(after)}</p><p class="excl">excl. ${d.after_tax_totals.excluded_farm_count} farms — no CH level set</p></div>`;
    })
    .join('');
  document.getElementById('resSummaryGrid').innerHTML = cards;
}

function renderResChart() {
  const d = resState.data;
  const now = Date.now();
  const rangeMs = {
    '24h': 86400000,
    '48h': 2 * 86400000,
    '7d': 7 * 86400000,
    '30d': 30 * 86400000,
    '90d': 90 * 86400000,
    All: null,
  }[resState.range];
  const cutoff = rangeMs ? now - rangeMs : 0;
  const series = d.series.map((s) => ({
    resource: s.resource,
    points: s.points.filter(([ts]) => ts >= cutoff),
  }));
  const hasData = series.some((s) => s.points.length > 0);
  document.getElementById('chartEmpty').hidden = hasData;
  const svg = document.getElementById('chartSvg');
  const legend = document.getElementById('chartLegend');
  legend.innerHTML = RESOURCES.map(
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
    spacing <= 86400000
      ? { month: 'short', day: 'numeric', hour: 'numeric' }
      : { month: 'short', day: 'numeric' };
  for (let i = 0; i < xTickCount; i++) {
    const ts = t0 + (span * i) / (xTickCount - 1);
    const label = new Date(ts).toLocaleString(undefined, labelOpts);
    out += `<text x="${x(ts).toFixed(1)}" y="${H - 10}" text-anchor="middle" class="chart-axis-label">${label}</text>`;
  }
  // Stepped lines (snapshots are point-in-time, per spec §10) + end dot.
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
  const periods = ['24h', '48h', '7d', '30d', '90d', 'all'].filter((p) => resState.periods.has(p));
  const cols = [];
  RESOURCES.forEach((r) => {
    cols.push({ key: r + 'Total', group: r, sub: RES_LABEL[r], total: true, width: 82, divider: true });
    periods.forEach((p) =>
      cols.push({ key: r + 'Rate_' + p, group: r, sub: '/DAY ' + p.toUpperCase(), width: 78, period: p }),
    );
  });
  cols.push({ key: 'gathering', sub: 'Gathering', width: 200, divider: true });
  const header = document.getElementById('resHeaderRow'),
    body = document.getElementById('resBodyRows');
  fd.setColumns(header, [RES_FARM_WIDTH, ...cols.map((c) => c.width)]);
  const sort = tableSort.res;
  header.innerHTML =
    fd.sortHead(sort, 'farm', 'Farm', ' frozen-head') +
    cols
      .map((c) =>
        fd.sortHead(sort, c.key, c.sub, `${c.divider ? ' divider' : ''}${c.period ? ' rate-head' : ''}`),
      )
      .join('');
  // Click a header to sort (again to reverse); the Total row stays on top.
  const colByKey = Object.fromEntries(cols.map((c) => [c.key, c]));
  const resValue = (f, key) => {
    if (key === 'farm') return f.name.toLowerCase();
    if (key === 'gathering') return f.gathering_summary ? f.gathering_summary.toLowerCase() : null;
    const c = colByKey[key];
    if (!c) return null;
    return c.total ? f.totals[c.group] : f.daily_rates[c.period][c.group];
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
      c.key === 'gathering' ? fd.cell(fd.DASH, 'divider') : resCell(c, (g) => d.totals[g], fleetRate),
    )
    .join('');
  const totalsRow = `<div class="data-row summary-row">${fd.cell(fd.farmLabel('Total'), 'frozen')}${totalCells}</div>`;
  body.innerHTML =
    totalsRow +
    d.farms
      .map((f, i) => {
        const cells = cols
          .map((c) =>
            c.key === 'gathering'
              ? fd.cell(fd.esc(f.gathering_summary || '—'), 'divider')
              : resCell(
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
  fd.setColumns(
    header,
    TAX_COLS.map((c) => c.width),
  );
  const sort = tableSort.tax;
  header.innerHTML = TAX_COLS.map((c, i) =>
    fd.sortHead(sort, c.key, c.label, i === 0 ? ' frozen-head' : ''),
  ).join('');
  const afterTaxTotal = (f) =>
    RESOURCES.every((r) => f.after_tax[r] == null)
      ? null
      : RESOURCES.reduce((s, r) => s + (f.after_tax[r] || 0), 0);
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
      const chEdit = `<span class="ch-edit-wrap" data-farm="${fd.esc(f.farm_id)}" role="button" tabindex="0" aria-label="Edit CH level"><span class="ch-edit">${fd.esc(f.ch_level ?? '—')}</span><span class="ch-edit-icon">✎</span></span>`;
      return (
        `<div class="data-row" data-i="${i}">` +
        fd.cell(fd.farmLabel(f.name), 'frozen') +
        fd.cell(chEdit) +
        fd.cell(rate) +
        RESOURCES.map((r) => fd.cell(fd.resourceValue(f.after_tax[r]))).join('') +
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
      input.value = (d.after_tax_farms.find((f) => f.farm_id === farmId) || {}).ch_level ?? '';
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

async function loadResources() {
  const fq = fd.filterQuery();
  const rangeQ = 'range=' + encodeURIComponent(resState.range);
  const d = await fd.api('/api/resources' + (fq ? fq + '&' + rangeQ : '?' + rangeQ));
  resState.data = d;
  renderResSummary();
  renderResChart();
  renderResTable();
  renderTaxTable();
}
document.getElementById('periodChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const p = b.dataset.period;
  resState.periods.has(p) ? resState.periods.delete(p) : resState.periods.add(p);
  b.classList.toggle('on');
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
fd.pageLoaders.resources = loadResources;

/* ============================ PERFORMANCE ============================ */
const perfState = { data: null, range: '7d' };
// How far a timing is above its reference (the fleet median): 0 = normal, up to 4 = far
// above. The stylesheet colours cells by their data-tier attribute.
function slowTier(ratio) {
  return ratio <= 1.2 ? 0 : ratio <= 1.5 ? 1 : ratio <= 2 ? 2 : ratio <= 3 ? 3 : 4;
}
// A timing cell, shaded by how far `v` is above `ref`.
function tierCell(v, ref, cls = '') {
  const tier = v != null && ref ? slowTier(v / ref) : 0;
  return `<div class="cell${cls ? ' ' + cls : ''}"${tier ? ` data-tier="${tier}"` : ''}>${fd.durationValue(v)}</div>`;
}
// Shorter header labels for the narrow Farm-timings matrix columns (matches the
// mockup's PERF_ACTIONS shortLabels); the Actions-timings table keeps full names.
const PERF_SHORT = {
  collect_mail: 'Mail',
  prosperity_merchant: 'Prosp Merch',
  divination: 'Div',
  account_switch: 'Swap',
  staging_post: 'Staging',
  explorations: 'Explore',
  dragon_cave: 'Cave',
  tavern_keeper: 'Tavern',
  resource_transfer: 'RSS Send',
};

function renderPerfMatrix() {
  const d = perfState.data;
  const keys = d.action_keys;
  const header = document.getElementById('perfMatrixHeaderRow'),
    body = document.getElementById('perfMatrixBodyRows');
  fd.setColumns(header, [PERF_FARM_WIDTH, ...keys.map(() => PERF_CELL_WIDTH)]);
  const sort = tableSort.matrix;
  header.innerHTML =
    fd.sortHead(sort, 'farm', 'Farm', ' frozen-head') +
    keys
      .map((k) =>
        fd.sortHead(sort, k.action_key, fd.esc(PERF_SHORT[k.action_key] || k.name), ' center', k.name),
      )
      .join('');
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
          fd.cell(fd.farmLabel(f.name, { twoChar: f.is_character, owner: f.owner_name }), 'frozen') +
          keys
            .map((k) => tierCell(medianOf(f, k.action_key), d.fleet_medians[k.action_key], 'center'))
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
// that group's farms for the action (owner, 8 Dec 2026). Farms with no player are "No group".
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
    d.matrix.forEach((f) => {
      const c = f.cells[k.action_key];
      if (!c || !(c.count > 0)) return;
      farms++;
      runs += c.count;
      if (c.median_seconds != null) perGroup[groups.indexOf(f.owner_name || NO_GROUP)].push(c.median_seconds);
    });
    return {
      name: k.name,
      farms,
      runs,
      median: d.fleet_medians[k.action_key],
      groupMedians: perGroup.map(perfMedian),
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
        r.groupMedians.map((v) => tierCell(v, r.median)).join('') +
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
            fd.cell(fd.farmLabel(f.name, { twoChar: f.is_character, owner: f.owner_name }), 'frozen') +
            fd.cell(f.count) +
            `<div class="cell" title="${fd.esc(reasons)}">${fd.esc(reasons)}</div>` +
            fd.cell(fd.fmtMinAgo(f.last_at)) +
            '</div>'
          );
        })
        .join('')
    : '<div class="table-empty">No recoveries in this range.</div>';
}

async function loadPerformance() {
  const d = await fd.api(
    '/api/timing?range=' + perfState.range + (fd.filterQuery() ? '&' + fd.filterQuery().slice(1) : ''),
  );
  perfState.data = d;
  renderPerfMatrix();
  renderPerfActions();
  renderPerfRecoveries();
}
document.getElementById('perfMatrixRangeChips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  perfState.range = b.dataset.range;
  document.querySelectorAll('#perfMatrixRangeChips .chip').forEach((x) => x.classList.toggle('on', x === b));
  loadPerformance();
});
fd.pageLoaders.performance = loadPerformance;

/* ============================ ACTION CONFIG ============================ */
const acState = { data: null, selected: null, filter: 'all', sort: 'name', term: '' };
const AC_SHORT = {
  account_switch: 'Swap',
  auto_rally: 'Rally',
  beast_pen: 'Beast',
  collect_mail: 'Mail',
  commissions: 'Comm',
  dailies: 'Dailies',
  divination: 'Div',
  dragon_cave: 'Cave',
  explorations: 'Explore',
  gather: 'Gather',
  heal: 'Heal',
  prosperity_merchant: 'Prosp',
  recall_troops: 'Recall',
  research: 'Rsch',
  resource_transfer: 'RSS',
  skill_shop: 'Skill',
  smithy: 'Smithy',
  staging_post: 'Staging',
  tavern_keeper: 'Tavern',
  train: 'Train',
  tribe: 'Tribe',
  tribe_bank: 'T.Bank',
  tribe_mine: 'T.Mine',
  tribe_shop: 'T.Shop',
  upgrade: 'Upg',
  use_buff: 'Buff',
  wall_repair: 'Wall',
};
const AC_CORE = [
  'collect_mail',
  'prosperity_merchant',
  'dailies',
  'research',
  'tribe',
  'tribe_mine',
  'gather',
];

function acVisible() {
  let rows = acState.data.accounts.slice();
  if (acState.term) rows = rows.filter((f) => f.name.toLowerCase().includes(acState.term));
  if (acState.filter === 'gaps')
    rows = rows.filter((f) => AC_CORE.some((k) => !f.cells[k] || !f.cells[k].enabled));
  else if (acState.filter === 'off')
    rows = rows.filter((f) =>
      acState.data.actions.some((a) => !f.cells[a.action_key] || !f.cells[a.action_key].enabled),
    );
  rows.sort((a, b) =>
    acState.sort === 'enabled'
      ? enabledCount(b) - enabledCount(a) || a.name.localeCompare(b.name)
      : a.name.localeCompare(b.name),
  );
  return rows;
}
function enabledCount(f) {
  return acState.data.actions.filter((a) => f.cells[a.action_key] && f.cells[a.action_key].enabled).length;
}

function renderAcMatrix() {
  const d = acState.data,
    farms = acVisible();
  document.getElementById('acSummary').textContent =
    `${farms.length} of ${d.accounts.length} farms · ${d.actions.length} actions`;
  const matrix = document.getElementById('acMatrix');
  fd.setColumns(matrix, [200, ...d.actions.map(() => 54)]);
  const head = `<div class="ac-row head"><div class="ac-head frozen">Farm</div>${d.actions.map((a) => `<div class="ac-head" title="${fd.esc(a.name)} — ${a.accounts} farms">${fd.esc(AC_SHORT[a.action_key] || a.name)}</div>`).join('')}</div>`;
  matrix.innerHTML =
    head +
      farms
        .map((f) => {
          const cells = d.actions
            .map((a) => {
              const c = f.cells[a.action_key];
              const on = c && c.enabled;
              return `<div class="ac-cell" title="${fd.esc(a.name + (on ? ' — enabled' : ' — disabled'))}"><i class="ac-dot ${on ? 'on' : 'off'}"></i></div>`;
            })
            .join('');
          return `<div class="ac-row${f.id === acState.selected ? ' sel' : ''}" data-id="${fd.esc(f.id)}" role="button" tabindex="0"><div class="ac-cell frozen"><div class="ac-name" title="${fd.esc(f.name)}">${fd.esc(f.name)}</div></div>${cells}</div>`;
        })
        .join('') || '<div class="table-empty">No farms match.</div>';
}
// One listener for the whole grid: clicking a farm selects it (moves the highlight, no
// rebuild) and shows its actions below.
document.getElementById('acMatrix').addEventListener('click', (e) => {
  const row = e.target.closest('.ac-row[data-id]');
  if (!row) return;
  acState.selected = row.dataset.id;
  row.parentElement.querySelectorAll('.ac-row.sel').forEach((r) => r.classList.remove('sel'));
  row.classList.add('sel');
  renderAcDrill();
});

function fmtSched(s) {
  if (!s || !s.enabled) return '—';
  const days = s.days || [],
    f = s.frequency || {};
  if (f.kind === 'every_hours') return 'every ' + f.hours + 'h';
  if (days.length === 7) return 'daily';
  if (days.length === 1 && days[0] === 6) return 'Sundays';
  const N = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return days.map((d) => N[d]).join(' ');
}

function renderAcDrill() {
  const d = acState.data;
  const f = d.accounts.find((x) => x.id === acState.selected) || d.accounts[0];
  if (!f) {
    document.getElementById('acDrill').innerHTML = '';
    return;
  }
  document.getElementById('acTitle').textContent = f.name;
  const off = d.actions.filter((a) => !f.cells[a.action_key] || !f.cells[a.action_key].enabled).length;
  document.getElementById('acSub').textContent = enabledCount(f) + ' enabled · ' + off + ' disabled';
  const enabled = d.actions.filter((a) => f.cells[a.action_key] && f.cells[a.action_key].enabled);
  const disabled = d.actions.filter((a) => !f.cells[a.action_key] || !f.cells[a.action_key].enabled);
  const card = (a) => {
    const c = f.cells[a.action_key],
      cfg = (c && c.config) || {},
      sched = c && c.schedule;
    const vals = Object.entries(cfg).filter(([, v]) => typeof v !== 'boolean' && v !== '' && v != null);
    const flags = Object.entries(cfg)
      .filter(([, v]) => v === true)
      .map(([k]) => k);
    let body = '';
    if (vals.length)
      body += vals
        .map(
          ([k, v]) =>
            `<div class="ac-kv"><span class="k">${fd.esc(k)}</span><span class="v">${fd.esc(String(v))}</span></div>`,
        )
        .join('');
    if (flags.length)
      body += `<div class="ac-flags">${flags.map((k) => `<span class="ac-flag">${fd.esc(k)}</span>`).join('')}</div>`;
    if (!body) body = '<div class="ac-noopt">No options configured.</div>';
    return `<div class="ac-card"><div class="a-head"><span class="ac-dot on"></span><span class="a-name">${fd.esc(a.name)}</span><span class="ac-pill">enabled</span></div><div class="a-meta">${fmtSched(sched)}</div>${body}</div>`;
  };
  document.getElementById('acDrill').innerHTML =
    `<div class="ac-cards">${enabled.map(card).join('') || '<div class="muted">No actions enabled on this farm.</div>'}</div>` +
    (disabled.length
      ? `<details class="ac-grp"><summary>${disabled.length} disabled on this farm</summary><div class="ac-chips">${disabled.map((a) => `<span class="ac-tag">${fd.esc(a.name)}</span>`).join('')}</div></details>`
      : '');
}

async function loadActionConfig() {
  const d = await fd.api('/api/actions' + fd.filterQuery());
  acState.data = d;
  acState.selected = d.accounts[0] && d.accounts[0].id;
  renderAcMatrix();
  renderAcDrill();
}
document.getElementById('acSearch').addEventListener('input', (e) => {
  acState.term = e.target.value.toLowerCase();
  renderAcMatrix();
});
document.getElementById('acFilters').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  acState.filter = b.dataset.f;
  document.querySelectorAll('#acFilters .chip').forEach((x) => x.classList.toggle('on', x === b));
  renderAcMatrix();
});
document.getElementById('acSorts').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  acState.sort = b.dataset.s;
  document.querySelectorAll('#acSorts .chip').forEach((x) => x.classList.toggle('on', x === b));
  renderAcMatrix();
});
document.getElementById('acPrev').addEventListener('click', () => {
  const rows = acVisible();
  const i = rows.findIndex((f) => f.id === acState.selected);
  if (rows.length) {
    acState.selected = rows[(i - 1 + rows.length) % rows.length].id;
    renderAcMatrix();
    renderAcDrill();
  }
});
document.getElementById('acNext').addEventListener('click', () => {
  const rows = acVisible();
  const i = rows.findIndex((f) => f.id === acState.selected);
  if (rows.length) {
    acState.selected = rows[(i + 1) % rows.length].id;
    renderAcMatrix();
    renderAcDrill();
  }
});
fd.pageLoaders.actionconfig = loadActionConfig;

/* ============================ ADMIN / PLAYERS ============================ */
let adminPlayers = [];
let adminFarms = []; // [{farm_id, name, player_id}] — from /api/overview
let adminHidden = []; // [{farm_id, name, instance_id, owner_name}] — from /api/farms/hidden
let adminPatterns = []; // [{id, pattern, created_at}] — from /api/farms/hidden-patterns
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

function renderAdmin() {
  const body = document.getElementById('adminBody');
  if (!body) return;
  // A farm assigned to a hidden player is hidden with them (migration 023).
  const assignOptions = adminPlayers
    .filter((p) => !p.is_operator)
    .map((p) => `<option value="${p.id}">${fd.esc(p.name)}${p.hidden ? ' (hidden)' : ''}</option>`)
    .join('');
  const assignOptionsHidden = assignOptions + '<option value="__hidden">Hidden</option>';

  let html = adminPlayers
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
        : `<button class="admin-btn" data-act="new" data-p="${p.id}">New link</button><button class="admin-btn danger" data-act="rm" data-p="${p.id}">Remove</button>`;
      let row = `<div class="admin-row">
      <div class="admin-cell name">${caret}${fd.esc(p.name)}${p.is_operator ? ' <span class="admin-op">operator</span>' : ''}</div>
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
              `<span class="farm-chip">${fd.esc(f.name)}${f.owner_name ? ` <span class="faint">${fd.esc(f.owner_name)}</span>` : ''}<select class="chip-assign" data-unhide="1" data-farm="${fd.esc(f.farm_id)}"><option value="">Move to…</option>${assignOptions}</select><button class="chip-restore" data-act="unhide" data-farm="${fd.esc(f.farm_id)}" title="Restore to dashboard"><i class="ti ti-eye"></i></button><button class="chip-purge" data-act="purge" data-farm="${fd.esc(f.farm_id)}" data-name="${fd.esc(f.name)}" title="Delete permanently"><i class="ti ti-trash"></i></button></span>`,
          )
          .join('')
      : '<span class="admin-empty">No hidden farms.</span>';
    html += `<div class="admin-subrow"><div class="farm-chips">${chips}</div></div>`;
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
              `<span class="farm-chip pattern-chip">${fd.esc(p.pattern)}<button class="chip-x" data-act="rmpattern" data-id="${p.id}" title="Remove pattern">×</button></span>`,
          )
          .join('')
      : '<span class="admin-empty">No patterns — nothing is hidden automatically.</span>';
  }

  const sel = document.getElementById('bulkPlayer');
  if (sel) sel.innerHTML = '<option value="">Select player…</option>' + assignOptions;
}

async function loadAdmin() {
  const [playersRes, overview, hiddenRes, patternsRes] = await Promise.all([
    fd.api('/api/players'),
    fd.api('/api/overview'),
    fd.api('/api/farms/hidden'),
    fd.api('/api/farms/hidden-patterns'),
  ]);
  adminPlayers = playersRes.players;
  adminFarms = overview.farm_rows.map((f) => ({ farm_id: f.farm_id, name: f.name, player_id: f.player_id }));
  adminHidden = hiddenRes.farms;
  adminPatterns = patternsRes.patterns;
  // Hidden farms are gone from /api/overview, so rebuild the farm-filter list
  // too — otherwise a just-hidden farm lingers in the filter / bulk-assign preview.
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
          `Hide ${b.dataset.name} and all ${farms} of their farm${farms === 1 ? '' : 's'}? You can restore them from Players → Hidden players.`,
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
    if (act === 'rmpattern') {
      if (
        confirm('Remove this auto-hide pattern? Farms it already hid stay hidden until you restore them.')
      ) {
        fd.api('/api/farms/hidden-patterns/' + b.dataset.id, { method: 'DELETE' })
          .then(() => loadAdmin())
          .catch(fd.failed('remove the pattern'));
      }
      return;
    }
  });
  body.addEventListener('change', (e) => {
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
document
  .getElementById('adminAddPlayer')
  .addEventListener('click', () => document.getElementById('adminAddForm').classList.toggle('on'));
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
document.getElementById('bulkPreview').addEventListener('click', () => {
  const pattern = document.getElementById('bulkPattern').value.trim();
  if (!pattern) return;
  const re = new RegExp(
    '^' +
      pattern
        .split('*')
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*') +
      '$',
  );
  const matches = window.fd.FARM_LIST.filter((f) => re.test(f.name));
  document.getElementById('bulkResult').innerHTML = `<b>${matches.length}</b> farm(s) match`;
  document.getElementById('bulkAssign').disabled =
    matches.length === 0 || !document.getElementById('bulkPlayer').value;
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
    document.getElementById('bulkResult').innerHTML = '';
    document.getElementById('bulkAssign').disabled = true;
    fd.refresh();
    loadAdmin();
  }
});
document.getElementById('hiddenPatternAdd').addEventListener('click', async () => {
  const input = document.getElementById('hiddenPatternInput');
  const pattern = input.value.trim();
  if (!pattern) return;
  let r;
  try {
    r = await fd.api('/api/farms/hidden-patterns', { method: 'POST', body: JSON.stringify({ pattern }) });
  } catch (err) {
    adminToast(fd.esc(err.message || 'Could not add pattern'));
    return;
  }
  input.value = '';
  document.getElementById('hiddenPatternResult').innerHTML = '';
  adminToast(`Added <b>${fd.esc(r.pattern)}</b> — hid <b>${r.matched}</b> existing farm(s)`);
  fd.refresh();
  loadAdmin();
});
fd.pageLoaders.admin = loadAdmin;
