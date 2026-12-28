'use strict';

// The "Alert settings" card on the Bot & alerts page (admin only): one number per setting. Reads and saves
// /api/settings (server/api/settingsRoutes.js). Loaded after pages.js.
(function () {
  const fd = window.fd;
  const esc = fd.esc;
  const list = document.getElementById('settingsList');

  function row(s) {
    const id = `setting-${esc(s.key)}`;
    return `<form class="setting-row" data-key="${esc(s.key)}">
      <div class="bulk-field"><label for="${id}">${esc(s.label)}</label>
        <input type="number" id="${id}" value="${s.value}" min="${s.min}" max="${s.max}" step="1" required /></div>
      <span class="bulk-result">${esc(s.unit)} (normally ${s.default})</span>
      <button class="admin-btn primary" type="submit">Save</button>
      <span class="bulk-result" data-saved role="status"></span>
    </form>`;
  }

  async function load() {
    try {
      list.innerHTML = (await fd.api('/api/settings')).settings.map(row).join('');
    } catch {
      list.innerHTML = '<span class="admin-empty">Could not load the settings.</span>';
    }
  }

  list.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target.closest('[data-key]');
    const saved = form.querySelector('[data-saved]');
    saved.textContent = '';
    try {
      await fd.api(`/api/settings/${form.dataset.key}`, {
        method: 'PUT',
        body: JSON.stringify({ value: Number(form.querySelector('input').value) }),
      });
      saved.textContent = 'Saved';
    } catch (err) {
      saved.textContent = `Not saved: ${err.message}`;
    }
  });

  fd.addPageLoader('bot', load);
})();
