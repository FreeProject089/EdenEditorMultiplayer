'use strict';
// Measures every literal label of the generated Eden UI against the width of its control.
//
//   node tools/dock_geometry.cjs
//
// WHY. The dock once shipped with Eden's default button font (as tall as the 5-unit button), so
// "MY COPY", "SAVE VER", "BRANCH" and "SETTINGS" were cut off, and nothing in the repo could
// tell (check_dialog.cjs checks wiring, not size). tools/config_geometry.py does the same for
// the old fallback dialog; this one reads the dock block of addon/config.cpp.
//
// MODEL (an estimate, not the engine's text layout: it is conservative on purpose):
//   unit        one grid unit = pixelW * pixelGrid * 0.5 (what x / w are written in)
//   font        sizeEx N means a glyph row N units high (sizeEx = "N * (1/(getResolution select 3)) * pixelGrid * 0.5")
//   char width  0.52 * font on average for Eden's Roboto Condensed; ALL CAPS counts 0.62
//   languages   x1.15 on top, so a French label (which runs longer than English) must fit too
//   padding     2 units (buttons), 1 unit (tabs, which are narrow by design)
// A control that carries text and no explicit sizeEx is an error: it would inherit Eden's big
// font, which is exactly the bug. Picture buttons (text is a path), multi-line statics and
// listboxes are not measured.
const fs = require('fs');
const path = require('path');

const CFG = path.join(__dirname, '..', 'addon', 'config.cpp');
const BEGIN = '// <<EEM-UI-BEGIN';
const END = '// EEM-UI-END>>';
const CHAR = 0.52, CAPS = 0.62, LANG = 1.15;

function parse(text) {
  const a = text.indexOf(BEGIN), b = text.indexOf(END);
  if (a < 0 || b < 0) throw new Error('markers not found in config.cpp');
  const lines = text.slice(a, b).split('\n');
  const stack = [], out = [];
  for (const raw of lines) {
    const line = raw.trim();
    let m = /^class\s+(\w+)\s*(?::\s*(\w+))?\s*\{$/.exec(line);
    if (m) { const c = { name: m[1], base: m[2] || '', props: {}, path: stack.map((s) => s.name).concat(m[1]).join('/') }; stack.push(c); out.push(c); continue; }
    if (/^\};?$/.test(line)) { stack.pop(); continue; }
    m = /^(\w+)(\[\])?\s*=\s*(.*?);$/.exec(line);
    if (m && stack.length) stack[stack.length - 1].props[m[1]] = m[3];
  }
  return out;
}

const unitsOf = (v) => { const m = /^"\s*([0-9.]+)\s*\*\s*\(pixelW \* pixelGrid \* 0\.50\)"$/.exec(v || ''); return m ? Number(m[1]) : null; };
const fontOf = (v) => { const m = /^"\s*([0-9.]+)\s*\*\s*\(1 \/ \(getResolution select 3\)\) \* pixelGrid \* 0\.5"$/.exec(v || ''); return m ? Number(m[1]) : null; };
const unq = (v) => { const m = /^"(.*)"$/.exec(v || ''); return m ? m[1].replace(/""/g, '"') : null; };

function need(label, font, pad) {
  let w = 0;
  for (const ch of label) w += font * (/[A-Z]/.test(ch) && label === label.toUpperCase() ? CAPS : CHAR);
  return w * LANG + pad;
}

function check(text) {
  const problems = [];
  let measured = 0;
  for (const c of parse(text)) {
    const t = unq(c.props.text);
    if (t === null || t === '' || t.startsWith('\\')) continue;
    if (!/^(ctrlButton|ctrlStatic|ctrlButtonToolbar)$/.test(c.base)) continue;
    const style = c.props.style || '';
    if (/0x10/.test(style)) continue; // multi-line
    const w = unitsOf(c.props.w);
    if (w === null) { if (c.path.startsWith('display3DEN')) problems.push(`${c.path}: no measurable width`); continue; }
    const f = fontOf(c.props.sizeEx);
    if (f === null) { problems.push(`${c.path}: "${t}" has no explicit sizeEx (it would use Eden's default font and clip)`); continue; }
    const tab = /^EEM_Tab\d$/.test(c.name);
    const pad = c.base === 'ctrlButton' ? (tab ? 1 : 2) : 0;
    const n = need(t, f, pad);
    measured++;
    if (n > w) problems.push(`${c.path}: "${t}" needs ${n.toFixed(1)} units at font ${f}, the control is ${w} wide`);
  }
  return { problems, measured };
}

module.exports = { check, parse };

if (require.main === module) {
  const r = check(fs.readFileSync(CFG, 'utf8'));
  for (const p of r.problems) console.error('dock_geometry: ' + p);
  if (r.problems.length) { console.error(`dock_geometry: ${r.problems.length} problem(s)`); process.exit(1); }
  console.log(`dock_geometry: ${r.measured} labels fit their controls`);
}
