'use strict';

// The "Update available" note at the top of Home (admin only). Reads GET /api/update
// (server/updateCheck.js): on an install of the public template, whether GitHub has a newer version.
// "Hide" lasts until the version after that one comes out. Loaded after app.js.
(function () {
  const fd = window.fd;
  const $ = (id) => document.getElementById(id);
  const HIDDEN_KEY = 'vd-update-hidden';
  const AGAIN_MS = 60 * 60 * 1000;
  let latest = null;
  let timer = null;

  function render(update) {
    latest = update && update.latest;
    $('updateNote').hidden = !update || fd.readText(HIDDEN_KEY) === latest;
    if (!update) return;
    $('updateTitle').textContent = `Update available: version ${latest}`;
    $('updateHave').textContent = `You have ${update.current}.`;
    $('updateFolder').textContent = update.folder;
    $('updateNews').hidden = !update.notes;
    $('updateNotes').textContent = update.notes;
  }

  async function load() {
    clearTimeout(timer);
    timer = setTimeout(load, AGAIN_MS);
    // Never worth an error message: the note just stays as it is.
    await fd.api('/api/update', { auto: true }).then(
      ({ update }) => render(update),
      () => {},
    );
  }

  $('updateHide').addEventListener('click', () => {
    fd.writeText(HIDDEN_KEY, latest);
    $('updateNote').hidden = true;
  });
  fd.atSignIn.push(load);
})();
