'use strict';

// A round colour picker: a wheel (hue round the edge, stronger colour further out), a brightness
// slider and a hex box. Used instead of <input type="color">, which looks different in every
// browser and on phones first shows a few fixed colours. Opens as window.fdColorPicker.

(function () {
  const { normalizeHex } = window.fdThemes;

  // h 0–360, s and v 0–1.
  function hexToHsv(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const span = max - Math.min(r, g, b);
    let h = 0;
    if (span) {
      if (max === r) h = ((g - b) / span + 6) % 6;
      else if (max === g) h = (b - r) / span + 2;
      else h = (r - g) / span + 4;
    }
    return { h: h * 60, s: max ? span / max : 0, v: max };
  }
  function hsvToHex({ h, s, v }) {
    const channel = (n) => {
      const k = (n + h / 60) % 6;
      const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
      return Math.round(value * 255)
        .toString(16)
        .padStart(2, '0');
    };
    return `#${channel(5)}${channel(3)}${channel(1)}`;
  }

  // Where the pointer is on the wheel: 0° points right and the angle grows clockwise, the same way
  // round as the conic gradient in styles.css. Outside the wheel counts as its edge.
  function wheelColor(rect, x, y) {
    const radius = rect.width / 2;
    const dx = x - rect.left - radius;
    const dy = y - rect.top - radius;
    return {
      h: ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360,
      s: Math.min(1, Math.hypot(dx, dy) / radius),
    };
  }

  let opened = null; // { el, button }

  function close() {
    if (!opened) return;
    const { el, button } = opened;
    opened = null;
    el.remove();
    button.setAttribute('aria-expanded', 'false');
  }

  // Shows the picker next to `button`, starting on `value` (a hex colour). `onInput(hex)` runs on
  // every change. Clicking the button again, clicking elsewhere, Esc and Done all close it.
  function open({ button, label, value, onInput }) {
    const again = opened && opened.button === button;
    close();
    if (again) return;

    const el = document.createElement('div');
    el.className = 'cp';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', label);
    el.innerHTML =
      '<div class="cp-wheel" tabindex="0" role="slider" aria-label="Colour" aria-valuemin="0" aria-valuemax="360"><span class="cp-dot"></span></div>' +
      '<label class="cp-row"><span>Brightness</span><input type="range" class="cp-bright" min="0" max="100" /></label>' +
      '<label class="cp-row"><span>Hex</span><input type="text" class="cp-hex" maxlength="7" spellcheck="false" autocomplete="off" /></label>' +
      '<button type="button" class="admin-btn primary cp-done">Done</button>';
    const wheel = el.querySelector('.cp-wheel');
    const dot = el.querySelector('.cp-dot');
    const bright = el.querySelector('.cp-bright');
    const hexBox = el.querySelector('.cp-hex');
    let hsv = hexToHsv(value);

    function draw(hex, typing) {
      const angle = (hsv.h * Math.PI) / 180;
      dot.style.left = `${50 + 50 * hsv.s * Math.cos(angle)}%`;
      dot.style.top = `${50 + 50 * hsv.s * Math.sin(angle)}%`;
      dot.style.background = hex;
      wheel.setAttribute('aria-valuenow', String(Math.round(hsv.h)));
      wheel.setAttribute('aria-valuetext', hex);
      bright.style.setProperty('--cp-full', hsvToHex({ ...hsv, v: 1 }));
      bright.value = String(Math.round(hsv.v * 100));
      if (!typing) hexBox.value = hex;
      hexBox.classList.remove('bad');
    }
    function change(part) {
      hsv = { ...hsv, ...part };
      const hex = hsvToHex(hsv);
      draw(hex);
      onInput(hex);
    }
    // Black stays black whatever the hue, so choosing a colour from black also turns it up.
    const choose = (part) => change(hsv.v ? part : { ...part, v: 1 });

    let dragging = false;
    const drag = (e) => choose(wheelColor(wheel.getBoundingClientRect(), e.clientX, e.clientY));
    wheel.addEventListener('pointerdown', (e) => {
      dragging = true;
      wheel.setPointerCapture(e.pointerId);
      drag(e);
    });
    wheel.addEventListener('pointermove', (e) => {
      if (dragging) drag(e);
    });
    for (const type of ['pointerup', 'pointercancel']) wheel.addEventListener(type, () => (dragging = false));
    wheel.addEventListener('keydown', (e) => {
      const step = {
        ArrowLeft: { h: (hsv.h + 355) % 360 },
        ArrowRight: { h: (hsv.h + 5) % 360 },
        ArrowUp: { s: Math.min(1, hsv.s + 0.05) },
        ArrowDown: { s: Math.max(0, hsv.s - 0.05) },
      }[e.key];
      if (!step) return;
      e.preventDefault();
      choose(step);
    });
    bright.addEventListener('input', () => change({ v: Number(bright.value) / 100 }));
    hexBox.addEventListener('focus', () => hexBox.select());
    hexBox.addEventListener('input', () => {
      const hex = normalizeHex(hexBox.value);
      if (!hex) return hexBox.classList.add('bad'); // half-typed: the last good colour stays
      hsv = hexToHsv(hex);
      draw(hex, true);
      onInput(hex);
    });
    el.querySelector('.cp-done').addEventListener('click', () => {
      close();
      button.focus();
    });

    draw(value);
    button.after(el);
    button.setAttribute('aria-expanded', 'true');
    opened = { el, button };
    // Near the end of the page it opens upwards: below, it would hang out of the page.
    const pageEnd = document.body.getBoundingClientRect().bottom;
    el.classList.toggle('cp-up', el.getBoundingClientRect().bottom > pageEnd);
    el.scrollIntoView({ block: 'nearest' });
    wheel.focus({ preventScroll: true });
  }

  // A click elsewhere closes it, but not a drag that began inside, such as selecting the hex code.
  // Not on pointerdown already: closing can shorten the page, and a button that moves away between
  // press and release never gets its click.
  const isInside = (node) => opened.el.contains(node) || opened.button.contains(node);
  let pressedInside = false;
  document.addEventListener('pointerdown', (e) => {
    pressedInside = !!opened && isInside(e.target);
  });
  document.addEventListener('click', (e) => {
    if (opened && !pressedInside && !isInside(e.target)) close();
    pressedInside = false;
  });
  document.addEventListener('keydown', (e) => {
    if (!opened || e.key !== 'Escape') return;
    const { button } = opened;
    close();
    button.focus();
  });

  window.fdColorPicker = { open, close, hexToHsv, hsvToHex };
})();
