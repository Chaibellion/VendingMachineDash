'use strict';

// The "Bot messages we don't recognise" card on the Bot & alerts page (admin only). Reads
// GET /api/unrecognised (server/api/unrecognisedRoutes.js). Loaded after pages.js.
(function () {
  const fd = window.fd;
  const esc = fd.esc;
  const $ = (id) => document.getElementById(id);
  let messages = [];

  const cell = (label, value, title = '') =>
    `<span class="bm-cell"${title ? ` title="${esc(title)}"` : ''}><span class="bm-lbl">${label}</span>${esc(value)}</span>`;

  function row(m) {
    const kind = m.kind === 'farm' ? 'Not filed' : m.level === 'ERROR' ? 'Error' : 'Warning';
    const when = (ms) => new Date(ms).toLocaleString();
    return `<div class="bm-row">
      <div class="bm-text"><span class="bm-kind">${kind}</span> ${esc(m.pattern)}<div class="bm-example" title="${esc(m.example)}">Newest: ${esc(m.example)}</div></div>
      <div class="bm-facts">
        ${cell('Seen', Number(m.count).toLocaleString() + '×')}
        ${cell('Bot', m.bot_version || '—')}
        ${cell('First', fd.fmtDaysAgo(m.first_seen), when(m.first_seen))}
        ${cell('Last', fd.fmtDaysAgo(m.last_seen), when(m.last_seen))}
      </div>
      <button class="admin-btn" data-dismiss="${m.id}">Dismiss</button>
    </div>`;
  }

  function render() {
    const n = messages.length;
    $('botNavCount').hidden = !n;
    $('botNavCount').textContent = n;
    $('botNavCount').title = `${n} bot message${n === 1 ? '' : 's'} to check`;
    $('botMessagesSub').textContent = n ? `${n} message${n === 1 ? '' : 's'}` : 'none';
    $('botMessagesList').innerHTML = n
      ? messages.map(row).join('')
      : '<span class="admin-empty">Nothing here: every warning the bot wrote was recognised.</span>';
  }

  async function load() {
    try {
      messages = (await fd.api('/api/unrecognised')).messages;
      render();
    } catch {
      $('botMessagesSub').textContent = '';
      $('botMessagesList').innerHTML = '<span class="admin-empty">Could not load the list.</span>';
    }
  }

  $('botMessagesList').addEventListener('click', async (e) => {
    const button = e.target.closest('[data-dismiss]');
    if (!button) return;
    button.disabled = true;
    // Already dismissed in another window: the reload shows that too. fd.api reports other errors.
    await fd.api(`/api/unrecognised/${button.dataset.dismiss}/dismiss`, { method: 'POST' }).catch(() => {});
    await load();
  });

  fd.addPageLoader('bot', load);
  fd.atSignIn.push(load); // the number in the menu shows on every page
})();
