'use strict';

// The Themes card on the Themes page (admin only): the list of themes (default, hide, show, edit,
// delete) and the editor. Which colours exist and how shades are worked out: themes.js. Showing a
// theme and the theme menu: app.js (fd.themes). The colour wheel: colorPicker.js.

(function () {
  const fd = window.fd;
  const { BUILT_IN_THEMES, MAIN_COLORS, DERIVED_COLORS, COLOR_LABELS, COLOR_KEYS } = window.fdThemes;
  const { normalizeHex, deriveColor, deriveColors } = window.fdThemes;
  const picker = window.fdColorPicker;
  const MAIN_KEYS = Object.keys(MAIN_COLORS);
  const MAX_NAME = 30;

  const card = document.getElementById('themesCard');
  const listEl = document.getElementById('themesList');
  const startEl = document.getElementById('themeStart');
  const startFrom = document.getElementById('themeStartFrom');
  const editorEl = document.getElementById('themeEditor');
  const bodyEl = document.getElementById('themesBody');
  const problemEl = document.getElementById('themesProblem');

  let confirmDelete = null; // id of the theme whose Delete was clicked once
  // The theme being edited: { id (null = new), base, name, colors, manual: Set, invalid: Set, tab,
  // changed (something would be lost without saving) }
  let draft = null;

  /* ---------------- the list ---------------- */
  function themeRow(t) {
    const id = fd.esc(t.id);
    const hidden = fd.themes.isHidden(t.id);
    const isDefault = fd.themes.isDefault(t.id);
    const tag =
      (t.custom ? 'Custom' : 'Built-in') + (hidden ? ' · hidden' : '') + (isDefault ? ' · default' : '');
    const off = (when, why) => (when ? ` disabled title="${why}"` : '');
    const star = `<button class="th-star${isDefault ? ' on' : ''}" data-th="default" data-id="${id}" aria-pressed="${isDefault}" aria-label="Make ${fd.esc(t.name)} the default"${off(hidden, 'Show it first') || ` title="${isDefault ? 'Everyone starts with this theme' : 'Make this the default for everyone'}"`}>${isDefault ? '★' : '☆'}</button>`;
    const buttons =
      confirmDelete === t.id
        ? `<span class="th-ask">Delete for everyone?</span><button class="admin-btn danger" data-th="delete" data-id="${id}">Delete</button><button class="admin-btn" data-th="keep">Cancel</button>`
        : `<button class="admin-btn" data-th="hide" data-id="${id}"${off(isDefault, 'Star another theme first')}>${hidden ? 'Show' : 'Hide'}</button>` +
          `<button class="admin-btn" data-th="edit" data-id="${id}"${t.custom ? '' : ' title="Opens as a new custom theme"'}>${t.custom ? 'Edit' : 'Edit a copy'}</button>` +
          (t.custom
            ? `<button class="admin-btn danger" data-th="ask" data-id="${id}"${off(isDefault, 'Star another theme first')}>Delete</button>`
            : '');
    return `<div class="th-row${hidden ? ' off' : ''}">${star}<span class="th-sw" style="background:${t.swatch}"></span><span class="th-name">${fd.esc(t.name)}</span><span class="th-tag">${tag}</span><span class="row-actions">${buttons}</span></div>`;
  }
  function renderList() {
    const themes = fd.themes.all();
    listEl.innerHTML = themes.map(themeRow).join('');
    const chosen = startFrom.value;
    startFrom.innerHTML = themes
      .map((t) => `<option value="${fd.esc(t.id)}">${fd.esc(t.name)}</option>`)
      .join('');
    startFrom.value = themes.some((t) => t.id === chosen) ? chosen : themes[0].id;
  }

  /* ---------------- the editor ---------------- */
  // "Forest copy", or "Forest copy 2" when there is one already.
  function copyName(name) {
    const taken = new Set(fd.themes.all().map((t) => t.name.toLowerCase()));
    for (let n = 1; ; n++) {
      const end = n === 1 ? ' copy' : ` copy ${n}`;
      const candidate = name.slice(0, MAX_NAME - end.length) + end;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }
  function open(theme, asCopy) {
    if (draft && draft.changed) {
      showError('Save or cancel this theme first.');
      editorEl.scrollIntoView({ block: 'nearest' });
      return;
    }
    draft = {
      id: asCopy ? null : theme.id,
      base: theme.base || theme.id,
      name: asCopy ? copyName(theme.name) : theme.name,
      colors: fd.themes.colorsOf(theme),
      manual: new Set(theme.manual || []),
      invalid: new Set(),
      tab: 'main',
      changed: false,
    };
    startEl.classList.remove('on');
    renderEditor();
    preview();
  }
  function close() {
    picker.close();
    draft = null;
    editorEl.hidden = true;
    editorEl.innerHTML = '';
    fd.themes.endPreview();
  }
  function showError(message) {
    document.getElementById('themeError').textContent = message;
  }
  function preview() {
    if (draft) fd.themes.preview(draft);
  }

  function colorField(key) {
    const label = fd.esc(COLOR_LABELS[key]);
    return `<div class="th-field" data-field="${key}"><button type="button" class="th-pick" data-pick="${key}" aria-label="Pick ${label}" aria-expanded="false"></button><label><span class="th-label">${label}</span><input type="text" data-hex="${key}" maxlength="7" spellcheck="false" /></label>${MAIN_COLORS[key] ? '' : `<button class="admin-btn th-reset" data-th="reset" data-key="${key}" title="Set by hand. Click to undo.">Reset</button>`}</div>`;
  }
  function renderEditor() {
    picker.close();
    const all = draft.tab === 'all';
    const tab = (id, text) =>
      `<button class="chip${draft.tab === id ? ' on' : ''}" data-th="tab" data-tab="${id}">${text}</button>`;
    editorEl.innerHTML =
      `<div class="th-head"><div class="bulk-field"><label for="themeName">${draft.id ? 'Edit theme' : 'New theme'}</label><input type="text" id="themeName" maxlength="${MAX_NAME}" placeholder="Name…" /></div>` +
      `<div class="chip-row">${tab('main', 'Main colours')}${tab('all', 'Advanced')}</div></div>` +
      `<p class="th-hint">${all ? 'All 33 colours. One you change here stays as typed until you reset it.' : 'The other shades are worked out from these 8.'}</p>` +
      `<div class="th-grid">${(all ? COLOR_KEYS : MAIN_KEYS).map(colorField).join('')}</div>` +
      '<p class="th-error" id="themeError" role="alert"></p>' +
      '<div class="row-actions"><button class="admin-btn primary" data-th="save">Save</button><button class="admin-btn" data-th="cancel">Cancel</button></div>';
    editorEl.hidden = false;
    document.getElementById('themeName').value = draft.name;
    syncFields();
  }
  // Puts the draft's colours in the fields, except the one being typed in.
  function syncFields(typing = null) {
    editorEl.querySelectorAll('[data-field]').forEach((el) => {
      const key = el.dataset.field;
      const hex = el.querySelector('[data-hex]');
      el.querySelector('[data-pick]').style.background = draft.colors[key];
      if (hex !== typing && !draft.invalid.has(key)) hex.value = draft.colors[key];
      el.classList.toggle('bad', draft.invalid.has(key));
      const reset = el.querySelector('.th-reset');
      if (reset) reset.hidden = !draft.manual.has(key);
    });
  }
  function setColor(key, value, typing) {
    draft.changed = true;
    const hex = normalizeHex(value);
    if (hex) {
      draft.invalid.delete(key);
      draft.colors[key] = hex;
      if (MAIN_COLORS[key]) draft.colors = deriveColors(draft.colors, key, draft.manual);
      else draft.manual.add(key);
      preview();
    } else {
      draft.invalid.add(key); // half-typed: the last good colour stays in use
    }
    syncFields(typing);
  }
  function resetColor(key) {
    draft.changed = true;
    draft.manual.delete(key);
    draft.invalid.delete(key);
    draft.colors[key] = DERIVED_COLORS[key]
      ? deriveColor(key, draft.colors)
      : fd.themes.colorsOf(BUILT_IN_THEMES.find((t) => t.id === draft.base))[key];
    preview();
    syncFields();
  }

  async function save() {
    if (draft.invalid.size) {
      const names = [...draft.invalid].map((key) => COLOR_LABELS[key]).join(', ');
      showError(`Not a colour like #1a2b3c: ${names}`);
      return;
    }
    const { id, name, base, colors, manual } = draft;
    const saving = draft;
    let state;
    try {
      state = await fd.api('/api/themes' + (id ? '/' + encodeURIComponent(id) : ''), {
        method: id ? 'PUT' : 'POST',
        body: JSON.stringify({ name, base, colors, manual: [...manual] }),
      });
    } catch (err) {
      showError(`Couldn't save: ${err.message}`);
      return;
    }
    fd.themes.setLists(state);
    // Saved: keep looking at it, unless it is hidden or the editor has moved on meanwhile.
    if (draft === saving) {
      if (!fd.themes.isHidden(state.id)) fd.themes.pick(state.id);
      close();
    }
    renderList();
  }

  /* ---------------- clicks and typing ---------------- */
  // Default, hide, show and delete: the answer is the new state of both lists.
  function change(path, opts, what) {
    return fd
      .api('/api/themes/' + path, opts)
      .then((state) => {
        fd.themes.setLists(state);
        renderList();
        preview(); // setLists shows the chosen theme again
      })
      .catch(fd.failed(what));
  }
  const actions = {
    new: () => startEl.classList.toggle('on'),
    start: () => open(fd.themes.find(startFrom.value), true),
    'start-cancel': () => startEl.classList.remove('on'),
    edit: ({ id }) => {
      const theme = fd.themes.find(id);
      open(theme, !theme.custom);
    },
    hide: ({ id }) =>
      change(
        encodeURIComponent(id) + '/hidden',
        { method: 'PATCH', body: JSON.stringify({ hidden: !fd.themes.isHidden(id) }) },
        'change the theme',
      ),
    default: ({ id }) =>
      change(encodeURIComponent(id) + '/default', { method: 'PUT' }, 'change the default theme'),
    ask: ({ id }) => {
      confirmDelete = id;
      renderList();
    },
    keep: () => {
      confirmDelete = null;
      renderList();
    },
    delete: ({ id }) => {
      confirmDelete = null;
      if (draft && draft.id === id) close();
      change(encodeURIComponent(id), { method: 'DELETE' }, 'delete the theme');
    },
    tab: ({ tab }) => {
      draft.tab = tab;
      renderEditor();
    },
    reset: ({ key }) => resetColor(key),
    save,
    cancel: close,
    retry: load,
    repair,
  };
  card.addEventListener('click', (e) => {
    const b = e.target.closest('[data-th]');
    if (b && !b.hasAttribute('disabled')) actions[b.dataset.th](b.dataset);
  });
  editorEl.addEventListener('click', (e) => {
    const button = e.target.closest('[data-pick]');
    if (!button) return;
    const key = button.dataset.pick;
    picker.open({
      button,
      label: COLOR_LABELS[key],
      value: draft.colors[key],
      onInput: (hex) => setColor(key, hex),
    });
  });
  editorEl.addEventListener('input', (e) => {
    const el = e.target;
    if (el.id === 'themeName') {
      draft.name = el.value;
      draft.changed = true;
    } else if (el.dataset.hex) setColor(el.dataset.hex, el.value, el);
  });

  // Going to another page shows the chosen theme again; coming back, the draft.
  window.addEventListener('hashchange', () => {
    if (!draft || /^#\/themes\b/.test(window.location.hash)) return;
    picker.close();
    fd.themes.endPreview();
  });
  // Refreshing or closing the tab would lose the draft: the browser then asks first.
  window.addEventListener('beforeunload', (e) => {
    if (draft && draft.changed) e.preventDefault();
  });

  /* ---------------- loading ---------------- */
  // Why the themes can't be shown, with a button that helps; null when all is well.
  function showProblem(problem) {
    problemEl.hidden = !problem;
    bodyEl.hidden = !!problem;
    if (!problem) return;
    problemEl.innerHTML = `<p>${fd.esc(problem.text)}</p><button class="admin-btn primary" data-th="${problem.action}">${problem.button}</button>`;
  }
  // The themes never stop the rest of the page: a problem with them shows in their own card.
  async function load() {
    let lists;
    try {
      lists = await fd.themes.load();
    } catch (err) {
      showProblem({ text: `Couldn't load the themes: ${err.message}`, action: 'retry', button: 'Try again' });
      return;
    }
    if (lists.damaged) {
      const some = !!lists.custom && lists.custom.length > 0;
      showProblem({
        text: `The themes file (data\\themes.json) is damaged: ${lists.damaged}. Fix it and reload this page, or go on ${some ? 'with the themes that are fine' : 'with only the built-in themes'}. The damaged file is kept beside it.`,
        action: 'repair',
        button: some ? 'Keep the good themes' : 'Start fresh',
      });
      return;
    }
    showProblem(null);
    // The theme being edited is gone (repaired away, or deleted elsewhere): Save then adds it as new.
    if (draft && draft.id && !fd.themes.find(draft.id)) draft.id = null;
    renderList();
    preview();
  }
  async function repair() {
    try {
      const { kept } = await fd.api('/api/themes/repair', { method: 'POST' });
      fd.notify(`Themes repaired. The damaged file is now data\\${kept}`, 'ok');
    } catch (err) {
      fd.failed('repair the themes')(err);
    }
    await load();
  }

  fd.addPageLoader('themes', load);
})();
