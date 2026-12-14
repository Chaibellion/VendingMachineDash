'use strict';

// Auto Rally: the Home card and the Auto Rally page (docs/Auto_Rally_Plan.md). Both read
// GET /api/rally (server/api/rallyRoutes.js). Loaded after app.js.
(function () {
  const fd = window.fd;
  const esc = fd.esc;

  const STATUS = {
    rallying: { label: 'Rallying', cls: 'running' },
    starting: { label: 'Starting the game', cls: 'slow' },
    waiting: { label: 'Between visits', cls: 'idle' },
    stopped: { label: 'Bot stopped', cls: 'late' },
  };
  const RESULT = {
    success: 'Done',
    skipped: 'Ended early',
    failed: 'Failed',
    paused: 'Paused',
  };
  const OPEN_KEY = 'vd-rally-open';

  const n = (v) => (v == null ? '—' : Number(v).toLocaleString());
  const pad = (v) => String(v).padStart(2, '0');
  function clock(ms) {
    const d = new Date(ms);
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function dayClock(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    return `${d.getDate()}/${d.getMonth() + 1} ${clock(ms)}`;
  }
  function mins(sec) {
    if (sec == null) return '—';
    const m = Math.round(sec / 60);
    return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + pad(m % 60) + 'm';
  }

  // One tile per rally farm: what it is doing now and its latest numbers.
  function farmTile(f, counts) {
    const st = STATUS[f.status] || STATUS.waiting;
    const visit =
      f.visit_started_at != null ? `in this visit ${mins((Date.now() - f.visit_started_at) / 1000)}` : '';
    const joined = f.joined_now
      ? `<b>${f.joined_now.joined}/${f.joined_now.cap}</b> joined at last check · ${fd.fmtMinAgo(f.joined_now.at)}`
      : 'no check yet';
    const own = f.last_own
      ? `last own rally <b>level ${esc(f.last_own.level)}</b> · ${fd.fmtMinAgo(f.last_own.at)}`
      : 'no own rally yet';
    let infirmary = 'infirmary —';
    if (f.infirmary) {
      const high = f.infirmary.limit_pct && f.infirmary.pct >= f.infirmary.limit_pct * 0.8;
      infirmary = `infirmary <b class="${high ? 'pg-bad' : ''}">${f.infirmary.pct} %</b>${f.infirmary.limit_pct != null ? ' of ' + f.infirmary.limit_pct + ' %' : ''}`;
    }
    const today = counts
      ? `<div class="rl-tile-foot"><span><b>${n(counts.started.h24)}</b> started · <b>${n(counts.joined.h24)}</b> joined in 24 h</span><span>last hour: <b>${n(counts.started.h1)}</b> started · <b>${n(counts.joined.h1)}</b> joined</span></div>`
      : '';
    return `<div class="rl-tile">
      <div class="rl-tile-top"><span class="rl-name">${esc(f.name)}</span><span class="status-${st.cls}"><span class="status-dot"></span><span class="status-text">${st.label}</span></span></div>
      <div class="rl-lines">
        <div>${joined}</div>
        <div>${own}</div>
        <div>${infirmary}${visit ? ' · ' + visit : ''}</div>
      </div>
      ${today}
    </div>`;
  }

  /* ---------------- Home card ---------------- */
  function renderHomeCard(data) {
    const card = document.getElementById('rallyCard');
    if (!data || !data.farms || !data.farms.length) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    card.classList.toggle('collapsed', localStorage.getItem(OPEN_KEY) === '0');
    const c = data.counts;
    document.getElementById('rallyHeadSub').textContent =
      `${n(c.started.h24)} started · ${n(c.joined.h24)} joined in 24 h`;
    // One farm: its totals go on its tile. Several: one line of totals under the tiles.
    const one = data.farms.length === 1;
    document.getElementById('rallyCardBody').innerHTML =
      `<div class="rl-tiles">${data.farms.map((f) => farmTile(f, one ? c : null)).join('')}</div>` +
      (one
        ? ''
        : `<div class="rl-tile-foot"><span>${n(c.started.h24)} started · ${n(c.joined.h24)} joined in 24 h</span></div>`) +
      `<a class="rl-more" href="#/rally">Open Auto Rally →</a>`;
  }
  document.getElementById('rallyCardHead').addEventListener('click', () => {
    const card = document.getElementById('rallyCard');
    card.classList.toggle('collapsed');
    localStorage.setItem(OPEN_KEY, card.classList.contains('collapsed') ? '0' : '1');
  });

  /* ---------------- Page ---------------- */
  // Started / joined (and the misses) in total, 24 h, 12 h and 1 h.
  function renderCounts(c) {
    const rows = [
      ['Rallies started', 'Own rallies the bot started', c.started, 'rl-strong'],
      [
        'Rallies joined',
        "Rallies the game's Auto Rally joined, counted at each count reset",
        c.joined,
        'rl-strong',
      ],
      ['No target found', 'Searches that found no leader in range', c.no_target, ''],
      ["Own rally didn't start", 'Tries that opened a target but did not march', c.own_failed, ''],
      ['Problems', 'Problem lines (see below)', c.problems, ''],
    ];
    const head = ['', 'Total', '24 h', '12 h', '1 h']
      .map((h) => `<div class="rl-c rl-h">${h}</div>`)
      .join('');
    const body = rows
      .map(
        ([label, tip, v, cls]) =>
          `<div class="rl-c rl-l ${cls}" title="${esc(tip)}">${label}</div>` +
          ['total', 'h24', 'h12', 'h1'].map((k) => `<div class="rl-c rl-v ${cls}">${n(v[k])}</div>`).join(''),
      )
      .join('');
    document.getElementById('rlCounts').innerHTML = head + body;
    document.getElementById('rlSince').textContent = c.since ? 'total since ' + dayClock(c.since) : '';
  }

  // 24 bars per series, one slot per hour; the scale is the larger of the two series.
  function renderChart(hourly) {
    const max = Math.max(1, ...hourly.map((h) => Math.max(h.started, h.joined)));
    document.getElementById('rlChart').innerHTML = hourly
      .map((h, i) => {
        const tip = `${clock(h.start)}–${clock(h.start + 3600000)}: ${h.started} started, ${h.joined} joined`;
        const label = i % 3 === 0 ? clock(h.start) : '';
        return `<div class="rl-slot" title="${esc(tip)}">
          <div class="rl-bars"><i class="rl-started" style="height:${(100 * h.started) / max}%"></i><i class="rl-joined" style="height:${(100 * h.joined) / max}%"></i></div>
          <div class="rl-x">${label}</div>
        </div>`;
      })
      .join('');
  }

  function barList(items, empty) {
    if (!items.length) return `<p class="dash">${empty}</p>`;
    const max = Math.max(...items.map((i) => i.n));
    return items
      .map(
        (i) =>
          `<div class="rl-bar-row" title="${esc(i.tip || '')}"><span class="rl-bar-lbl">${esc(i.label)}</span><span class="rl-bar"><i style="width:${(100 * i.n) / max}%"></i></span><span class="rl-bar-n">${n(i.n)}</span></div>`,
      )
      .join('');
  }

  function renderLevels(d24, total) {
    const totalBy = new Map(total.map((l) => [l.level, l.n]));
    document.getElementById('rlLevels').innerHTML =
      `<p class="rl-sub">Last 24 h</p>` +
      barList(
        d24.map((l) => ({
          label: 'Level ' + l.level,
          n: l.n,
          tip: `${totalBy.get(l.level) || l.n} in total`,
        })),
        'No own rally in the last 24 h.',
      ) +
      `<p class="rl-sub">In total</p>` +
      barList(
        total.map((l) => ({ label: 'Level ' + l.level, n: l.n })),
        'No own rally yet.',
      );
  }

  function renderProblemCounts(list) {
    document.getElementById('rlProblemCounts').innerHTML = barList(
      list.map((p) => ({ label: p.label, n: p.n, tip: 'last at ' + dayClock(p.last_ts) })),
      'No problems in the last 24 h.',
    );
  }

  function renderVisits(visits, manyFarms) {
    const head = document.getElementById('rlVisitsHead');
    const cols = [
      ...(manyFarms ? [['Farm', 150]] : []),
      ['Started', 110],
      ['Length', 84],
      ['Own rallies', 100],
      ['Joined', 84],
      ['Problems', 90],
      ['End', 'minmax(260px, 1fr)'],
    ];
    fd.setColumns(
      head,
      cols.map((c) => c[1]),
    );
    head.innerHTML = cols.map((c) => `<div class="header-cell">${c[0]}</div>`).join('');
    const end = (v) => {
      if (v.open) return '<span class="status-running"><span class="status-dot"></span>under way</span>';
      if (v.result) return `<b>${esc(RESULT[v.result] || v.result)}</b> — ${esc(v.detail || '')}`;
      if (v.status === 'aborted')
        return `<span class="dash">cut short (${esc((v.abort_reason || '').replace(/_/g, ' '))})</span>`;
      return '<span class="dash">—</span>';
    };
    document.getElementById('rlVisitsBody').innerHTML = visits.length
      ? visits
          .map(
            (v) =>
              `<div class="data-row">${[
                ...(manyFarms ? [fd.cell(esc(v.farm))] : []),
                fd.cell(dayClock(v.started_at)),
                fd.cell(mins(v.seconds)),
                fd.cell(fd.countValue(v.started, 'rl-strong')),
                fd.cell(fd.countValue(v.joined, 'rl-strong')),
                fd.cell(fd.countValue(v.problems, 'pg-bad')),
                fd.cell(end(v), 'rl-wrap'),
              ].join('')}</div>`,
          )
          .join('')
      : '<p class="dash table-empty">No visits yet.</p>';
  }

  function renderProblems(list, manyFarms) {
    const head = document.getElementById('rlProblemsHead');
    const cols = [
      ['Time', 110],
      ...(manyFarms ? [['Farm', 150]] : []),
      ['Problem', 220],
      ['What the bot said', 'minmax(300px, 1fr)'],
    ];
    fd.setColumns(
      head,
      cols.map((c) => c[1]),
    );
    head.innerHTML = cols.map((c) => `<div class="header-cell">${c[0]}</div>`).join('');
    document.getElementById('rlProblemsBody').innerHTML = list.length
      ? list
          .map(
            (p) =>
              `<div class="data-row">${[
                fd.cell(dayClock(p.ts)),
                ...(manyFarms ? [fd.cell(esc(p.farm))] : []),
                fd.cell(esc(p.label)),
                fd.cell(esc(p.detail || ''), 'rl-wrap'),
              ].join('')}</div>`,
          )
          .join('')
      : '<p class="dash table-empty">No problems recorded.</p>';
  }

  async function loadPage() {
    const d = await fd.api('/api/rally' + fd.filterQuery());
    const many = d.farms.length > 1;
    document.getElementById('rlNowSub').textContent = d.farms.length
      ? d.farms.length + ' farm' + (many ? 's' : '') + ' on Auto Rally'
      : '';
    document.getElementById('rlNow').innerHTML = d.farms.length
      ? `<div class="rl-tiles">${d.farms.map((f) => farmTile(f, many ? null : d.counts)).join('')}</div>`
      : '<p class="dash">No Auto Rally farm in the current filter.</p>';
    renderCounts(d.counts);
    renderChart(d.hourly);
    renderLevels(d.levels_24h, d.levels_total);
    renderProblemCounts(d.problems_24h);
    renderVisits(d.visits, many);
    renderProblems(d.recent_problems, many);
  }
  fd.pageLoaders.rally = loadPage;

  window.fdRally = { renderHomeCard };
})();
