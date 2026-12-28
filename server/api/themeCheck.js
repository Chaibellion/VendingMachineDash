'use strict';

// What a custom theme must look like. The same check runs on what the browser sends
// (themesRoutes.js) and on what is read from themes.json, which people may edit by hand (themeStore.js).

const { DEFAULT_THEME, BUILT_IN_THEMES, MAIN_COLORS, COLOR_KEYS, normalizeHex } = require('../public/themes');

const MAX_NAME = 30;
const isBuiltIn = (id) => BUILT_IN_THEMES.some((t) => t.id === id);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Returns { theme } with only the known fields, or { error }.
function parseTheme(input) {
  const { name, base, colors, manual = [] } = isPlainObject(input) ? input : {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName || cleanName.length > MAX_NAME) {
    return { error: `the name must be 1 to ${MAX_NAME} characters` };
  }
  if (/[<>\p{Cc}]/u.test(cleanName)) return { error: 'the name can\'t contain "<" or ">"' };
  if (!isBuiltIn(base)) return { error: 'base must be a built-in theme' };
  if (!isPlainObject(colors)) return { error: 'colors is missing' };
  const unknown = Object.keys(colors).find((key) => !COLOR_KEYS.includes(key));
  if (unknown !== undefined) return { error: 'colors has an unknown colour' };
  const clean = {};
  for (const key of COLOR_KEYS) {
    clean[key] = normalizeHex(colors[key]);
    if (!clean[key]) return { error: `${key} must be a colour like #1a2b3c` };
  }
  const isShade = (key) => COLOR_KEYS.includes(key) && !Object.hasOwn(MAIN_COLORS, key);
  if (!Array.isArray(manual) || !manual.every(isShade)) return { error: 'manual has an unknown colour' };
  return { theme: { name: cleanName, base, colors: clean, manual: [...new Set(manual)] } };
}

// The whole of themes.json: { data, problems }. A theme that is wrong is left out and named in
// `problems`, so one bad entry doesn't cost the others. Throws when nothing can be made of it.
function parseThemeFile(input) {
  if (!isPlainObject(input)) throw new Error('it must be one { … } object');
  const { custom = [], hidden = [], defaultId = DEFAULT_THEME } = input;
  if (!Array.isArray(custom) || !Array.isArray(hidden)) throw new Error('custom and hidden must be lists');

  const ids = new Set(BUILT_IN_THEMES.map((t) => t.id));
  const themes = [];
  const problems = [];
  custom.forEach((entry, i) => {
    const { theme, error } = parseTheme(entry);
    const id = theme && entry.id;
    if (error) problems.push(`theme ${i + 1}: ${error}`);
    else if (typeof id !== 'string' || !id) problems.push(`theme ${i + 1}: id is missing`);
    else if (ids.has(id)) problems.push(`theme ${i + 1}: its id is already used by another theme`);
    else {
      ids.add(id);
      themes.push({ id, ...theme });
    }
  });

  // The default must be a theme everyone can see; one that is gone gives way to the built-in one.
  const start = ids.has(defaultId) ? defaultId : DEFAULT_THEME;
  const data = {
    custom: themes,
    hidden: [...new Set(hidden)].filter((id) => ids.has(id) && id !== start),
    defaultId: start,
  };
  return { data, problems };
}

module.exports = { isBuiltIn, parseTheme, parseThemeFile };
