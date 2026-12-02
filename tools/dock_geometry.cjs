'use strict';
// Measures every literal label of the generated Eden UI against the width of its control.
//
//   node tools/dock_geometry.cjs
//
// check_dialog.cjs checks wiring, not size; this one catches labels that are cut off
// (a control with Eden's default font is as tall as the button itself).
//
// Model (a conservative estimate, not the engine's text layout):
//   unit        one grid unit = pixelW * pixelGrid * 0.5 (what x / w are written in)
//   font        sizeEx N means a glyph row N units high (sizeEx = "N * (1/(getResolution select 3)) * pixelGrid * 0.5")
//   char width  0.52 * font on average for Eden's Roboto Condensed; ALL CAPS counts 0.62
//   languages   x1.15 on top, so a French label (which runs longer than English) must fit too
//   padding     2 units (buttons), 1 unit (tabs, which are narrow by design)
// A control that carries text and no explicit sizeEx is an error: it would inherit Eden's big
// font, which is exactly the bug. Picture buttons (text is a path), multi-line statics and
// listboxes are not measured.
// Texts are $STR_EEM_... references (tools/gen_dock.cjs): each is measured in EVERY language of
// i18n/strings.json at its real length (no x1.15). A literal word left in the generated UI, or a
// reference strings.json does not resolve, is an error: it would show untranslated. Labels built at
// run time (DYNAMIC below: toggles, the language switch) are measured too, in every language.
const fs = require('fs');
const path = require('path');

const CFG = path.join(__dirname, '..', 'addon', 'config.cpp');
const STRINGS = path.join(__dirname, '..', 'i18n', 'strings.json');
const BEGIN = '// <<EEM-UI-BEGIN';
const END = '// EEM-UI-END>>';
const CHAR = 0.52, CAPS = 0.62, LANG = 1.15;
// Eden's entity tree (right panel) uses sizeEx 3.96, its default text 4.32 (config dump of 3den.pbo).
const EDEN_LIST = 3.96;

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

function need(label, font, pad, lang) {
  let w = 0;
  for (const ch of label) w += font * (/[A-Z]/.test(ch) && label === label.toUpperCase() ? CAPS : CHAR);
  return w * (lang === undefined ? LANG : lang) + pad;
}

const LANGS = (strings) => Object.keys(strings).filter((l) => /^[a-z]{2}$/.test(l));
/** "$STR_EEM_eden_X_tip" -> { lang: text } from strings.json, or null when it is not a reference. */
function resolveStr(v, strings, byId) {
  if (!v || !v.startsWith('$STR_')) return null;
  const key = byId.get(v.slice(1));
  if (!key) return {};
  const out = {};
  for (const l of LANGS(strings)) out[l] = strings[l][key];
  return out;
}
function idIndex(strings) {
  const m = new Map();
  for (const k of Object.keys(strings.en || {})) m.set('STR_EEM_' + k.replace(/\./g, '_'), k);
  return m;
}
// Texts that are not words and stay literal: the name, the fold / unfold glyphs, a URL of the
// credits page (GitHub, Steam Workshop, Discord), and each
// language's own name in the language menu.
const RAW = (t, strings) => t === 'EEM' || t === '-' || t === 'x' || t === '+' || t === '«' || t === '»' ||
  /^(github\.com\/|steamcommunity\.com\/sharedfiles\/|discord\.gg\/)/.test(t) ||
  Object.keys(strings).some((k) => k.startsWith('lang.') && strings[k] === t);
