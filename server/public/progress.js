'use strict';

// Progress page: where every character is up to in building, research and
// training. Data from GET /api/progress (list + summary) and
// /api/progress/row/<row key> (detail panel). Loaded after app.js and pages.js.
(function () {
  const fd = window.fd;
  const esc = fd.esc;

  const OPTS_KEY = 'fd-progress-opts';
  const TAB_KEY = 'fd-progress-tab';
  const TABS = ['build', 'research', 'training'];
  const state = {
    data: null,
    tab: TABS.find((t) => t === fd.readText(TAB_KEY)) ?? 'build',
    opts: savedOpts(),
    openRow: null,
    card: null, // a clicked summary card: 'needyou' (all three tables), 'waiting', 'blocked' or 'goal'; click again to clear
  };

  // The option chips as this browser last had them; anything damaged counts as off.
  function savedOpts() {
    const saved = fd.readStored(OPTS_KEY) || {};
    const names = ['hideFinished', 'sortByLevel', 'blockedOnly', 'showOff'];
    return Object.fromEntries(names.map((k) => [k, saved[k] === true]));
  }

  /* ---------------- formatting ---------------- */
  function fmtSpan(ms) {
    if (ms === null || ms === undefined) return '—';
    const m = Math.max(0, Math.round(ms / 60000));
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 48) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
    const d = Math.floor(h / 24);
    return d + 'd' + (h % 24 ? ' ' + (h % 24) + 'h' : '');
  }
  function fmtAgo(ts) {
    if (ts === null || ts === undefined) return '—';
    const ms = Date.now() - ts;
    return ms < 48 * 3600000 ? fd.fmtMinAgo(ts) : Math.floor(ms / fd.DAY_MS) + 'd ago';
  }
  const dash = '<span class="dash">—</span>';
  const fmtK = (n) => fd.fmtShort(n).replace(/\.0(?=[km]$)/, ''); // "200.0k" -> "200k"
  const MIN_PACE_DAYS = 3; // same rule as the ETA (server/api/progressCalc.js)
  const needsHistory = `<span class="dash" title="Needs ${MIN_PACE_DAYS} days of history first">—</span>`;
  const pct = (v) => (v === null || v === undefined ? '—' : Math.round(v * 100) + '%');
  const bar = (fraction, cls = '') =>
    `<span class="pg-bar ${cls}"><span style="width:${Math.max(0, Math.min(100, Math.round((fraction || 0) * 100)))}%"></span></span>`;

  // Research names are learned as the bot goes. Until a name is seen, make one from the key:
  // "ia.forging2" -> "Forging II", "mil.t7" -> "Tier 7".
  const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  function keyName(key) {
    if (!key) return '—';
    const parts = key.split('.').slice(1);
    return parts
      .map((p) => {
        const t = p.match(/^t(\d+)$/);
        if (t) return 'Tier ' + t[1];
        const m = p.match(/^([a-z_]+?)(\d+)$/);
        const word = (m ? m[1] : p).replace(/_/g, ' ');
        const cap = word.charAt(0).toUpperCase() + word.slice(1);
        return m ? `${cap} ${ROMAN[Number(m[2])] || m[2]}` : cap;
      })
      .join(' · ');
  }
  function researchName(key, name) {
    if (name) return esc(name);
    if (!key) return dash;
    return `<span title="Name not seen yet: it's learned when the bot starts this research">${esc(keyName(key))}</span>`;
  }

  // Row status for the coloured left edge (same colours as Home).
  function rowStatus(t) {
    if (!t) return 'unknown';
    const bl = t.blocker;
    if (bl && bl.level === 'alert') return 'late';
    if (bl && bl.level === 'warning') return bl.code === 'stale' ? 'unknown' : 'slow';
    if (t.goal_reached) return 'idle';
    return 'running';
  }

  /* ---------------- shared cells ---------------- */
  function blockerPill(bl) {
    if (!bl) return dash;
    const cls =
      { alert: 'pg-bl-alert', warning: 'pg-bl-warning', info: 'pg-bl-info', good: 'pg-bl-good' }[bl.level] ||
      'pg-bl-info';
    const since = bl.since && bl.code !== 'goal_reached' ? ` · ${fmtSpan(Date.now() - bl.since)}` : '';
    const tip = [bl.label, bl.detail].filter(Boolean).join(' — ');
    return `<span class="pg-bl ${cls}" title="${esc(tip)}">${esc(bl.label)}${since}</span>`;
  }
  function etaText(e, done) {
    if (done) return '<span class="pg-good">Done</span>';
    e = e || {};
    if (e.days !== null && e.days !== undefined) return `~${e.days} d`;
    const why = {
      too_early: `Needs ${MIN_PACE_DAYS} days of history first`,
      over_year: 'Over a year at the current pace',
      no_progress: 'No progress in the pace window',
      no_goal: 'No target set',
    }[e.reason];
    return `<span class="dash" title="${esc(why || '')}">—</span>`;
  }
  function farmCell(row) {
    // Like fd.farmLabel, plus data-row: clicking the name opens the detail panel.
    return `<div class="farm-name" data-row="${esc(row.row_key)}" role="button" tabindex="0">${esc(row.name)}${fd.charBadge(row.character_count)}</div>${row.owner_name ? `<div class="farm-owner">${esc(row.owner_name)}</div>` : ''}`;
  }
  const checkedCell = (t) => `<span class="${t.stale ? 'pg-stale' : ''}">${fmtAgo(t.checked_at)}</span>`;
  const LEVEL_RANK = { alert: 0, warning: 1, info: 2, good: 3 };
  const blockerSort = (t) => (t && t.blocker ? (LEVEL_RANK[t.blocker.level] ?? 4) : 5);

  /* ---------------- Build ---------------- */
  const CARD = {
    Building: { cls: 'pg-st-building', icon: '●', label: 'Building' },
    Helping: { cls: 'pg-st-helping', icon: '◐', label: 'Helping' },
    Waiting: { cls: 'pg-st-waiting', icon: '○', label: 'Waiting' },
    Short: { cls: 'pg-st-short', icon: '■', label: 'Short' },
    Locked: { cls: 'pg-st-locked', icon: '<i class="ti ti-lock"></i>', label: 'Locked' },
    Stuck: { cls: 'pg-st-stuck', icon: '<i class="ti ti-x"></i>', label: 'Stuck' },
    GoalReached: { cls: 'pg-st-done', icon: '<i class="ti ti-check"></i>', label: 'Goal reached' },
    Unknown: { cls: 'pg-st-waiting', icon: '○', label: 'Unknown' },
  };
  function builderLine(c) {
    const k = CARD[c.status] || CARD.Unknown;
    let text = c.text || k.label;
    if (c.status === 'Short') text = 'Not enough resources';
    if (c.status === 'Waiting' && !c.text) text = 'Nothing to do';
    let when = '';
    if (c.left_ms !== null) when = ' · ' + fmtSpan(c.left_ms);
    else if (c.idle_for_ms !== null)
      when = ` · <span class="pg-idle">done ${fmtSpan(c.idle_for_ms)} ago</span>`;
    const tip = [c.role, k.label, c.text, c.detail].filter(Boolean).join(' · ');
    return `<span class="pg-card ${k.cls}" title="${esc(tip)}"><span class="pg-ic">${k.icon}</span><span class="pg-txt">${esc(text)}${when}</span></span>`;
  }
  function chCell(b) {
    if (b.city_level === null) return dash;
    if (!b.ch_target) return `<span class="resource">${b.city_level}</span>`;
    return `<div class="pg-ch"><span><span class="resource">${b.city_level}</span><span class="pg-of"> / ${b.ch_target}</span></span>${bar(b.city_level / b.ch_target)}</div>`;
  }

  // One builder card in the detail panel.
  function builderCardDetail(c, i) {
    const k = CARD[c.status] || CARD.Unknown;
    const rows = [
      ['Goal', esc(c.role)],
      ['Status', `<span class="${k.cls}">${k.icon} ${k.label}</span>`],
      ['On', esc(c.text)],
      ['Detail', esc(c.detail)],
      [
        'Finishes',
        c.left_ms !== null
          ? `in ${fmtSpan(c.left_ms)}`
          : c.idle_for_ms !== null
            ? `<span class="pg-idle">finished ${fmtSpan(c.idle_for_ms)} ago, waiting for the bot</span>`
            : '',
      ],
    ];
    return `<div class="pg-dcard"><div class="pg-dcard-h">Builder ${i + 1}</div>${rows.map(([l, v]) => kv(l, v)).join('')}</div>`;
  }

  // Time to the next CH level or the goal (chForecast in server/api/chLevelTimes.js).
  function chTimeText({ days, basis }) {
    if (basis === 'done') return '<span class="pg-good">Done</span>';
    if (basis === 'over')
      return '<span class="dash" title="Already longer on this level than most, so no guess">Over average</span>';
    if (days === null) {
      const why = { no_goal: 'No target set', few_level_ups: 'Too few level-ups seen yet for an average' };
      return `<span class="dash" title="${why[basis]}">—</span>`;
    }
    if (basis === 'upgrading')
      return `<span title="The Chief's Hall is being upgraded: this is its real time left">${days > 0 ? fmtSpan(days * fd.DAY_MS) : 'Ready'}</span>`;
    return `<span title="From the average time other characters took">~${days < 1 ? '<1' : Math.round(days)} d</span>`;
  }

  // "Days per CH level": what the estimates are based on. Operator only: the server sends it to nobody else.
  function renderChTimes() {
    const times = state.data.ch_level_times;
    const card = document.getElementById('chTimesCard');
    card.hidden = !times || state.tab !== 'build' || state.card === 'needyou';
    if (card.hidden) return;
    const here = (level) =>
      state.data.rows.filter((r) => r.actions.build && r.build && r.build.city_level === level).length;
    document.getElementById('chTimesSub').textContent = `last ${times.days} days, all farms`;
    document.getElementById('chTimesBody').innerHTML = times.levels.length
      ? times.levels
          .map((l) => {
            const few = `<span class="dash" title="Shown from ${times.min_level_ups} level-ups on">Too few yet</span>`;
            const cells = [
              `CH ${l.level} → ${l.level + 1}`,
              l.average_days === null ? few : `${l.average_days.toFixed(1)} days`,
              l.level_ups,
              here(l.level),
            ];
            return `<div class="data-row">${cells.map((c) => `<div class="cell">${c}</div>`).join('')}</div>`;
          })
          .join('')
      : '<span class="admin-empty">No CH levels recorded yet.</span>';
  }

  const BUILD = {
    key: 'build',
    action: 'build',
    title: 'Builds',
    noun: 'build',
    columns: [
      { key: 'farm', label: 'Farm', width: 200, frozen: true },
      { key: 'ch', label: 'CH', width: 110 },
      { key: 'b1', label: 'Builder 1', width: 290 },
      { key: 'b2', label: 'Builder 2', width: 290 },
      { key: 'blocker', label: 'Blocker', width: 250 },
      { key: 'pace', label: 'Level-up pace', width: 130 },
      { key: 'eta', label: 'Next level', width: 116 },
      { key: 'lastUp', label: 'Last level-up', width: 124 },
      { key: 'checked', label: 'Checked', width: 112 },
      ...(fd.isPlayerLink ? [] : [{ key: 'profile', label: 'Profile', width: 180 }]),
      { key: 'instance', label: '#', width: 60 },
    ],
    defaultVisible: ['ch', 'b1', 'b2', 'blocker', 'pace', 'eta', 'lastUp', 'checked'],
    levelSort: 'ch',
    cell(row, key) {
      const b = row.build;
      if (!b) return key === 'b1' ? '<span class="dash">Not checked yet</span>' : dash;
      switch (key) {
        case 'ch':
          return chCell(b);
        case 'b1':
          return b.builders[0] ? builderLine(b.builders[0]) : dash;
        case 'b2':
          return b.builders[1] ? builderLine(b.builders[1]) : dash;
        case 'blocker':
          return blockerPill(b.blocker);
        case 'pace': {
          if (b.level_ups_per_day === null || b.pace_days < MIN_PACE_DAYS) return needsHistory;
          const perWeek = b.level_ups_per_day * 7;
          const early = b.pace_early
            ? ' <span class="pg-early" title="Early estimate: less than 14 days of history">*</span>'
            : '';
          return `${perWeek.toFixed(perWeek < 10 ? 1 : 0)} / wk${early}`;
        }
        case 'eta':
          return chTimeText(b.next_level);
        case 'lastUp':
          return b.last_level_up_at
            ? fmtAgo(b.last_level_up_at)
            : '<span class="dash" title="No level-up seen since tracking began (8 Dec)">—</span>';
        case 'checked':
          return checkedCell(b);
        case 'profile':
          return esc(b.profile || '—');
        default:
          return '';
      }
    },
    sort(row, key) {
      const b = row.build;
      switch (key) {
        case 'ch':
          return b ? (b.city_level ?? -1) : -2;
        case 'b1':
          return b && b.builders[0] ? b.builders[0].status : '~';
        case 'b2':
          return b && b.builders[1] ? b.builders[1].status : '~';
        case 'blocker':
          return blockerSort(b);
        case 'pace':
          return b ? (b.level_ups_per_day ?? -1) : -2;
        case 'eta':
          return b ? (b.next_level.days ?? 99999) : 100000;
        case 'lastUp':
          return b ? (b.last_level_up_at ?? -1) : -2;
        case 'checked':
          return b ? (b.checked_at ?? -1) : -2;
        case 'profile':
          return b ? b.profile || '' : '~';
        default:
          return 0;
      }
    },
    detail(row, b, detail) {
      return `
        <div class="pg-dsec">
          ${kv("Chief's Hall", b.ch_target ? `${b.city_level ?? '—'} of ${b.ch_target}` : (b.city_level ?? '—'))}
          ${kv('Build profile', fd.isPlayerLink ? '' : esc(b.profile || 'default'))}
          ${kv('Main blocker', blockerPill(b.blocker))}
          ${kv('Level-up pace', b.level_ups_per_day === null || b.pace_days < MIN_PACE_DAYS ? historyNote : `${(b.level_ups_per_day * 7).toFixed(1)} levels a week${b.pace_early ? ' (early estimate)' : ''}`)}
          ${kv('Queue locked', b.blocker && b.blocker.code === 'locked' ? esc(b.blocker.detail || '') : '')}
          ${kv('Next level', chTimeText(b.next_level))}
          ${kv(b.ch_target ? `Goal (CH ${b.ch_target})` : 'Goal', chTimeText(b.goal))}
          ${kv('Requirements met for', b.requirements_met_for ? `CH ${b.requirements_met_for}` : '')}
          ${kv('Out of speedups since', b.speedups_out_since ? fmtAgo(b.speedups_out_since) : '')}
          ${kv('Last result', esc(b.result))}
          ${kv('Checked', checkedCell(b))}
        </div>
        <div class="pg-dsec">${b.builders.map(builderCardDetail).join('') || '<p class="dash">No builder cards reported.</p>'}</div>
        <div class="pg-dsec"><div class="pg-dcard-h">CH level history</div>${sparkline(detail && detail.history.ch_level, 'CH')}</div>`;
    },
  };

  /* ---------------- Research ---------------- */
  function nowCell(r) {
    if (!r.node_key) return dash;
    const lvl =
      r.node_level !== null ? ` · lvl ${r.node_level}${r.running ? ` → ${r.node_level + 1}` : ''}` : '';
    return `${researchName(r.node_key, r.node_name)}<span class="pg-of">${lvl}</span>`;
  }
  function finishesCell(r) {
    if (r.goal_reached) return '<span class="pg-good">Done</span>';
    if (r.running)
      return r.left_ms !== null
        ? `<span class="pg-st-building">● ${fmtSpan(r.left_ms)}</span>`
        : '<span class="pg-st-building">● Running</span>';
    if (r.state === 1 && r.finish_at !== null)
      return `<span class="pg-idle">done ${fmtSpan(Date.now() - r.finish_at)} ago</span>`;
    return '<span class="pg-st-waiting">○ Idle</span>';
  }
  function pathCell(r) {
    if (!r.path_total) return dash;
    if (!r.path_known)
      return `<span title="Max levels are learned as the bot goes">${r.levels_done} levels done</span>`;
    return `<div class="pg-ch"><span>${r.path_maxed} of ${r.path_total} maxed<span class="pg-of">${r.path_known < r.path_total ? ` · ${r.path_total - r.path_known} unknown` : ''}</span></span>${bar(r.path_maxed / r.path_total)}</div>`;
  }
  // One research on the path to the goal, in the detail panel (`nodeKey`: the one running now).
  function pathStep(p, nodeKey) {
    const max =
      p.max_level !== null
        ? `${p.level} / ${p.max_level}${p.max_learning ? ' <span class="pg-note" title="Seen on one character so far">(learning)</span>' : ''}`
        : `${p.level} <span class="pg-note">· max not known yet</span>`;
    const here = p.key === nodeKey ? ' pg-here' : '';
    return `<div class="pg-path${here}"><span class="pg-path-n">${researchName(p.key, p.name)}</span><span class="pg-path-l">${max}</span>${p.max_level !== null ? bar(p.level / p.max_level, p.maxed ? 'pg-bar-done' : '') : ''}</div>`;
  }

  const RESEARCH = {
    key: 'research',
    action: 'research',
    title: 'Research',
    noun: 'research',
    columns: [
      { key: 'farm', label: 'Farm', width: 200, frozen: true },
      { key: 'goal', label: 'Goal', width: 310 },
      { key: 'now', label: 'Now', width: 260 },
      { key: 'finishes', label: 'Finishes', width: 130 },
      { key: 'blocker', label: 'Blocker', width: 290 },
      { key: 'levels7d', label: 'Levels this week', width: 140 },
      { key: 'path', label: 'Path to goal', width: 190 },
      { key: 'checked', label: 'Checked', width: 112 },
      ...(fd.isPlayerLink ? [] : [{ key: 'profile', label: 'Profile', width: 150 }]),
      { key: 'instance', label: '#', width: 60 },
    ],
    defaultVisible: ['goal', 'now', 'finishes', 'blocker', 'levels7d', 'path', 'checked', 'profile'],
    levelSort: null,
    cell(row, key) {
      const r = row.research;
      if (!r) return key === 'goal' ? '<span class="dash">Not checked yet</span>' : dash;
      switch (key) {
        case 'goal':
          return r.goal_key
            ? `${researchName(r.goal_key, r.goal_name)}${r.goal_index >= 0 ? `<span class="pg-of"> · goal ${r.goal_index + 1} of ${r.goal_count}</span>` : ''}`
            : '<span class="dash" title="No research goal set, or not reached yet">No goal</span>';
        case 'now':
          return nowCell(r);
        case 'finishes':
          return finishesCell(r);
        case 'blocker':
          return blockerPill(r.blocker);
        case 'levels7d':
          return `<span title="${r.pace_days < 7 ? 'Since tracking began (8 Dec)' : 'Last 7 days'}">+${r.levels_7d}</span>`;
        case 'path':
          return pathCell(r);
        case 'checked':
          return checkedCell(r);
        case 'profile':
          return esc(r.profile || '—');
        default:
          return '';
      }
    },
    sort(row, key) {
      const r = row.research;
      switch (key) {
        case 'goal':
          return r ? r.goal_name || r.goal_key || '~' : '~~';
        case 'now':
          return r ? r.node_name || r.node_key || '~' : '~~';
        case 'finishes':
          return r ? (r.running ? (r.left_ms ?? 0) : r.goal_reached ? -1 : 9e15) : 9e16;
        case 'blocker':
          return blockerSort(r);
        case 'levels7d':
          return r ? r.levels_7d : -1;
        case 'path':
          return r ? r.levels_done : -1;
        case 'checked':
          return r ? (r.checked_at ?? -1) : -2;
        case 'profile':
          return r ? r.profile || '' : '~';
        default:
          return 0;
      }
    },
    detail(row, r, detail) {
      const path = detail ? detail.row.research.path : [];
      const pathList = path.length
        ? path.map((p) => pathStep(p, r.node_key)).join('')
        : '<p class="dash">No path reported.</p>';
      return `
        <div class="pg-dsec">
          ${kv('Goal', r.goal_key ? `${researchName(r.goal_key, r.goal_name)}${r.goal_index >= 0 ? ` (goal ${r.goal_index + 1} of ${r.goal_count})` : ''}` : 'No goal')}
          ${kv('Research profile', fd.isPlayerLink ? '' : esc(r.profile || 'default'))}
          ${kv('Now', nowCell(r))}
          ${kv('Finishes', finishesCell(r))}
          ${kv('Main blocker', blockerPill(r.blocker))}
          ${kv('Research speed', r.levels_per_day === null || r.pace_days < MIN_PACE_DAYS ? historyNote : `${(r.levels_per_day * 7).toFixed(1)} levels a week${r.pace_early ? ' (early estimate)' : ''}`)}
          ${kv('Out of speedups since', r.speedups_out_since ? fmtAgo(r.speedups_out_since) : '')}
          ${kv('Last result', esc(r.result))}
          ${kv('Checked', checkedCell(r))}
        </div>
        <div class="pg-dsec"><div class="pg-dcard-h">Path to the goal · ${r.levels_done} levels done</div>${pathList}</div>
        <div class="pg-dsec"><div class="pg-dcard-h">Research levels over time</div>${sparkline(detail && detail.history.research_levels_done, 'Levels')}</div>`;
    },
  };

  /* ---------------- Training ---------------- */
  const TROOP_LABEL = { infantry: 'Infantry', pikemen: 'Pikemen', archer: 'Archer', porter: 'Porter' };
  function troopState(t) {
    if (t.done) return { cls: 'pg-st-done', icon: '<i class="ti ti-check"></i>', text: 'Target reached' };
    if (t.state === 5)
      return {
        cls: 'pg-st-stuck',
        icon: '<i class="ti ti-x"></i>',
        text: 'Barracks missing or not switching',
      };
    if (t.state === 2) return { cls: 'pg-st-short', icon: '■', text: 'Not enough resources' };
    if (t.state === 0) return { cls: 'pg-st-waiting', icon: '○', text: 'Ordered, not visited yet' };
    if (t.running) return { cls: 'pg-st-building', icon: '●', text: `Training · ${fmtSpan(t.left_ms)} left` };
    return { cls: 'pg-idle', icon: '○', text: 'Batch done, waiting for the bot' };
  }
  function troopCell(t) {
    if (!t) return dash;
    const s = troopState(t);
    const batch = t.batch_size ? `${t.batch_size} per ${t.batch_minutes} min` : '';
    const tip = [TROOP_LABEL[t.troop], s.text, batch, t.result].filter(Boolean).join(' · ');
    return `<div class="pg-troop" title="${esc(tip)}"><span><span class="${s.cls} pg-ic">${s.icon}</span> <span class="resource">${fmtK(t.trained)}</span><span class="pg-of"> / ${fmtK(t.target)}</span></span>${bar(t.pct, t.done ? 'pg-bar-done' : '')}</div>`;
  }
  // One troop's card in the detail panel.
  function troopCardDetail(t, detail) {
    const s = troopState(t);
    const hist = detail && detail.history.trained[t.troop];
    const rate =
      t.real_per_day === null || t.pace_days < MIN_PACE_DAYS ? historyNote : `${fmtK(t.real_per_day)} a day`;
    return `<div class="pg-dcard"><div class="pg-dcard-h">${TROOP_LABEL[t.troop] || esc(t.troop)} · tier ${t.tier ?? '—'}</div>
          ${kv('Trained', `<span class="resource">${t.trained.toLocaleString()}</span> of ${t.target !== null ? t.target.toLocaleString() : '—'} (${pct(t.pct)})`)}
          ${kv('Now', `<span class="${s.cls}">${s.icon} ${esc(s.text)}</span>`)}
          ${kv('Batch', t.batch_size ? `${t.batch_size} per ${t.batch_minutes} min` : '')}
          ${kv('Best possible', t.best_per_day ? `${fmtK(t.best_per_day)} a day (barracks never idle)` : '')}
          ${kv('Real rate', rate)}
          ${kv('Queue use', t.queue_use !== null && t.pace_days >= MIN_PACE_DAYS ? pct(t.queue_use) : '')}
          ${kv('ETA', etaText(t.eta, t.done))}
          ${kv('Last result', esc(t.result))}
          ${hist && hist.length > 1 ? sparkline(hist, 'Trained') : ''}</div>`;
  }
  const troopOf = (row, name) => (row.training ? row.training.troops.find((t) => t.troop === name) : null);
  const TRAINING = {
    key: 'training',
    action: 'train',
    title: 'Training',
    noun: 'training',
    columns: [
      { key: 'farm', label: 'Farm', width: 200, frozen: true },
      { key: 'infantry', label: 'Infantry', width: 150 },
      { key: 'pikemen', label: 'Pikemen', width: 150 },
      { key: 'archer', label: 'Archer', width: 150 },
      { key: 'porter', label: 'Porter', width: 150 },
      { key: 'queueUse', label: 'Queue use', width: 116 },
      { key: 'blocker', label: 'Blocker', width: 290 },
      { key: 'trained7d', label: 'Trained this week', width: 150 },
      { key: 'checked', label: 'Checked', width: 112 },
      { key: 'instance', label: '#', width: 60 },
    ],
    defaultVisible: [
      'infantry',
      'pikemen',
      'archer',
      'porter',
      'queueUse',
      'blocker',
      'trained7d',
      'checked',
    ],
    levelSort: null,
    cell(row, key) {
      const tr = row.training;
      if (!tr) return key === 'infantry' ? '<span class="dash">Not checked yet</span>' : dash;
      switch (key) {
        case 'infantry':
        case 'pikemen':
        case 'archer':
        case 'porter':
          return troopCell(troopOf(row, key));
        case 'queueUse': {
          const ready = tr.troops.some((t) => t.pace_days >= MIN_PACE_DAYS);
          return ready && tr.queue_use !== null
            ? `<span title="Share of the day the barracks are training">${pct(tr.queue_use)}</span>`
            : needsHistory;
        }
        case 'blocker':
          return blockerPill(tr.blocker);
        case 'trained7d':
          return `<span title="${tr.troops.every((t) => t.pace_days < 7) ? 'Since tracking began (8 Dec)' : 'Last 7 days'}">+${fmtK(tr.trained_7d)}</span>`;
        case 'checked':
          return checkedCell(tr);
        default:
          return '';
      }
    },
    sort(row, key) {
      const tr = row.training;
      switch (key) {
        case 'infantry':
        case 'pikemen':
        case 'archer':
        case 'porter': {
          const t = troopOf(row, key);
          return t ? (t.pct ?? 0) : -1;
        }
        case 'queueUse':
          return tr ? (tr.queue_use ?? -1) : -2;
        case 'blocker':
          return blockerSort(tr);
        case 'trained7d':
          return tr ? tr.trained_7d : -1;
        case 'checked':
          return tr ? (tr.checked_at ?? -1) : -2;
        default:
          return 0;
      }
    },
    detail(row, tr, detail) {
      const card = (t) => troopCardDetail(t, detail);
      return `
        <div class="pg-dsec">
          ${kv('Main blocker', blockerPill(tr.blocker))}
          ${kv('Queue use', tr.queue_use !== null && tr.troops.some((t) => t.pace_days >= MIN_PACE_DAYS) ? `${pct(tr.queue_use)} <span class="pg-note">of the day the barracks are training</span>` : historyNote)}
          ${kv('Trained this week', '+' + tr.trained_7d.toLocaleString())}
          ${kv('Checked', checkedCell(tr))}
        </div>
        <div class="pg-dsec">${tr.troops.map(card).join('')}</div>`;
    },
  };

  const TAB = { build: BUILD, research: RESEARCH, training: TRAINING };

  /* ---------------- detail helpers ---------------- */
  const historyNote = `— <span class="pg-note">(needs ${MIN_PACE_DAYS} days of history)</span>`;
  function kv(l, v) {
    return v === null || v === undefined || v === ''
      ? ''
      : `<div class="pg-kv"><span>${l}</span><span>${v}</span></div>`;
  }
  function sparkline(points, label) {
    if (!points || points.length < 2)
      return '<p class="dash pg-note">The line appears once the number changes (tracking began 8 Dec).</p>';
    const now = Date.now();
    const vals = points.map((p) => p.value);
    const min = Math.min(...vals),
      max = Math.max(...vals);
    const x0 = points[0].at;
    const X = (t) => ((t - x0) / Math.max(1, now - x0)) * 300;
    const Y = (v) => 50 - ((v - min) / Math.max(1, max - min)) * 46;
    let d = '';
    points.forEach((p, i) => {
      d += i
        ? ` H${X(p.at).toFixed(1)} V${Y(p.value).toFixed(1)}`
        : `M${X(p.at).toFixed(1)} ${Y(p.value).toFixed(1)}`;
    });
    d += ' H300';
    return `<svg class="pg-spark" viewBox="0 0 300 54" preserveAspectRatio="none"><path d="${d}" fill="none" stroke="var(--status-running)" stroke-width="2"/></svg><p class="pg-note">${label} ${fmtK(vals[0])} → ${fmtK(vals[vals.length - 1])} since ${new Date(x0).toLocaleDateString()}</p>`;
  }

  /* ---------------- tables ---------------- */
  // The summary cards' filters (same rules as the counts on the cards).
  const isAlert = (r, tab) =>
    !!(r.actions[tab.action] && r[tab.key] && r[tab.key].blocker && r[tab.key].blocker.level === 'alert');
  // Idle for this reason: 'waiting' for the bot's next visit, or 'blocked' (progressCalc.js).
  function isIdle(r, tab, reason) {
    const t = r[tab.key];
    if (!t || t.stale || !r.actions[tab.action]) return false;
    if (tab.key === 'build') return t.idle_builders[reason] > 0;
    if (tab.key === 'research') return t.idle_reason === reason;
    return t.idle_troops[reason] > 0;
  }
  const isGoal = (r, tab) => !!(r.actions[tab.action] && r[tab.key] && r[tab.key].goal_reached);
  const CARD_FILTER = {
    needyou: isAlert,
    waiting: (r, tab) => isIdle(r, tab, 'waiting'),
    blocked: (r, tab) => isIdle(r, tab, 'blocked'),
    goal: isGoal,
  };
  const CARD_NAMES = { waiting: 'Waiting for the bot', blocked: 'Blocked', goal: 'Reached goal' };

  function visibleRows(tab) {
    if (!state.data) return [];
    const o = state.opts;
    const cardFilter = state.card && CARD_FILTER[state.card];
    return state.data.rows.filter((r) => {
      if (cardFilter && !cardFilter(r, tab)) return false;
      if (!o.showOff && !r.actions[tab.action]) return false;
      const t = r[tab.key];
      if (o.hideFinished && t && t.goal_reached) return false;
      if (
        o.blockedOnly &&
        !(t && t.blocker && (t.blocker.level === 'alert' || t.blocker.level === 'warning'))
      )
        return false;
      return true;
    });
  }

  // The Farm and # columns are the same on every tab; the rest is the tab's own.
  function tableCell(tab, row, key) {
    if (key === 'farm') return farmCell(row);
    if (key === 'instance') return row.instance_id === null ? dash : row.instance_id;
    return tab.cell(row, key);
  }
  function tableSortValue(tab, row, key) {
    if (key === 'farm') return row.name.toLowerCase();
    if (key === 'instance') return row.instance_id ?? 999999;
    return tab.sort(row, key);
  }

  const tables = {};
  function tableFor(tab) {
    if (tables[tab.key]) return tables[tab.key];
    const id = (p) => document.getElementById(`${p}-${tab.key}`);
    const table = fd.makeTable({
      id: 'progress-' + tab.key,
      headerEl: id('pgHeaderRow'),
      bodyEl: id('pgBodyRows'),
      colsBtnEl: id('pgColsBtn'),
      colsPanelEl: id('pgColsPanel'),
      colsListEl: id('pgColsList'),
      colsSelectAllEl: id('pgColsSelectAll'),
      colsDeselectAllEl: id('pgColsDeselectAll'),
      colsResetEl: id('pgColsReset'),
      columns: tab.columns,
      defaultVisible: tab.defaultVisible,
      getData: () => visibleRows(tab).map((r) => Object.assign({ _status: rowStatus(r[tab.key]) }, r)),
      cellRenderer: (row, key) => tableCell(tab, row, key),
      sortValueFn: (row, key) => tableSortValue(tab, row, key),
      rowStatusKey: '_status',
      defaultSort: 'instance',
      onSort: (key, dir) => followSort(tab, key, dir),
    });
    tables[tab.key] = table;
    if (table.restoredSort) followSort(tab, table.restoredSort.key, table.restoredSort.dir);
    else if (state.opts.sortByLevel && tab.levelSort) table.setSort(tab.levelSort, -1);
    return table;
  }
  // The table's own sort decides; the "Sort by level" chip only says whether it is that one. So
  // the two can't disagree, also after a refresh.
  function followSort(tab, key, dir) {
    if (!tab.levelSort) return;
    state.opts.sortByLevel = key === tab.levelSort && dir === -1;
    fd.writeStored(OPTS_KEY, state.opts);
    sortChip().classList.toggle('on', state.opts.sortByLevel);
  }
  const sortChip = () => document.querySelector('#pgOptions [data-opt="sortByLevel"]');

  /* ---------------- summary cards ---------------- */
  function renderSummary() {
    const s = state.data.summary;
    const card = (lbl, big, sub, extra = '') =>
      `<div class="res-card pg-sum${extra}"><p class="lbl">${lbl}</p><p class="gross">${big}</p><p class="after">${sub}</p></div>`;
    const alerts = (tab) =>
      state.data.rows.filter(
        (r) => r.actions[TAB[tab].action] && r[tab] && r[tab].blocker && r[tab].blocker.level === 'alert',
      ).length;
    const needSub = s.need_you
      ? `build ${alerts('build')} · research ${alerts('research')} · training ${alerts('training')}`
      : 'nothing needs a person';
    // Clickable cards filter the table; clicking the same card again clears it.
    const click = (id, tip) =>
      ` pg-click${state.card === id ? ' on' : ''}" data-card="${id}" title="${state.card === id ? 'Click again to show everything' : tip}`;
    const idleCard = (reason, tip) =>
      card(
        CARD_NAMES[reason],
        `${s[reason].builders}<span class="pg-unit"> builders</span>`,
        `research ${s[reason].research} · barracks ${s[reason].troops}`,
        click(reason, `${tip} Click to show only these characters (${TAB[state.tab].noun})`),
      );
    document.getElementById('pgSummary').innerHTML = [
      card(
        'Need you',
        `<span class="${s.need_you ? 'pg-bad' : 'pg-good'}">${s.need_you}</span><span class="pg-unit"> characters</span>`,
        needSub,
        click('needyou', 'Show everything that needs you: build, research and training together'),
      ),
      idleCard('waiting', "Idle until the bot's next visit: finished, or not started yet."),
      idleCard(
        'blocked',
        "Idle, and a visit alone won't fix it: not enough resources, a requirement, or a problem.",
      ),
      card(
        'Reached goal',
        `${s.reached_goal.build}<span class="pg-unit"> builds</span>`,
        `research ${s.reached_goal.research} · training ${s.reached_goal.training}`,
        click('goal', `Show only characters that reached their ${TAB[state.tab].noun} goal`),
      ),
      card(
        'Moving this week',
        `+${s.moving_7d.ch_levels}<span class="pg-unit"> CH levels</span>`,
        `research +${s.moving_7d.research_levels} · troops +${fmtK(s.moving_7d.troops_trained)}`,
      ),
    ].join('');
  }

  // Tabs, sections, title and option chips for the current view.
  function renderControls(tab, all) {
    document
      .querySelectorAll('#pgTabs .chip')
      .forEach((c) => c.classList.toggle('on', !all && c.dataset.tab === state.tab));
    document.querySelectorAll('[data-tab-part]').forEach((el) => {
      const show = all ? !el.classList.contains('cols-wrap') : el.dataset.tabPart === state.tab;
      el.hidden = !show;
    });
    document.querySelectorAll('[data-section]').forEach((el) => el.classList.toggle('shown', all));
    document.getElementById('pgTitle').textContent = all ? 'Needs you' : tab.title;
    sortChip().hidden = !(!all && tab.levelSort);
    document
      .querySelectorAll('#pgOptions .chip')
      .forEach((c) => c.classList.toggle('on', !!state.opts[c.dataset.opt]));
  }

  // The Need you card's view: all three tables, each with its own count.
  function renderAllTables() {
    let total = 0;
    for (const t of TABS.map((k) => TAB[k])) {
      tableFor(t).render();
      const n = visibleRows(t).length;
      total += n;
      document.getElementById(`pgSectionN-${t.key}`).textContent = n ? `· ${n}` : '· nothing needs you here';
      document.querySelector(`[data-tab-part="${t.key}"].table-scroll`).hidden = !n;
    }
    document.getElementById('pgCount').textContent = total
      ? 'Click the Need you card again to show everything.'
      : 'Nothing needs you right now. Click the card again to show everything.';
  }

  function render() {
    const tab = TAB[state.tab];
    const all = state.card === 'needyou'; // all three tables on one page
    tableFor(tab); // first: its saved sort sets the "Sort by level" chip
    renderSummary();
    renderControls(tab, all);
    renderChTimes();
    if (all) renderAllTables();
    else renderOneTable(tab);
  }

  function renderOneTable(tab) {
    tableFor(tab).render();
    const shown = visibleRows(tab).length;
    const off = state.data.rows.filter((r) => !r.actions[tab.action]).length;
    const cardNote = state.card
      ? ` · filtered by the ${CARD_NAMES[state.card]} card (click it again to clear)`
      : '';
    document.getElementById('pgCount').textContent =
      `${shown} character${shown === 1 ? '' : 's'} shown` +
      (!state.opts.showOff && off ? ` · ${off} with ${tab.noun} off hidden` : '') +
      cardNote;
  }

  fd.livePage(
    'progress',
    (get) => get('/api/progress' + fd.filterQuery()),
    (data) => {
      state.data = data;
      render();
    },
  );

  /* ---------------- tabs and options ---------------- */
  document.getElementById('pgTabs').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-tab]');
    if (!chip || !state.data) return;
    state.tab = chip.dataset.tab;
    if (state.card === 'needyou') state.card = null; // a tab click leaves the all-tables view
    fd.writeText(TAB_KEY, state.tab);
    closeDrawer();
    render();
  });
  document.getElementById('pgOptions').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-opt]');
    if (!chip || !state.data) return;
    const k = chip.dataset.opt;
    state.opts[k] = !state.opts[k];
    fd.writeStored(OPTS_KEY, state.opts);
    const tab = TAB[state.tab];
    if (k === 'sortByLevel' && tab.levelSort) {
      tableFor(tab).setSort(
        state.opts.sortByLevel ? tab.levelSort : 'instance',
        state.opts.sortByLevel ? -1 : 1,
      );
    }
    render();
  });
  document.getElementById('pgSummary').addEventListener('click', (e) => {
    const cardEl = e.target.closest('[data-card]');
    if (!cardEl || !state.data) return;
    state.card = state.card === cardEl.dataset.card ? null : cardEl.dataset.card;
    closeDrawer();
    render();
  });

  /* ---------------- detail panel ---------------- */
  const drawer = document.getElementById('pgDrawer');
  function closeDrawer() {
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    state.openRow = null;
  }
  document.getElementById('pgDrawerClose').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeDrawer();
  });

  // "Builds · Tadpole 27+Tadpole 37 · Owner · #12": the parts that are known.
  function drawerSubtitle(row, tab) {
    return [
      tab.title,
      row.character_count > 1 ? row.farm_name : null,
      row.owner_name,
      row.instance_id !== null ? '#' + row.instance_id : null,
    ]
      .filter(Boolean)
      .join(' · ');
  }

  async function openDrawer(rowKey, tabKey) {
    const tab = TAB[tabKey] || TAB[state.tab];
    state.openRow = rowKey + tab.key;
    const row = state.data.rows.find((r) => r.row_key === rowKey);
    if (!row) return;
    document.getElementById('pgDrawerTitle').textContent = row.name;
    document.getElementById('pgDrawerSub').textContent = drawerSubtitle(row, tab);
    const body = document.getElementById('pgDrawerBody');
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    const t = row[tab.key];
    if (!t) {
      body.innerHTML = `<p class="dash">${row.actions[tab.action] ? `The bot hasn't reported ${tab.noun} for this character yet.` : `${tab.title} is switched off for this farm.`}</p>`;
      return;
    }
    body.innerHTML = '<p class="dash">Loading…</p>';
    let detail = null;
    try {
      detail = await fd.api('/api/progress/row/' + encodeURIComponent(rowKey));
    } catch {
      /* the list data is enough */
    }
    if (state.openRow !== rowKey + tab.key) return;
    body.innerHTML = tab.detail(row, t, detail);
  }

  document.querySelectorAll('.pg-body').forEach((el) =>
    el.addEventListener('click', (e) => {
      const rowEl = e.target.closest('.data-row');
      const nameEl = rowEl && rowEl.querySelector('[data-row]');
      if (nameEl) openDrawer(nameEl.dataset.row, el.id.replace('pgBodyRows-', ''));
    }),
  );
})();
