// Tests for launcher/src/ui/components/colorpicker.js.
// Pure helpers first, then a smoke run of the component on a minimal fake DOM.
// The module is loaded from a data: URL so the result does not depend on the
// package "type" of the launcher folder.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, '..', 'launcher', 'src', 'ui', 'components', 'colorpicker.js'), 'utf8');
const mod = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
const { createColorPicker, parseHex, toHex, hsvToRgb, rgbToHsv, ratioFromPointer, stepValue } = mod;

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message); }
}

// ---- pure helpers ---------------------------------------------------------
t('parseHex accepts #rgb, #rgba, #rrggbb, #rrggbbaa, no hash, any case', () => {
  assert.deepEqual(parseHex('#f80'), { r: 255, g: 136, b: 0, a: 1 });
  assert.equal(parseHex('#f808').a, 0x88 / 255);
  assert.deepEqual(parseHex('7f56d9'), { r: 127, g: 86, b: 217, a: 1 });
  assert.equal(parseHex('#7F56D980').a, 128 / 255);
  assert.deepEqual(parseHex('  #AbCdEf  '), { r: 171, g: 205, b: 239, a: 1 });
});
t('parseHex rejects junk', () => {
  for (const bad of ['', '#', '#12', '#12345', '#1234567', '#gg0000', 'red', '#12 456', null, undefined, 5, '##fff', '#fffffffff']) {
    assert.equal(parseHex(bad), null, String(bad));
  }
});
t('toHex formats uppercase, with or without alpha, clamps', () => {
  assert.equal(toHex({ r: 127, g: 86, b: 217, a: 1 }), '#7F56D9FF');
  assert.equal(toHex({ r: 127, g: 86, b: 217, a: 1 }, false), '#7F56D9');
  assert.equal(toHex({ r: 0, g: 0, b: 0, a: 0 }), '#00000000');
  assert.equal(toHex({ r: 300, g: -5, b: 1.4 }), '#FF0001FF');
});
t('hex round trip for every 17th channel value', () => {
  for (let r = 0; r < 256; r += 17) for (let g = 0; g < 256; g += 51) for (let b = 0; b < 256; b += 85) {
    const h = toHex({ r, g, b, a: 1 });
    const p = parseHex(h);
    assert.deepEqual([p.r, p.g, p.b, p.a], [r, g, b, 1]);
  }
});
t('hsv <-> rgb primaries and round trip', () => {
  assert.deepEqual(hsvToRgb(0, 1, 1), { r: 255, g: 0, b: 0 });
  assert.deepEqual(hsvToRgb(120, 1, 1), { r: 0, g: 255, b: 0 });
  assert.deepEqual(hsvToRgb(240, 1, 1), { r: 0, g: 0, b: 255 });
  assert.deepEqual(hsvToRgb(360, 1, 1), { r: 255, g: 0, b: 0 });
  assert.deepEqual(hsvToRgb(60, 0, 0.5), { r: 128, g: 128, b: 128 });
  const c = rgbToHsv(127, 86, 217);
  const back = hsvToRgb(c.h, c.s, c.v);
  assert.deepEqual(back, { r: 127, g: 86, b: 217 });
  assert.deepEqual(rgbToHsv(0, 0, 0), { h: 0, s: 0, v: 0 });
  assert.equal(rgbToHsv(255, 0, 255).h, 300);
});
t('rgb -> hsv -> rgb round trip on a coarse grid', () => {
  for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
    const c = rgbToHsv(r, g, b);
    assert.deepEqual(hsvToRgb(c.h, c.s, c.v), { r, g, b });
  }
});
t('hue drag math: pointer ratio clamps and maps to degrees', () => {
  assert.equal(ratioFromPointer(50, 0, 100), 0.5);
  assert.equal(ratioFromPointer(-20, 0, 100), 0);
  assert.equal(ratioFromPointer(500, 0, 100), 1);
  assert.equal(ratioFromPointer(10, 0, 0), 0);
  assert.equal(ratioFromPointer(75, 0, 100) * 360, 270);
});
t('keyboard steps: 1, shift = 10, clamped, Home/End, other keys ignored', () => {
  assert.equal(stepValue(10, 'ArrowRight', false, 0, 360), 11);
  assert.equal(stepValue(10, 'ArrowUp', false, 0, 360), 11);
  assert.equal(stepValue(10, 'ArrowLeft', true, 0, 360), 0);
  assert.equal(stepValue(355, 'ArrowRight', true, 0, 360), 360);
  assert.equal(stepValue(50, 'ArrowDown', false, 0, 100), 49);
  assert.equal(stepValue(50, 'Home', false, 0, 100), 0);
  assert.equal(stepValue(50, 'End', false, 0, 100), 100);
  assert.equal(stepValue(50, 'a', false, 0, 100), null);
});