// Run-time labels: [idc, key or keys, prefix] measured on their control in every language.
const DYNAMIC = [
  [313912, ['dock.set.peers'], '[X] '], [313913, ['dock.set.active'], '[X] '], [313914, ['dock.set.toasts'], '[X] '],
  [314020, ['dock.lc.setOff', 'dock.lc.setMin:10'], ''],
  [313976, ['dock.set.mapMem'], '[X] '], [313977, ['dock.set.pingSnd'], '[X] '], [313968, ['dock.set.edenStart'], '[X] '],
  [313908, ['dock.auto.off', 'dock.auto.min:30'], ''], [313915, ['dock.side:dock.side.right', 'dock.side:dock.side.left'], ''],
  [314018, ['lang.label:lang.auto'], ''], [314031, ['dock.adv.closed', 'dock.adv.open'], ''],
  // Hosting block (fn_hostingState "view").
  [314062, ['dock.hs.mode.lan', 'dock.hs.mode.tunnel', 'dock.hs.mode.shared'], ''],
  [314064, ['dock.hs.btn.srvStart', 'dock.hs.btn.srvStop'], ''], [314065, ['dock.hs.btn.tunStart', 'dock.hs.btn.tunStop'], ''],
  [313854, ['dock.word.offline', 'dock.word.connected', 'dock.word.down', 'dock.word.session', 'dock.word.busy', 'dock.word.world'], ''], [314019, ['lang.label:lang.autoShort', 'lang.label:Français'], ''], [313881, ['dock.connect', 'dock.rejoin'], '']
];
/** One run-time label in one language: "key" or "key:arg" (arg is a key of the same language or a literal). */
function dynText(spec, strings, lang) {
  const [k, arg] = spec.split(':');
  let t = strings[lang][k];
  if (typeof t !== 'string') return null;
  if (arg !== undefined) {
    let v = strings[lang][arg];
    if (typeof v !== 'string') v = arg;
    // lang.auto wraps the longest language name: "Auto (Français)".
    if (arg === 'lang.auto') v = v.replace('%1', LANGS(strings).map((l) => strings['lang.' + l] || l).sort((x, y) => y.length - x.length)[0]);
    t = t.replace('%1', v);
  }
  return t;
}

