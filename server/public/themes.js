'use strict';

// What a colour theme is: the built-in list, the colours every theme sets, and how a custom
// theme's other shades are worked out from its 8 main ones. Loaded before app.js in the browser
// (window.fdThemes) and required by server/api/themesRoutes.js, so both sides check the same list.
// The built-in themes' own colours live in styles.css only.

(function () {
  const DEFAULT_THEME = 'default';
  const BUILT_IN_THEMES = [
    { id: DEFAULT_THEME, name: 'Default', swatch: '#6a3aaa' },
    { id: 'mono', name: 'Mono', swatch: '#8a8a8a' },
    { id: 'forest', name: 'Forest', swatch: '#c9a24b' },
    { id: 'eggplant', name: 'Eggplant', swatch: '#8a4fb0' },
    { id: 'seagreen', name: 'Seagreen', swatch: '#4f9d8a' },
    { id: 'slate', name: 'Slate', swatch: '#9dbdd6' },
    { id: 'powder', name: 'Powder', swatch: '#8fb0cf' },
    { id: 'chocolate', name: 'Chocolate', swatch: '#b9925a' },
    { id: 'galleryred', name: 'Gallery Red', swatch: '#7e1b2a' },
  ];

  // The 8 colours picked by hand.
  const MAIN_COLORS = {
    '--bg-base': 'Background',
    '--bg-sidebar': 'Sidebar',
    '--bg-card': 'Card',
    '--border': 'Border',
    '--text-primary': 'Text',
    '--text-muted': 'Muted text',
    '--accent-purple': 'Accent',
    '--accent-purple-bright': 'Accent bright',
  };

  // Worked out from the main ones. `mix: [a, b, share]` is colour a with that share of b in it
  // (shares measured from the built-in themes); `same` copies one.
  const DERIVED_COLORS = {
    '--bg-head': { label: 'Table header', mix: ['--bg-card', '--text-primary', 0.02] },
    '--bg-row-hover': { label: 'Row and button', mix: ['--bg-card', '--text-primary', 0.04] },
    '--bg-row-hover-strong': { label: 'Row under the mouse', mix: ['--bg-card', '--text-primary', 0.07] },
    '--border-light': { label: 'Light border', mix: ['--border', '--bg-card', 0.35] },
    '--frozen-edge': { label: 'Farm column edge', mix: ['--border', '--text-primary', 0.23] },
    '--text-secondary': { label: 'Second text', mix: ['--text-primary', '--text-muted', 0.45] },
    '--text-faint': { label: 'Faint text', mix: ['--text-muted', '--text-primary', 0.2] },
    '--accent-purple-bg': { label: 'Accent background', mix: ['--bg-base', '--accent-purple', 0.2] },
    '--nav-active-bg': { label: 'Open page background', mix: ['--bg-sidebar', '--accent-purple', 0.18] },
    '--nav-active-text': { label: 'Open page text', same: '--accent-purple-bright' },
    '--pill-on-bg': { label: 'Pill background', mix: ['--bg-card', '--accent-purple', 0.15] },
    '--pill-on-border': { label: 'Pill border', mix: ['--bg-card', '--accent-purple', 0.55] },
    '--pill-on-text': { label: 'Pill text', same: '--accent-purple-bright' },
    '--src-dashboard': { label: 'Dashboard badge', same: '--accent-purple-bright' },
    '--resource-value': { label: 'Resource numbers', same: '--accent-purple-bright' },
  };

  // Taken from the theme a custom one starts from, and left alone.
  const KEPT_COLORS = {
    '--status-running': 'Running',
    '--status-idle': 'Idle',
    '--status-slow': 'Slow',
    '--status-late': 'Late',
    '--status-unknown': 'Unknown',
    '--level-info': 'Info',
    '--level-warning': 'Warning',
    '--level-error': 'Error',
    '--level-success': 'Success',
    '--src-bot': 'Bot badge',
  };

  const COLOR_LABELS = {
    ...MAIN_COLORS,
    ...Object.fromEntries(Object.entries(DERIVED_COLORS).map(([key, d]) => [key, d.label])),
    ...KEPT_COLORS,
  };
  const COLOR_KEYS = Object.keys(COLOR_LABELS);

  // "#abc" or "#aabbcc" (any case) -> "#aabbcc"; null for anything else.
  function normalizeHex(value) {
    const m = typeof value === 'string' && value.trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return null;
    const hex = m[1].toLowerCase();
    return '#' + (hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex);
  }

  const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

  function mixHex(a, b, share) {
    const other = channels(b);
    return (
      '#' +
      channels(a)
        .map((v, i) =>
          Math.round(v + (other[i] - v) * share)
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')
    );
  }

  function deriveColor(key, colors) {
    const d = DERIVED_COLORS[key];
    return d.same ? colors[d.same] : mixHex(colors[d.mix[0]], colors[d.mix[1]], d.mix[2]);
  }

  // `colors` after `changed` (a main colour) got a new value: the shades worked out from it
  // follow, except the ones set by hand (`manual`). Shades that don't use it stay, so a copy of a
  // theme looks exactly like it until something is changed.
  function deriveColors(colors, changed, manual = []) {
    const out = { ...colors };
    const byHand = new Set(manual);
    for (const [key, d] of Object.entries(DERIVED_COLORS)) {
      const uses = d.same ? [d.same] : d.mix.slice(0, 2);
      if (uses.includes(changed) && !byHand.has(key)) out[key] = deriveColor(key, out);
    }
    return out;
  }

  // Light background: the browser then draws its own parts (scrollbars, lists) light too.
  function isLight(hex) {
    const [r, g, b] = channels(hex);
    return (r * 299 + g * 587 + b * 114) / 1000 > 140;
  }

  const api = {
    DEFAULT_THEME,
    BUILT_IN_THEMES,
    MAIN_COLORS,
    DERIVED_COLORS,
    COLOR_LABELS,
    COLOR_KEYS,
    normalizeHex,
    deriveColor,
    deriveColors,
    isLight,
  };
  // module is only there when the server requires this file.
  if (typeof module === 'object') module.exports = api;
  else window.fdThemes = api;
})();
