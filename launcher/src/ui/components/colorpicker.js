// Reusable colour picker: hue slider, alpha slider, swatch, hex + opacity inputs,
// optional preset row. Plain ES module, no dependency, no canvas.
//
// USAGE
//   import { createColorPicker } from './components/colorpicker.js';
//   const p = createColorPicker(el, { value: '#ffb000ff', presets: [...],
//     onChange(hex8) {}, onCommit(hex8) {}, labels: { hex, opacity, invalid } });
//   p.get()  -> '#RRGGBBAA'   p.set('#rgb'|'#rrggbb'|'#rrggbbaa')   p.destroy()
// Link colorpicker.css next to it. Theme through the --ecp-* custom properties.
//
// onChange fires on every change (drag, key, typing a valid value); onCommit fires
// when a gesture ends (pointer up, key press, Enter/blur in an input, preset click).
// set() never fires callbacks: the host already knows the value it passes.
//
// HUE RULE. Moving the hue keeps the current S and V. If the colour is grey
// (S = 0) or black the hue would have no visible effect, so the first hue
// gesture uses S = 0.75, V = 0.85. The picker keeps its own h/s/v so a round
// trip through hex never makes the hue thumb jump (grey and black have no hue
// of their own, so loading them keeps the previous hue). Hue is 0..359 whole
// degrees; opacity is whole percent (so #11223344 reads back as #11223345).

const GREY_S = 0.75;
const GREY_V = 0.85;
const THUMB = 18;

function clamp(n, lo, hi) { return n < lo ? lo : (n > hi ? hi : n); }

