'use strict';

// Custom colour themes, which themes the menu leaves out, and the default everyone starts with.
// Everyone who can open the dashboard reads them (player links too); only an admin changes them.

const crypto = require('crypto');
const express = require('express');
const { requireAdmin } = require('./scope');
const { isBuiltIn, parseTheme } = require('./themeCheck');
const { DamagedThemesError, themeStoreFor } = require('./themeStore');
const { BUILT_IN_THEMES } = require('../public/themes');

const MAX_THEMES = 50;

const exists = (data, id) => isBuiltIn(id) || data.custom.some((t) => t.id === id);

// Two themes with one name can't be told apart in the menu. `id` is the theme being changed.
function nameTaken(data, name, id = null) {
  const wanted = name.toLowerCase();
  return [...BUILT_IN_THEMES, ...data.custom].some((t) => t.id !== id && t.name.toLowerCase() === wanted);
}

// A damaged themes.json is only reported: nothing writes over it until the admin says so.
function damagedFile(err, req, res, next) {
  if (!(err instanceof DamagedThemesError)) return next(err);
  res.status(409).json({ error: `the themes file (data\\themes.json) can't be read: ${err.message}` });
}

function buildThemesRouter(db, store = themeStoreFor(db)) {
  const router = express.Router();

  // `damaged` says what is wrong with the file, to the admin only. The good themes in it still come
  // along; when nothing could be read there are no lists, and the page keeps the theme it has.
  router.get('/themes', (req, res) => {
    try {
      res.json(store.read());
    } catch (err) {
      if (!(err instanceof DamagedThemesError)) throw err;
      res.json({ damaged: req.scope.isOperator ? err.message : true, ...err.good });
    }
  });

  // Every change answers with the new full state, so the page needs no second request.
  router.post('/themes', requireAdmin, (req, res) => {
    const { theme, error } = parseTheme(req.body);
    if (error) return res.status(400).json({ error });
    const data = store.read();
    if (data.custom.length >= MAX_THEMES) {
      return res.status(400).json({ error: `there are already ${MAX_THEMES} custom themes` });
    }
    if (nameTaken(data, theme.name)) return res.status(400).json({ error: 'that name is already used' });
    const id = `c-${crypto.randomBytes(6).toString('hex')}`;
    data.custom.push({ id, ...theme });
    store.write(data);
    res.status(201).json({ id, ...data });
  });

  // Goes on with the good themes in a damaged file, or with none. The damaged one is kept beside it.
  router.post('/themes/repair', requireAdmin, (req, res) => {
    try {
      store.read();
    } catch (err) {
      if (!(err instanceof DamagedThemesError)) throw err;
      const kept = store.repair(err.good);
      return res.json({ kept, ...store.read() });
    }
    res.status(400).json({ error: 'the themes file is fine' });
  });

  router.put('/themes/:id', requireAdmin, (req, res) => {
    const { id } = req.params;
    if (isBuiltIn(id)) return res.status(400).json({ error: "a built-in theme can't be changed" });
    const data = store.read();
    const at = data.custom.findIndex((t) => t.id === id);
    if (at === -1) return res.status(404).json({ error: 'not found' });
    const { theme, error } = parseTheme(req.body);
    if (error) return res.status(400).json({ error });
    // Only a new name is checked: a file from before the check may hold two themes with one name.
    const renamed = theme.name !== data.custom[at].name;
    if (renamed && nameTaken(data, theme.name, id))
      return res.status(400).json({ error: 'that name is already used' });
    data.custom[at] = { id, ...theme };
    store.write(data);
    res.json({ id, ...data });
  });

  router.delete('/themes/:id', requireAdmin, (req, res) => {
    const { id } = req.params;
    if (isBuiltIn(id)) return res.status(400).json({ error: "a built-in theme can't be deleted" });
    const data = store.read();
    if (!exists(data, id)) return res.status(404).json({ error: 'not found' });
    if (id === data.defaultId) return res.status(400).json({ error: "the default theme can't be deleted" });
    data.custom = data.custom.filter((t) => t.id !== id);
    data.hidden = data.hidden.filter((h) => h !== id);
    store.write(data);
    res.json(data);
  });

  router.patch('/themes/:id/hidden', requireAdmin, (req, res) => {
    const { id } = req.params;
    const { hidden } = req.body || {};
    if (typeof hidden !== 'boolean') return res.status(400).json({ error: 'expected { hidden: boolean }' });
    const data = store.read();
    if (!exists(data, id)) return res.status(404).json({ error: 'not found' });
    // The default is what everyone falls back to when their theme is hidden or deleted.
    if (id === data.defaultId) return res.status(400).json({ error: "the default theme can't be hidden" });
    data.hidden = data.hidden.filter((h) => h !== id);
    if (hidden) data.hidden.push(id);
    store.write(data);
    res.json(data);
  });

  // Makes this the theme everyone sees until they pick their own.
  router.put('/themes/:id/default', requireAdmin, (req, res) => {
    const { id } = req.params;
    const data = store.read();
    if (!exists(data, id)) return res.status(404).json({ error: 'not found' });
    if (data.hidden.includes(id))
      return res.status(400).json({ error: "a hidden theme can't be the default" });
    data.defaultId = id;
    store.write(data);
    res.json(data);
  });

  router.use(damagedFile);
  return router;
}

module.exports = { buildThemesRouter };