// ---- minimal fake DOM -----------------------------------------------------
class Node_ {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.parentNode = null; this.attrs = {}; this.listeners = {};
    this.className = ''; this.value = ''; this.hidden = false; this.textContent = ''; this.title = '';
    this.styleMap = {};
    this.style = { setProperty: (k, v) => { this.styleMap[k] = v; } };
    const cls = new Set();
    this.classList = {
      add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c),
    };
    this.rect = { left: 0, width: 300 };
  }
  get ownerDocument() { return fakeDoc; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  fire(t, ev) { const e = Object.assign({ preventDefault() {} }, ev); (this.listeners[t] || []).slice().forEach((f) => f(e)); }
  getBoundingClientRect() { return this.rect; }
  setPointerCapture() { this.captured = true; }
  focus() {}
  find(cls) {
    if ((' ' + this.className + ' ').includes(' ' + cls + ' ')) return this;
    for (const c of this.children) { const r = c.find(cls); if (r) return r; }
    return null;
  }
  count(cls) {
    return ((' ' + this.className + ' ').includes(' ' + cls + ' ') ? 1 : 0) + this.children.reduce((n, c) => n + c.count(cls), 0);
  }
}
const fakeDoc = { createElement: (tag) => new Node_(tag) };

function mount(opts) {
  const host = new Node_('div');
  const events = { change: [], commit: [] };
  const p = createColorPicker(host, Object.assign({
    onChange: (h) => events.change.push(h), onCommit: (h) => events.commit.push(h),
  }, opts));
  const q = (c) => host.find(c);
  return { host, p, events, q };
}

