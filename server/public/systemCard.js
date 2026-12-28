'use strict';

// Home's System card: the PC and the bot right now, from GET /api/system (server/api/systemRoutes.js).
// On a player link only when an admin ticked it (server/playerPages.js). The card starts folded, and asks only while it is open, so a folded card costs the
// PC nothing. It asks apart from the rest of Home, which never waits for it. Loaded after app.js.
(function () {
  const fd = window.fd;
  const esc = fd.esc;
  const STALE_MS = 60_000; // opening the card again within a minute shows what is there
  // The same limit as the "no data" alert (server/api/serverDown.js).
  const NO_DATA_MS = 30 * 60_000;

  const card = document.getElementById('systemCard');
  const headSub = document.getElementById('systemHeadSub');
  const tilesEl = document.getElementById('systemTiles');
  let askedAt = 0;
  let request = 0;

  const fmtGb = (gb) => (gb >= 1000 ? (gb / 1000).toFixed(2) + ' TB' : Math.round(gb) + ' GB');
  const mbAsGb = (mb) => (mb / 1024).toFixed(1);
  const known = (v) => v !== null && v !== undefined;
  function upFor(ms) {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    const hours = Math.floor(minutes / 60);
    if (hours >= 24) return `up ${Math.floor(hours / 24)}d ${hours % 24}h`;
    return hours ? `up ${hours}h ${minutes % 60}m` : `up ${minutes}m`;
  }

  // Each: [label, value, small text, late?]. What this PC or bot can't tell is left out.
  function tilesOf(s) {
    const now = Date.now();
    const tiles = [];
    const add = (when, ...tile) => when && tiles.push(tile);
    const { bot, gpu, mumu_health: mumu } = s;
    const n = s.reclaimed_instances_24h;
    add(bot, 'Bot', bot?.version ?? '—', bot?.running ? upFor(now - bot.started_at) : 'stopped');
    add(
      s.last_ingest_at,
      'Last data',
      fd.fmtMinAgo(s.last_ingest_at),
      '',
      now - s.last_ingest_at > NO_DATA_MS,
    );
    add(known(s.cpu_percent), 'Processor', s.cpu_percent + '%', '');
    add(known(s.memory_free_gb), 'Memory free', fmtGb(s.memory_free_gb), 'of ' + fmtGb(s.memory_gb));
    for (const d of s.disks || []) add(true, `${d.drive} free`, fmtGb(d.free_gb), 'of ' + fmtGb(d.total_gb));
    add(
      gpu,
      'Graphics card',
      gpu?.percent + '%',
      [
        known(gpu?.vram_total_mb) && `${mbAsGb(gpu.vram_used_mb)} of ${mbAsGb(gpu.vram_total_mb)} GB`,
        known(gpu?.temp_c) && `${gpu.temp_c}\u00a0°C`,
      ]
        .filter(Boolean)
        .join(' · '),
    );
    add(known(s.emulators_open), 'Emulators open', s.emulators_open, '');
    add(
      known(s.restarts_24h),
      'Restarts, 24 h',
      s.restarts_24h,
      `${s.recoveries_24h} recover${s.recoveries_24h === 1 ? 'y' : 'ies'}`,
    );
    const noAnswer = mumu?.result === 'no_answer';
    add(
      mumu,
      'MuMu response',
      noAnswer || !known(mumu?.response_ms) ? 'No answer' : (mumu.response_ms / 1000).toFixed(1) + 's',
      '',
      noAnswer,
    );
    add(s.mumu_version, 'MuMu version', s.mumu_version, '');
    add(
      s.freed_mb_24h > 0,
      'Disk freed, 24 h',
      s.freed_mb_24h >= 1024 ? mbAsGb(s.freed_mb_24h) + ' GB' : s.freed_mb_24h + ' MB',
      `from ${n} instance${n === 1 ? '' : 's'}`,
    );
    add(s.dashboard, 'Dashboard', s.dashboard?.version, s.dashboard?.commit || '');
    return tiles;
  }

  function show(s) {
    headSub.textContent = 'checked ' + fd.fmtMinAgo(s.checked_at);
    tilesEl.innerHTML = tilesOf(s)
      .map(
        ([label, value, sub, late]) =>
          `<div class="status-card"><p class="lbl">${esc(label)}</p><p class="val${late ? ' st-late' : ''}">${esc(value)}</p><p class="sub">${esc(sub)}</p></div>`,
      )
      .join('');
  }

  const isOpen = () => !card.classList.contains('collapsed');
  async function load() {
    askedAt = Date.now();
    const mine = ++request;
    try {
      const s = await fd.api('/api/system');
      if (mine === request) show(s);
    } catch (err) {
      if (mine === request && err.status !== 401) headSub.textContent = "couldn't be read";
    }
  }

  // Called each time Home loads. The rest of Home doesn't wait for it.
  function render() {
    card.hidden = !fd.canSee('system');
    if (card.hidden) return;
    if (isOpen()) load();
  }
  // app.js has folded or opened it by now (data-fold).
  document.getElementById('systemCardHead').addEventListener('click', () => {
    if (isOpen() && Date.now() - askedAt >= STALE_MS) load();
  });

  window.fdSystem = { render };
})();
