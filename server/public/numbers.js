'use strict';

// The "How it's calculated" page: where every number on the dashboard comes from. The words are in
// numbersText.js; this shows one part at a time, or whatever matches the search. Loaded after app.js.
(function () {
  const { esc, readStored, writeStored, canSee } = window.fd;
  const $ = (id) => document.getElementById(id);
  // A player link only gets the lines about what it can see.
  const isPlayer = window.location.pathname.startsWith('/p/');
  const allowed = (list) => list.filter((x) => !(isPlayer && x.admin) && (!x.page || canSee(x.page)));

  // Parts are named after their page; 'basics' is about all of them.
  const readParts = () =>
    allowed(window.fdNumbersText)
      .filter((part) => part.key === 'basics' || canSee(part.key))
      .map((part) => ({ ...part, cards: allowed(part.cards).map((c) => ({ ...c, rows: allowed(c.rows) })) }));
  let parts = readParts();
  let current = parts[0].key;
  // The cards this browser keeps folded, as "<part> <title>"; all are open until someone folds one.
  const FOLDED_KEY = 'vd-numbers-folded';
  const saved = readStored(FOLDED_KEY);
  const folded = new Set(Array.isArray(saved) ? saved : []);

  const matches = (row, words) => {
    const text = [row.name, row.how, row.from, row.example].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  };

  function rowHtml(r) {
    const example = r.example ? `<p class="nm-example">Example: ${esc(r.example)}</p>` : '';
    const from = r.from ? `<span class="nm-lbl">Based on</span> ${esc(r.from)}` : '';
    return `<div class="nm-row"><div class="nm-name">${esc(r.name)}</div><div class="nm-how">${esc(r.how)}${example}</div><div class="nm-from">${from}</div></div>`;
  }
  function cardHtml(part, card, rows, searching) {
    const id = `${part.key} ${card.title}`;
    const closed = !searching && folded.has(id);
    const title = searching ? `${part.label} · ${card.title}` : card.title;
    // While searching, every card with a match stays open.
    const button = searching
      ? ''
      : ` data-card="${esc(id)}" role="button" tabindex="0" aria-expanded="${!closed}"`;
    const chevron = searching ? '' : '<span class="chev">▾</span>';
    const note = card.note ? `<p class="nm-note">${esc(card.note)}</p>` : '';
    return `<div class="card${closed ? ' collapsed' : ''}"><div class="card-head"${button}><h3>${esc(title)}</h3>${chevron}</div><div class="card-body nm-body">${note}${rows.map(rowHtml).join('')}</div></div>`;
  }

  function render() {
    const words = $('nmSearch').value.toLowerCase().split(/\s+/).filter(Boolean);
    const searching = words.length > 0;
    $('nmParts').innerHTML = parts
      .map((p) => {
        const on = !searching && p.key === current;
        return `<button type="button" class="chip${on ? ' on' : ''}" data-part="${p.key}" aria-pressed="${on}">${esc(p.label)}</button>`;
      })
      .join('');
    const shown = searching ? parts : parts.filter((p) => p.key === current);
    const cards = shown.flatMap((p) =>
      p.cards
        .map((c) => [p, c, c.rows.filter((r) => matches(r, words))])
        .filter(([, , rows]) => rows.length)
        .map(([part, c, rows]) => cardHtml(part, c, rows, searching)),
    );
    $('nmCards').innerHTML =
      cards.join('') || '<p class="dash">Nothing found. Try the name as it is on the page.</p>';
  }

  $('nmParts').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-part]');
    if (!chip) return;
    current = chip.dataset.part;
    $('nmSearch').value = '';
    render();
    $('nmParts').querySelector(`[data-part="${current}"]`).focus(); // render() replaced the chip
  });
  $('nmSearch').addEventListener('input', render);
  $('nmCards').addEventListener('click', (e) => {
    const head = e.target.closest('[data-card]');
    if (!head) return;
    const closed = head.parentElement.classList.toggle('collapsed');
    head.setAttribute('aria-expanded', String(!closed));
    if (closed) folded.add(head.dataset.card);
    else folded.delete(head.dataset.card);
    writeStored(FOLDED_KEY, [...folded]);
  });
  render();
  // For app.js: the pages a player link shows became known, or changed.
  window.fdNumbers = {
    refresh() {
      const before = JSON.stringify(parts);
      parts = readParts();
      if (JSON.stringify(parts) === before) return;
      if (!parts.some((p) => p.key === current)) current = parts[0].key;
      render();
    },
  };
})();