function check(text, strings) {
  const problems = [];
  let measured = 0;
  const byId = idIndex(strings);
  const byIdc = new Map();
  for (const c of parse(text)) {
    const m = /^(\d+)$/.exec(c.props.idc || '');
    if (m) byIdc.set(Number(m[1]), c);
    // Nothing in the dock reads smaller than Eden's own list text (the entity tree, sizeEx 3.96).
    const fz = fontOf(c.props.sizeEx);
    if (fz !== null && /\/EEM_Dock\//.test(c.path) && fz < EDEN_LIST) problems.push(`${c.path}: font ${fz} is smaller than Eden's list text (${EDEN_LIST})`);
    // Tooltips: a reference that resolves in every language, never a literal sentence.
    const tip = unq(c.props.tooltip);
    if (tip) {
      const r = resolveStr(tip, strings, byId);
      if (r === null) problems.push(`${c.path}: tooltip "${tip}" is a literal, not an i18n/strings.json text (eden.${c.name}.tip)`);
      else for (const l of LANGS(strings)) if (typeof r[l] !== 'string' || r[l] === '') problems.push(`${c.path}: tooltip ${tip} has no ${l} text`);
    }
    const t = unq(c.props.text);
    if (t === null || t === '' || t.startsWith('\\')) continue;
    const r = resolveStr(t, strings, byId);
    if (r === null && !RAW(t, strings)) { problems.push(`${c.path}: text "${t}" is a literal, not an i18n/strings.json text (eden.${c.name})`); continue; }
    if (r) for (const l of LANGS(strings)) if (typeof r[l] !== 'string' || r[l] === '') problems.push(`${c.path}: ${t} has no ${l} text`);
    if (!/^(ctrlButton|ctrlStatic|ctrlButtonToolbar)$/.test(c.base)) continue;
    const style = c.props.style || '';
    if (/0x10/.test(style)) continue; // multi-line
    const w = unitsOf(c.props.w);
    if (w === null) { if (c.path.startsWith('display3DEN')) problems.push(`${c.path}: no measurable width`); continue; }
    const f = fontOf(c.props.sizeEx);
    if (f === null) { problems.push(`${c.path}: "${t}" has no explicit sizeEx (it would use Eden's default font and clip)`); continue; }
    const tab = /^EEM_Tab\d$/.test(c.name);
    const pad = c.base === 'ctrlButton' ? (tab ? 1 : 2) : 0;
    const texts = r ? Object.entries(r) : [['literal', t]];
    for (const [l, v] of texts) {
      if (typeof v !== 'string') continue;
      const n = need(v, f, pad, r ? 1 : LANG);
      measured++;
      if (n > w) problems.push(`${c.path}: ${l} "${v}" needs ${n.toFixed(1)} units at font ${f}, the control is ${w} wide`);
    }
  }
  // Run-time labels.
  let dyn = 0;
  for (const [idc, specs, prefix] of DYNAMIC) {
    const c = byIdc.get(idc);
    if (!c) { problems.push(`dynamic label: idc ${idc} is not a control of the generated UI`); continue; }
    const w = unitsOf(c.props.w), f = fontOf(c.props.sizeEx);
    if (w === null || f === null) { problems.push(`${c.path}: run-time label on a control without measurable width / sizeEx`); continue; }
    for (const sp of specs) for (const l of LANGS(strings)) {
      const t = dynText(sp, strings, l);
      if (t === null) { problems.push(`${c.path}: run-time label ${sp} has no ${l} text`); continue; }
      const n = need(prefix + t.replace(/%\d/g, '30'), f, 2, 1);
      dyn++;
      if (n > w) problems.push(`${c.path}: ${l} run-time "${prefix}${t}" (${sp}) needs ${n.toFixed(1)} units at font ${f}, the control is ${w} wide`);
    }
  }
  return { problems, measured, dyn };
}

// ---------------------------------------------------------------- no control drawn over another
// Owner's rule (0.6.0): "never a control drawn over another". Checked on the generated layout:
//   * the fixed part of the dock (header, status, primary, quick row, tabs, footer) for every
//     combination of the flags its controls use;
//   * every page, run through the JS twin of fn_dockFlow (tools/lib/dock_flow.cjs) for every
//     combination of the flags the page uses x every set of open sections x a short and a tall
//     dock, with each text row both filled and empty.
// Decor is left out: backgrounds, the title bar under its own icon and words, rules (idc -1),
// the tab underlines (drawn on purpose under their tab) and the page groups themselves.
const DF = require('./lib/dock_flow.cjs');
function combos(keys) {
  const out = [];
  for (let m = 0; m < (1 << keys.length); m++) out.push(Object.fromEntries(keys.map((k, i) => [k, !!(m & (1 << i))])));
  return out;
}
const flagsOf = (nodes) => [...new Set(nodes.flatMap((n) => (n.vis || []).map((f) => f.replace(/^!/, ''))))].sort();
function overlapCheck(G, opt) {
  const o = opt || {};
  const problems = [];
  const name = (it) => it.node.cls;
  const decor = (n) => n.idc < 0 || n.base === 'ctrlStaticBackground' || n.base === 'ctrlStaticTitle' || n.page || n.rail || (n.idc >= 314022 && n.idc <= 314025) || n.cls === 'EEM_FootRule';
  // fixed part, at the first-paint height (anchored controls placed as fn_dockLayout does)
  const fixed = G.dock.kids.filter((n) => !decor(n));
  for (const flags of combos(flagsOf(fixed))) {
    const items = fixed.filter((n) => DF.visOk(n, flags) && (n.show !== 0 || !!n.vis)).map((n) => {
      let { x, y, w, h } = n;
      if (n.anchor) { const [k, a, b] = n.anchor; if (k === 's') { y = a; h = G.HN - a - b; } else { y = G.HN - a; h = b; } }
      return { node: n, x, y, w, h };
    });
    for (const [a, b] of DF.overlaps(items)) problems.push(`fixed dock: ${name(a)} and ${name(b)} overlap (flags ${JSON.stringify(flags)})`);
    if (problems.length > 20) break;
  }
  // pages
  const pages = o.pages || G.PAGES;
  let flows = 0;
  for (const [idc, p] of pages) {
    const nodes = p.rows.flatMap((r) => r.nodes);
    const fk = flagsOf(nodes);
    const secs = p.rows.filter((r) => r.sec).map((r) => r.sec);
    const opens = combos(secs).map((c) => secs.filter((s) => c[s]));
    const seen = new Set();
    for (const flags of combos(fk)) {
      for (const open of opens) {
        for (const empty of [false, true]) {
          for (const gh of [o.short || 40, 160]) {
            const items = DF.flow(p, gh, flags, () => (empty ? '' : 'x'), open, G);
            flows++;
            for (const [a, b] of DF.overlaps(items)) {
              const k = `${idc}:${name(a)}:${name(b)}`;
              if (seen.has(k)) continue;
              seen.add(k);
              problems.push(`page ${idc}: ${name(a)} and ${name(b)} overlap (flags ${JSON.stringify(flags)}, open ${open.join('+') || 'none'}, height ${gh})`);
            }
            // a fill row never shrinks under its minimum, and nothing has a height <= 0
            for (const it of items) if (!(it.h > 0) || !(it.w > 0)) problems.push(`page ${idc}: ${name(it)} has no size (${it.w} x ${it.h})`);
          }
        }
      }
    }
  }
  return { problems, flows };
}

module.exports = { check, parse, overlapCheck };

if (require.main === module) {
  const cfg = fs.readFileSync(CFG, 'utf8');
  const strings = JSON.parse(fs.readFileSync(STRINGS, 'utf8'));
  const r = check(cfg, strings);
  // Negative cases: an over-long French label, a literal word and an unresolved reference must be
  // reported, or the checks above measure nothing.
  const tab = cfg.replace(/(class EEM_Tab0 : ctrlButton \{[\s\S]*?text = )"[^"]*"/, '$1"$STR_EEM_eden_EEM_Tab0"');
  const longFr = JSON.parse(JSON.stringify(strings));
  longFr.fr['eden.EEM_Tab0'] = 'Un libellé beaucoup trop long pour un onglet';
  if (!check(tab, longFr).problems.some((p) => /EEM_Tab0: fr/.test(p))) r.problems.push('self-check: an over-long French label was not reported');
  const lit = cfg.replace(/(class EEM_Tab0 : ctrlButton \{[\s\S]*?text = )"[^"]*"/, '$1"Session"');
  if (!check(lit, strings).problems.some((p) => /EEM_Tab0: text "Session" is a literal/.test(p))) r.problems.push('self-check: an untranslated literal text was not reported');
  const noFr = JSON.parse(JSON.stringify(strings));
  delete noFr.fr['eden.EEM_Tab0.tip'];
  if (!check(cfg, noFr).problems.some((p) => /has no fr text/.test(p))) r.problems.push('self-check: a missing French tooltip was not reported');
  const small = cfg.replace(/(class EEM_Tab0 : ctrlButton \{[\s\S]*?sizeEx = )"[0-9.]+ \*/, '$1"2.6 *');
  if (!check(small, strings).problems.some((p) => /EEM_Tab0: font 2\.6 is smaller/.test(p))) r.problems.push('self-check: a dock font smaller than Eden\'s list text was not reported');
  // Overlap: the generated layout, then a negative case (a row whose height is negative pulls the
  // next row over it) that must be reported.
  const G = require('./gen_dock.cjs');
  const ov = overlapCheck(G);
  r.problems.push(...ov.problems);
  const bad = JSON.parse(JSON.stringify(G.PAGES[4][1].rows.slice(0, 4)));
  bad[1].h = -3;
  const negOv = overlapCheck(G, { pages: [[1, { rows: bad }]] });
  if (!negOv.problems.some((p) => /overlap/.test(p))) r.problems.push('self-check: two overlapping rows were not reported');
  for (const p of r.problems) console.error('dock_geometry: ' + p);
  if (r.problems.length) { console.error(`dock_geometry: ${r.problems.length} problem(s)`); process.exit(1); }
  console.log(`dock_geometry: ${r.measured} label measurements fit their controls in ${LANGS(strings).join(' + ')}, ${r.dyn} run-time labels fit too, no literal text or tooltip; no overlap in ${ov.flows} page layouts and the fixed part`);
}
