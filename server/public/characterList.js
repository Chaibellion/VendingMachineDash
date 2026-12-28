'use strict';

// The "Characters" card on the Bot & alerts page (admin only). Reads GET /api/characters
// (server/api/charactersRoutes.js). Loaded after pages.js.
(function () {
  const fd = window.fd;
  const { esc, DASH } = fd;
  const $ = (id) => document.getElementById(id);
  let characters = [];

  function when(ms) {
    if (ms == null) return DASH;
    return `<span title="${esc(new Date(ms).toLocaleString())}">${fd.fmtDaysAgo(ms)}</span>`;
  }

  const cell = (html, title = '') =>
    `<div class="cell"${title ? ` title="${esc(title)}"` : ''}>${html}</div>`;

  function row(c) {
    const id = c.game_id ? esc(c.game_id) : '<span class="dash">Not read yet</span>';
    return `<div class="data-row">${cell(esc(c.farm_name), c.farm_name)}${cell(esc(c.name), c.name)}${cell(id)}${cell(when(c.last_read_at))}${cell(when(c.last_seen_at))}</div>`;
  }

  function render() {
    const find = $('charactersFind').value.trim().toLowerCase();
    const shown = characters.filter((c) =>
      [c.farm_name, c.name, c.game_id].some((v) => v && v.toLowerCase().includes(find)),
    );
    const n = characters.length;
    $('charactersSub').textContent = find ? `${shown.length} of ${n}` : String(n);
    $('charactersBody').innerHTML = shown.length
      ? shown.map(row).join('')
      : `<span class="admin-empty">${n ? 'No match.' : 'No characters yet: they appear once the bot has played a farm.'}</span>`;
  }

  async function load() {
    try {
      characters = (await fd.api('/api/characters')).characters;
      render();
    } catch {
      $('charactersSub').textContent = '';
      $('charactersBody').innerHTML = '<span class="admin-empty">Could not load the list.</span>';
    }
  }

  $('charactersFind').addEventListener('input', render);

  fd.addPageLoader('bot', load);
})();