t('smoke: builds the expected structure and initial value', () => {
  const { p, q, host } = mount({ value: '#7f56d9' });
  assert.equal(p.get(), '#7F56D9FF');
  assert.equal(q('ecp-hex').value, '#7F56D9');
  assert.equal(q('ecp-opacity').value, '100');
  assert.equal(host.count('ecp-slider'), 2);
  assert.equal(q('ecp-slider-hue').getAttribute('role'), 'slider');
  assert.equal(q('ecp-slider-alpha').getAttribute('aria-valuenow'), '100');
  assert.equal(host.count('ecp-preset'), 0);
});
t('smoke: invalid initial value falls back to the default amber', () => {
  assert.equal(mount({ value: 'nope' }).p.get(), '#FFB000FF');
});
t('smoke: #rrggbbaa initial value sets opacity', () => {
  const { p, q } = mount({ value: '#7F56D980' });
  assert.equal(p.get(), '#7F56D980');
  assert.equal(q('ecp-opacity').value, '50');
});
t('hue drag: pointer down/move/up maps to hue, keeps S and V, commits once', () => {
  const { p, q, events } = mount({ value: '#ff0000' });
  const s = q('ecp-slider-hue');
  s.rect = { left: 0, width: 318 }; // usable track = 300 (thumb 18)
  s.fire('pointerdown', { button: 0, pointerId: 1, clientX: 9 + 100 });
  assert.equal(s.captured, true);
  assert.equal(p.get(), toHex({ ...hsvToRgb(100 / 300 * 359, 1, 1), a: 1 }));
  s.fire('pointermove', { clientX: 9 + 200 });
  assert.equal(p.get(), toHex({ ...hsvToRgb(200 / 300 * 359, 1, 1), a: 1 }));
  assert.equal(events.commit.length, 0);
  s.fire('pointerup', {});
  assert.equal(events.commit.length, 1);
  s.fire('pointermove', { clientX: 9 });
  assert.equal(events.change.length, 2, 'moves after release are ignored');
});
t('hue drag keeps S/V of a muted colour', () => {
  const { p, q } = mount({ value: '#805040' });
  const before = rgbToHsv(0x80, 0x50, 0x40);
  const s = q('ecp-slider-hue');
  s.rect = { left: 0, width: 318 };
  s.fire('pointerdown', { button: 0, pointerId: 1, clientX: 9 + 150 });
  const c = parseHex(p.get());
  const after = rgbToHsv(c.r, c.g, c.b);
  assert.ok(Math.abs(after.s - before.s) < 0.02 && Math.abs(after.v - before.v) < 0.02);
  assert.ok(Math.abs(after.h - 180) < 2);
});
t('hue on a grey colour uses S=0.75 V=0.85', () => {
  const { p, q } = mount({ value: '#808080' });
  const s = q('ecp-slider-hue');
  s.rect = { left: 0, width: 318 };
  s.fire('pointerdown', { button: 0, pointerId: 1, clientX: 9 });
  const c = parseHex(p.get());
  const hsv = rgbToHsv(c.r, c.g, c.b);
  assert.ok(Math.abs(hsv.s - 0.75) < 0.02 && Math.abs(hsv.v - 0.85) < 0.02, JSON.stringify(hsv));
});
t('hue keyboard: arrows 1 / shift 10, aria-valuenow follows, Home/End', () => {
  const { p, q, events } = mount({ value: '#ff0000' });
  const s = q('ecp-slider-hue');
  s.fire('keydown', { key: 'ArrowRight' });
  assert.equal(s.getAttribute('aria-valuenow'), '1');
  s.fire('keydown', { key: 'ArrowRight', shiftKey: true });
  assert.equal(s.getAttribute('aria-valuenow'), '11');
  s.fire('keydown', { key: 'ArrowLeft' });
  assert.equal(s.getAttribute('aria-valuenow'), '10');
  s.fire('keydown', { key: 'End' });
  assert.equal(s.getAttribute('aria-valuenow'), '359');
  s.fire('keydown', { key: 'Home' });
  assert.equal(s.getAttribute('aria-valuenow'), '0');
  assert.equal(events.commit.length, 5);
  s.fire('keydown', { key: 'x' });
  assert.equal(events.commit.length, 5);
  assert.equal(p.get(), '#FF0000FF');
});
t('alpha slider: drag and keys map to 0..100 and to the hex alpha byte', () => {
  const { p, q } = mount({ value: '#ff0000' });
  const s = q('ecp-slider-alpha');
  s.rect = { left: 0, width: 318 };
  s.fire('pointerdown', { button: 0, pointerId: 1, clientX: 9 + 150 });
  assert.equal(s.getAttribute('aria-valuenow'), '50');
  assert.equal(p.get(), '#FF000080');
  s.fire('pointerup', {});
  s.fire('keydown', { key: 'ArrowDown', shiftKey: true });
  assert.equal(s.getAttribute('aria-valuenow'), '40');
  assert.equal(q('ecp-opacity').value, '40');
  s.fire('keydown', { key: 'Home' });
  assert.equal(p.get(), '#FF000000');
});
t('hex input: valid values apply live, alpha form sets opacity, shorthand ok', () => {
  const { p, q, events } = mount({ value: '#000000' });
  const h = q('ecp-hex');
  h.value = '#f80'; h.fire('input', {});
  assert.equal(p.get(), '#FF8800FF');
  h.value = '#11223344'; h.fire('input', {});
  assert.equal(p.get(), '#11223345');
  assert.equal(q('ecp-opacity').value, '27');
  assert.equal(events.commit.length, 0);
  h.fire('keydown', { key: 'Enter' });
  assert.equal(events.commit.length, 1);
  assert.equal(h.value, '#112233');
});
t('hex input: invalid shows the inline message and keeps the last valid colour', () => {
  const { p, q, events } = mount({ value: '#123456', labels: { invalid: 'Couleur invalide' } });
  const h = q('ecp-hex'), err = q('ecp-error');
  assert.equal(err.hidden, true);
  h.value = '#12zz56'; h.fire('input', {});
  assert.equal(p.get(), '#123456FF');
  h.fire('keydown', { key: 'Enter' });
  assert.equal(err.hidden, false);
  assert.equal(err.textContent, 'Couleur invalide');
  assert.ok(h.classList.contains('ecp-bad'));
  assert.equal(p.get(), '#123456FF');
  assert.equal(events.commit.length, 0);
  h.value = '#abcdef'; h.fire('input', {});
  assert.equal(err.hidden, true);
  assert.ok(!h.classList.contains('ecp-bad'));
  assert.equal(p.get(), '#ABCDEFFF');
});
t('hex input: blur with invalid text errors, Escape restores', () => {
  const { p, q } = mount({ value: '#123456' });
  const h = q('ecp-hex');
  h.value = 'xyz'; h.fire('blur', {});
  assert.equal(q('ecp-error').hidden, false);
  h.fire('keydown', { key: 'Escape' });
  assert.equal(q('ecp-error').hidden, true);
  assert.equal(h.value, '#123456');
  assert.equal(p.get(), '#123456FF');
});
t('opacity input: 0-100 accepted, out of range or text rejected, arrows step', () => {
  const { p, q } = mount({ value: '#ff0000' });
  const o = q('ecp-opacity');
  o.value = '25'; o.fire('input', {});
  assert.equal(p.get(), '#FF000040');
  o.value = '101'; o.fire('keydown', { key: 'Enter' });
  assert.equal(q('ecp-error').hidden, false);
  assert.equal(p.get(), '#FF000040');
  o.value = 'abc'; o.fire('blur', {});
  assert.equal(p.get(), '#FF000040');
  o.value = '0'; o.fire('input', {});
  assert.equal(p.get(), '#FF000000');
  assert.equal(q('ecp-error').hidden, true);
  o.fire('keydown', { key: 'ArrowUp', shiftKey: true });
  assert.equal(o.value, '10');
});
t('presets: at most 8 valid ones, click applies and commits, aria-pressed follows', () => {
  const list = ['#ffb000', '#c8452f', '#2f6f8f', '#3f7d3a', '#ece5d2', '#1b1d17', '#7f56d9', '#ffffff', '#000000', 'bad'];
  const { p, q, host, events } = mount({ value: '#000000', presets: list });
  assert.equal(host.count('ecp-preset'), 8);
  const btns = host.find('ecp-presets').children;
  btns[1].fire('click', {});
  assert.equal(p.get(), '#C8452FFF');
  assert.equal(events.commit.at(-1), '#C8452FFF');
  assert.equal(btns[1].getAttribute('aria-pressed'), 'true');
  assert.equal(btns[0].getAttribute('aria-pressed'), 'false');
});
t('set() updates without callbacks; bad input is refused; destroy removes and detaches', () => {
  const { p, q, host, events } = mount({ value: '#000000' });
  const s = q('ecp-slider-hue');
  assert.equal(p.set('#00ff00'), true);
  assert.equal(p.get(), '#00FF00FF');
  assert.equal(p.set('garbage'), false);
  assert.equal(p.get(), '#00FF00FF');
  assert.equal(events.change.length + events.commit.length, 0);
  p.destroy();
  assert.equal(host.children.length, 0);
  s.fire('keydown', { key: 'ArrowRight' });
  assert.equal(events.change.length, 0);
});
t('grey hex keeps the previous hue so the thumb does not jump', () => {
  const { p, q } = mount({ value: '#0000ff' });
  const hue = q('ecp-slider-hue');
  assert.equal(hue.getAttribute('aria-valuenow'), '240');
  p.set('#808080');
  assert.equal(hue.getAttribute('aria-valuenow'), '240');
});

console.log('\ncolorpicker: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