// Returns {r,g,b,a} (r,g,b 0..255 ints, a 0..1) or null.
function parseHex(str) {
  if (typeof str !== 'string') return null;
  const m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(str.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
  const n = (i) => parseInt(h.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
}

function h2(n) { return clamp(Math.round(n), 0, 255).toString(16).toUpperCase().padStart(2, '0'); }

// '#RRGGBBAA' by default, '#RRGGBB' when withAlpha === false.
function toHex(c, withAlpha) {
  const base = '#' + h2(c.r) + h2(c.g) + h2(c.b);
  return withAlpha === false ? base : base + h2((c.a === undefined ? 1 : c.a) * 255);
}

// h 0..360, s/v 0..1 -> {r,g,b} 0..255
function hsvToRgb(h, s, v) {
  const hh = (((h % 360) + 360) % 360) / 60;
  const i = Math.floor(hh);
  const f = hh - i;
  const p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
  const rgb = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return { r: Math.round(rgb[0] * 255), g: Math.round(rgb[1] * 255), b: Math.round(rgb[2] * 255) };
}

// r,g,b 0..255 -> {h 0..360, s 0..1, v 0..1}
function rgbToHsv(r, g, b) {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: h, s: max === 0 ? 0 : d / max, v: max };
}

// Pointer x -> 0..1 along a track.
function ratioFromPointer(clientX, left, width) {
  if (!(width > 0)) return 0;
  return clamp((clientX - left) / width, 0, 1);
}

// Keyboard step for a slider; null when the key is not handled.
function stepValue(value, key, shift, min, max) {
  const step = shift ? 10 : 1;
  if (key === 'ArrowRight' || key === 'ArrowUp') return clamp(value + step, min, max);
  if (key === 'ArrowLeft' || key === 'ArrowDown') return clamp(value - step, min, max);
  if (key === 'Home') return min;
  if (key === 'End') return max;
  return null;
}

const DEFAULT_LABELS = { hex: 'Hex colour', opacity: 'Opacity', invalid: 'Invalid colour', hue: 'Hue', alpha: 'Opacity', preset: 'Preset' };
const INT_RE = /^\d{1,3}$/;

function createColorPicker(host, opts) {
  const o = opts || {};
  const doc = host.ownerDocument;
  const labels = Object.assign({}, DEFAULT_LABELS, o.labels || {});
  const onChange = typeof o.onChange === 'function' ? o.onChange : function () {};
  const onCommit = typeof o.onCommit === 'function' ? o.onCommit : function () {};
  const presets = Array.isArray(o.presets) ? o.presets.filter((p) => parseHex(p)).slice(0, 8) : [];

  const st = { h: 0, s: GREY_S, v: GREY_V, a: 1 };
  let destroyed = false;
  const cleanups = [];

  function el(tag, cls, parent) {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }
  function on(target, type, fn) {
    target.addEventListener(type, fn);
    cleanups.push(function () { target.removeEventListener(type, fn); });
  }

  function rgb() { return hsvToRgb(st.h, st.s, st.v); }
  function hex8() { const c = rgb(); return toHex({ r: c.r, g: c.g, b: c.b, a: st.a }, true); }

  function loadHex(str) {
    const c = parseHex(str);
    if (!c) return false;
    const hsv = rgbToHsv(c.r, c.g, c.b);
    if (hsv.s > 0 && hsv.v > 0) st.h = hsv.h;
    st.s = hsv.s; st.v = hsv.v; st.a = Math.round(c.a * 100) / 100;
    return true;
  }

  const root = el('div', 'ecp', host);

  function makeSlider(kind, label, max) {
    const s = el('div', 'ecp-slider ecp-slider-' + kind, root);
    el('div', 'ecp-track', s);
    const thumb = el('div', 'ecp-thumb', s);
    s.setAttribute('role', 'slider');
    s.setAttribute('tabindex', '0');
    s.setAttribute('aria-label', label);
    s.setAttribute('aria-valuemin', '0');
    s.setAttribute('aria-valuemax', String(max));
    return { s: s, thumb: thumb, max: max };
  }
  const hueS = makeSlider('hue', labels.hue, 359);
  const alphaS = makeSlider('alpha', labels.alpha, 100);

  const row = el('div', 'ecp-row', root);
  const swatch = el('div', 'ecp-swatch', row);
  el('div', 'ecp-swatch-fill', swatch);
  const hexInput = el('input', 'ecp-input ecp-hex', row);
  hexInput.setAttribute('type', 'text');
  hexInput.setAttribute('spellcheck', 'false');
  hexInput.setAttribute('autocomplete', 'off');
  hexInput.setAttribute('maxlength', '9');
  hexInput.setAttribute('aria-label', labels.hex);
  el('div', 'ecp-divider', row);
  const opWrap = el('div', 'ecp-op', row);
  const opInput = el('input', 'ecp-input ecp-opacity', opWrap);
  opInput.setAttribute('type', 'text');
  opInput.setAttribute('inputmode', 'numeric');
  opInput.setAttribute('maxlength', '3');
  opInput.setAttribute('autocomplete', 'off');
  opInput.setAttribute('aria-label', labels.opacity);
  const pct = el('span', 'ecp-pct', opWrap);
  pct.textContent = '%';
  pct.setAttribute('aria-hidden', 'true');
  const err = el('div', 'ecp-error', root);
  err.setAttribute('role', 'alert');
  err.hidden = true;

  const presetBtns = [];
  if (presets.length) {
    const presetsRow = el('div', 'ecp-presets', root);
    presets.forEach(function (p) {
      const full = toHex(parseHex(p), true);
      const short = toHex(parseHex(p), false);
      const b = el('button', 'ecp-preset', presetsRow);
      b.setAttribute('type', 'button');
      b.setAttribute('aria-label', labels.preset + ' ' + short);
      b.title = short;
      b.style.setProperty('--ecp-preset', full);
      on(b, 'click', function () {
        loadHex(p); clearError(); render(); onChange(hex8()); onCommit(hex8());
      });
      presetBtns.push({ b: b, hex: full });
    });
  }

  function showError(msg, field) {
    err.textContent = msg;
    err.hidden = false;
    field.classList.add('ecp-bad');
  }
  function clearError() {
    err.textContent = '';
    err.hidden = true;
    hexInput.classList.remove('ecp-bad');
    opInput.classList.remove('ecp-bad');
  }

  // Redraws everything; skipHex/skipOp leave the field being typed in alone.
  function render(skipHex, skipOp) {
    const c = rgb();
    const rgbStr = c.r + ',' + c.g + ',' + c.b;
    const hue = Math.round(st.h) % 360;
    const alpha = Math.round(st.a * 100);
    root.style.setProperty('--ecp-rgb', rgbStr);
    root.style.setProperty('--ecp-color', 'rgba(' + rgbStr + ',' + st.a + ')');
    hueS.thumb.style.setProperty('--ecp-pos', String(st.h / 359));
    alphaS.thumb.style.setProperty('--ecp-pos', String(alpha / 100));
    hueS.thumb.style.setProperty('background-color', 'hsl(' + hue + ',100%,50%)');
    hueS.s.setAttribute('aria-valuenow', String(hue));
    hueS.s.setAttribute('aria-valuetext', hue + '°');
    alphaS.s.setAttribute('aria-valuenow', String(alpha));
    alphaS.s.setAttribute('aria-valuetext', alpha + '%');
    if (!skipHex) hexInput.value = toHex({ r: c.r, g: c.g, b: c.b, a: 1 }, false);
    if (!skipOp) opInput.value = String(alpha);
    const cur = hex8();
    presetBtns.forEach(function (p) {
      p.b.setAttribute('aria-pressed', p.hex === cur ? 'true' : 'false');
    });
  }

  function setHue(deg) {
    if (st.s === 0 || st.v === 0) { st.s = GREY_S; st.v = GREY_V; }
    st.h = clamp(deg, 0, 359);
  }
  function setAlpha(pc) { st.a = clamp(Math.round(pc), 0, 100) / 100; }

  function attachSlider(sl, apply, valueNow) {
    let dragging = false;
    function fromEvent(e) {
      const r = sl.s.getBoundingClientRect();
      const t = ratioFromPointer(e.clientX, r.left + THUMB / 2, r.width - THUMB);
      apply(t * sl.max);
      clearError();
      render();
      onChange(hex8());
    }
    on(sl.s, 'pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      dragging = true;
      if (sl.s.setPointerCapture) { try { sl.s.setPointerCapture(e.pointerId); } catch (x) { /* synthetic pointer */ } }
      if (sl.s.focus) sl.s.focus();
      if (e.preventDefault) e.preventDefault();
      fromEvent(e);
    });
    on(sl.s, 'pointermove', function (e) { if (dragging) fromEvent(e); });
    function end() { if (dragging) { dragging = false; onCommit(hex8()); } }
    on(sl.s, 'pointerup', end);
    on(sl.s, 'pointercancel', end);
    on(sl.s, 'keydown', function (e) {
      const nv = stepValue(valueNow(), e.key, e.shiftKey, 0, sl.max);
      if (nv === null) return;
      if (e.preventDefault) e.preventDefault();
      apply(nv);
      clearError();
      render();
      onChange(hex8());
      onCommit(hex8());
    });
  }
  attachSlider(hueS, setHue, function () { return Math.round(st.h) % 360; });
  attachSlider(alphaS, setAlpha, function () { return Math.round(st.a * 100); });

  // Hex input: valid text applies live; invalid text is reported on Enter/blur
  // and never changes the colour.
  function hexApply(final) {
    loadHex(hexInput.value);
    clearError();
    render(!final, false);
    onChange(hex8());
  }
  on(hexInput, 'input', function () {
    if (parseHex(hexInput.value)) hexApply(false); else clearError();
  });
  on(hexInput, 'keydown', function (e) {
    if (e.key === 'Enter') {
      if (parseHex(hexInput.value)) { hexApply(true); onCommit(hex8()); }
      else showError(labels.invalid, hexInput);
    } else if (e.key === 'Escape') { clearError(); render(); }
  });
  on(hexInput, 'blur', function () {
    if (parseHex(hexInput.value)) { hexApply(true); onCommit(hex8()); }
    else if (hexInput.value.trim() !== '') showError(labels.invalid, hexInput);
    else { clearError(); render(); }
  });

  function opValid() { const t = opInput.value.trim(); return INT_RE.test(t) && Number(t) <= 100; }
  function opApply(final) {
    setAlpha(Number(opInput.value.trim()));
    clearError();
    render(false, !final);
    onChange(hex8());
  }
  on(opInput, 'input', function () { if (opValid()) opApply(false); else clearError(); });
  on(opInput, 'keydown', function (e) {
    if (e.key === 'Enter') {
      if (opValid()) { opApply(true); onCommit(hex8()); }
      else showError(labels.invalid, opInput);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const nv = stepValue(Math.round(st.a * 100), e.key, e.shiftKey, 0, 100);
      if (e.preventDefault) e.preventDefault();
      setAlpha(nv); clearError(); render(); onChange(hex8()); onCommit(hex8());
    } else if (e.key === 'Escape') { clearError(); render(); }
  });
  on(opInput, 'blur', function () {
    if (opValid()) { opApply(true); onCommit(hex8()); }
    else if (opInput.value.trim() !== '') showError(labels.invalid, opInput);
    else { clearError(); render(); }
  });

  if (!loadHex(o.value === undefined ? '#FFB000FF' : o.value)) loadHex('#FFB000FF');
  render();

  return {
    get: function () { return hex8(); },
    set: function (v) {
      if (destroyed || !loadHex(v)) return false;
      clearError(); render(); return true;
    },
    destroy: function () {
      if (destroyed) return;
      destroyed = true;
      cleanups.forEach(function (f) { f(); });
      if (root.parentNode) root.parentNode.removeChild(root);
    }
  };
}

export { createColorPicker, parseHex, toHex, hsvToRgb, rgbToHsv, ratioFromPointer, stepValue };
