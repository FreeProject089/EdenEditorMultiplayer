'use strict';
// Measures every literal label of the generated Eden UI against the width of its control.
//
//   node tools/dock_geometry.cjs      (tools/check.bat runs it; it also self-checks its negative cases)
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
// Texts are $STR_EEM_... references (tools/gen_dock.cjs): each is measured in EVERY shipped language
// (tools/lib/langs.cjs: i18n/strings.json and i18n/<code>.json) at its real length (no x1.15); a CJK
// or full-width character counts one font height. A problem names its key in [brackets]. A literal
// word left in the generated UI, or a reference the tables do not resolve, is an error: it would
// show untranslated. Labels built at run time (DYNAMIC below: toggles, the language switch) are
// measured too, in every language.
const fs = require('fs');
const path = require('path');

const CFG = path.join(__dirname, '..', 'addon', 'config.cpp');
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

const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
function need(label, font, pad, lang) {
  let w = 0;
  for (const ch of label) w += font * (WIDE.test(ch) ? 1 : /[A-Z]/.test(ch) && label === label.toUpperCase() ? CAPS : CHAR);
  return w * (lang === undefined ? LANG : lang) + pad;
}

// strings.$only (set by languageProblems) limits the measures to some languages.
const LANGS = (strings) => strings.$only || Object.keys(strings).filter((l) => /^[a-z]{2,3}$/.test(l) && strings[l] && typeof strings[l] === 'object');
const ALL_LANGS = (strings) => Object.keys(strings).filter((l) => /^[a-z]{2,3}$/.test(l) && strings[l] && typeof strings[l] === 'object');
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
// Texts that are not words and stay literal: the name, the fold / unfold glyphs, the Help "?", a URL of the
// credits page (website, GitHub, Steam Workshop, Discord, Ko-fi), and each
// language's own name in the language menu.
const RAW = (t, strings) => t === 'EEM' || t === '-' || t === 'x' || t === '+' || t === '?' || t === '«' || t === '»' ||
  /^(github\.com\/|steamcommunity\.com\/sharedfiles\/|discord\.gg\/|ko-fi\.com\/|edeneditor-multiplayer\.netlify\.app$)/.test(t) ||
  Object.keys(strings).some((k) => k.startsWith('lang.') && strings[k] === t);
// Run-time labels: [idc, key or keys, prefix] measured on their control in every language. The table
// lives in tools/gen_dock.cjs (DYN), which also sizes the Compact width from it.
const DYNAMIC = () => require('./gen_dock.cjs').DYN.concat([[313881, ['dock.connect', 'dock.rejoin'], '']]);
/** One run-time label in one language: "key" or "key:arg" (arg is a key of the same language or a literal). */
function dynText(spec, strings, lang) {
  const [k, arg] = spec.split(':');
  let t = strings[lang][k];
  if (typeof t !== 'string') return null;
  if (arg !== undefined) {
    let v = strings[lang][arg];
    if (typeof v !== 'string') v = arg;
    // lang.auto wraps the longest language name: "Auto (Français)".
    if (arg === 'lang.auto') v = v.replace('%1', ALL_LANGS(strings).map((l) => strings['lang.' + l] || l).sort((x, y) => y.length - x.length)[0]);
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
      if (n > w) problems.push(`${c.path}: ${l} "${v}" needs ${n.toFixed(1)} units at font ${f}, the control is ${w} wide${r ? ' [' + byId.get(t.slice(1)) + ']' : ''}`);
    }
  }
  // Run-time labels.
  let dyn = 0;
  for (const [idc, specs, prefix] of DYNAMIC()) {
    const c = byIdc.get(idc);
    if (!c) { problems.push(`dynamic label: idc ${idc} is not a control of the generated UI`); continue; }
    const w = unitsOf(c.props.w), f = fontOf(c.props.sizeEx);
    if (w === null || f === null) { problems.push(`${c.path}: run-time label on a control without measurable width / sizeEx`); continue; }
    for (const sp of specs) for (const l of LANGS(strings)) {
      const t = dynText(sp, strings, l);
      if (t === null) { problems.push(`${c.path}: run-time label ${sp} has no ${l} text`); continue; }
      const n = need(prefix + t.replace(/%\d/g, '30'), f, 2, 1);
      dyn++;
      if (n > w) problems.push(`${c.path}: ${l} run-time "${prefix}${t}" [${sp.split(':')[0]}] needs ${n.toFixed(1)} units at font ${f}, the control is ${w} wide`);
    }
  }
  return { problems, measured, dyn };
}

// No control drawn over another
// Owner's rule (0.6.0): "never a control drawn over another". Checked on the generated layout at
// each panel width (Compact, Normal, Wide):
//   * the fixed part (header, tabs, footer) for every combination of the flags its controls use;
//   * every page, run through the JS twin of fn_dockFlow (tools/lib/dock_flow.cjs) for every
//     combination of the flags the page uses x each card open (or none) x a short and a tall dock,
//     with each text row both filled and empty.
// Decor is left out: backgrounds, the title bar, rules, the tab underlines and the page groups.
const DF = require('./lib/dock_flow.cjs');
function combos(keys) {
  const out = [];
  for (let m = 0; m < (1 << keys.length); m++) out.push(Object.fromEntries(keys.map((k, i) => [k, !!(m & (1 << i))])));
  return out;
}
const flagsOf = (nodes) => [...new Set(nodes.flatMap((n) => (n.vis || []).map((f) => f.replace(/^!/, ''))))].sort();
const decor = (n) => n.idc < 0 || n.base === 'ctrlStaticBackground' || n.base === 'ctrlStaticTitle' || n.page || n.rail ||
  (n.idc >= 314022 && n.idc <= 314024) || /Rule$/.test(n.cls);
function fixedItems(G, flags, W) {
  return G.dock.kids.filter((n) => !decor(n) && DF.visOk(n, flags) && (n.show !== 0 || !!n.vis)).map((n) => {
    let y = n.y, h = n.h;
    const [x, w] = G.placeX(n, W);
    if (n.anchor) { const [k, a, b] = n.anchor; if (k === 's') { y = a; h = G.HN - a - b; } else { y = G.HN - a; h = b; } }
    return { node: n, x, y, w, h };
  });
}
function overlapCheck(G, opt) {
  const o = opt || {};
  const geom = o.geom || G.GEOM;
  const problems = [];
  const name = (it) => it.node.cls;
  const widths = Object.entries(G.WIDTHS);
  const fixed = G.dock.kids.filter((n) => !decor(n));
  for (const [wn, W] of widths) {
    for (const flags of combos(flagsOf(fixed))) {
      for (const [a, b] of DF.overlaps(fixedItems(G, flags, W))) problems.push(`fixed dock (${wn}): ${name(a)} and ${name(b)} overlap (flags ${JSON.stringify(flags)})`);
    }
  }
  const pages = o.pages || G.PAGES;
  let flows = 0;
  for (const [idc, p] of pages) {
    const nodes = p.rows.flatMap((r) => r.nodes);
    const fk = flagsOf(nodes);
    const opens = [[]].concat(p.rows.filter((r) => r.kind === 'card').map((r) => [r.key]));
    const seen = new Set();
    for (const [wn, W] of widths) {
      for (const flags of combos(fk)) {
        for (const open of opens) {
          for (const empty of [false, true]) {
            for (const gh of [o.short || 40, 160]) {
              const items = DF.flow(p, gh, flags, () => (empty ? '' : 'x'), open, geom, W);
              flows++;
              for (const [a, b] of DF.overlaps(items)) {
                const k = `${idc}:${name(a)}:${name(b)}`;
                if (seen.has(k)) continue;
                seen.add(k);
                problems.push(`page ${idc} (${wn}): ${name(a)} and ${name(b)} overlap (flags ${JSON.stringify(flags)}, open ${open.join('+') || 'none'}, height ${gh})`);
              }
              for (const it of items) {
                if (!(it.h > 0) || !(it.w > 0)) {
                  const k = `${idc}:size:${name(it)}`;
                  if (!seen.has(k)) { seen.add(k); problems.push(`page ${idc} (${wn}): ${name(it)} has no size (${it.w} x ${it.h})`); }
                }
              }
            }
          }
        }
      }
    }
  }
  return { problems, flows };
}

// No scrolling at 1080p
// One grid unit is pixelGrid / 2 pixels and pixelGrid follows the screen height and the UI size, so
// the dock's height in units depends on the UI size only: about 224 units between Eden's toolbar and
// status bar at Normal (1024x768, 1920x1080 and 3440x1440 alike), 276 at Small, 187 at Large.
// A page body has that height - bodyY - footer. In each named state, with the card the state
// opens and with any single card open, every page must fit without scrolling (lists shrink to their
// minimum first).
const H1080 = 224;
const STATES = {
  offline: {},
  connected: { on: true },
  hostLan: { on: true, inS: true, host: true, roleHost: true },
  hostTunnel: { on: true, inS: true, host: true, roleHost: true, hx: true, hmTunnel: true },
  member: { on: true, inS: true },
  // The host switched restoring off for editors: the versions card carries the line that says so.
  memberNoRestore: { on: true, inS: true, noRest: true },
  merge: { on: true, inS: true, pend: true },
  missionChanged: { on: true, inS: true, mch: true, mfc: true },
  world: { on: true, inS: true, world: true, sw: false, stay: true },
  // Mod compatibility page with every row slot and the "more" line shown, as host and as member.
  addonsHost: { on: true, inS: true, host: true, roleHost: true, ad0: true, ad1: true, ad2: true, ad3: true, adMore: true },
  addonsMember: { on: true, inS: true, ad0: true, ad1: true, ad2: true, ad3: true, adMore: true },
  unsynced: { on: true, inS: true, host: true, un: true, unSel: true, unAct: true },
  unsyncedEmpty: { on: true, inS: true },
  // Import session: the file list, then a file looked at with every warning line.
  importPick: { on: true, inS: true, imp: true },
  importReady: { on: true, inS: true, imp: true, impReady: true, impCan: true, impSwap: true },
  // Problem report with every option the new backend may offer, and its result shown.
  reportIdle: { on: true, repDumps: true, repMission: true, repPerf: true, repIdle: true, repPlan: true },
  reportError: { on: true, repDumps: true, repMission: true, repPerf: true, repIdle: true, repRes: true },
  reportDone: { on: true, repDumps: true, repMission: true, repPerf: true, repRes: true, repDone: true }
};
function scrollCheck(G, opt) {
  const o = opt || {};
  const geom = o.geom || G.GEOM;
  const gh = (o.height || H1080) - G.BODY_Y - G.FOOT;
  const problems = [];
  let n = 0;
  for (const [idc, p] of o.pages || G.PAGES) {
    const pi = idc - 313870;
    for (const [sn, flags] of Object.entries(STATES)) {
      const st = Object.assign({}, flags);
      const opens = [[DF.defaultOpen(pi, st)].filter(Boolean)].concat(p.rows.filter((r) => r.kind === 'card').map((r) => [r.key]));
      for (const open of opens) {
        for (const [wn, W] of Object.entries(G.WIDTHS)) {
          const items = DF.flow(p, gh, flags, () => 'x', open, geom, W);
          n++;
          if (items.fillMinNatural > gh + 0.01) {
            problems.push(`page ${idc} (${wn}), state ${sn}, open ${open.join('+') || 'none'}: needs ${items.fillMinNatural.toFixed(1)} units, ${gh.toFixed(1)} available at 1080p (the page would scroll)`);
            break;
          }
        }
      }
    }
  }
  return { problems, n };
}

/** Every dock.next.* text (and the group warning shown in its place) fits the two lines of the
 *  next-step control at the Compact width and starts with the language's "Next: " prefix. */
function headerCheck(G, strings) {
  const problems = [];
  const w = G.W - 2 * G.G_SIDE;
  for (const l of LANGS(strings)) {
    const pre = (strings[l]['dock.next.offline'] || '').split(':')[0] + ':';
    for (const k of Object.keys(strings[l]).filter((x) => x.startsWith('dock.next.')).concat(['dock.groups.warn'])) {
      const t = (strings[l][k] || '').replace(/%\d/g, 'Altis-30');
      if (k.startsWith('dock.next.') && !t.startsWith(pre)) problems.push(`header: ${l} ${k} does not start with "${pre}"`);
      const n = need(t, G.F.next, 0, 1);
      if (n > 2 * w * 0.92) problems.push(`header: ${l} ${k} needs ${n.toFixed(1)} units, two lines of the next-step line hold ${(2 * w * 0.92).toFixed(1)}`);
    }
    for (const k of ['switch', 'delete', 'restore', 'kick', 'role', 'safety', 'shrink'].map((x) => 'dock.confirm.' + x)) {
      const n = need((strings[l][k] || '').replace(/%\d/g, 'Altis-30'), G.F.small, 0, 1);
      if (n > 2 * w * 0.92) problems.push(`confirm: ${l} ${k} needs ${n.toFixed(1)} units, the two-line question holds ${(2 * w * 0.92).toFixed(1)}`);
    }
  }
  return problems;
}

/** Label problems of some languages only (a new language's file), measured against the layout en
 *  and fr give (addon/config.cpp as committed): every message names its key. */
function languageProblems(strings, langs) {
  const G = require('./lib/langs.cjs').baseline(() => require('./gen_dock.cjs'));
  const only = Object.assign({}, strings, { $only: langs });
  const r = check(fs.readFileSync(CFG, 'utf8'), only);
  // Only what these languages cause: a literal left in the layout is dock_geometry's own report.
  const mine = (p) => langs.some((l) => p.includes(`: ${l} "`) || p.includes(`: ${l} run-time`) || p.startsWith(`header: ${l} `) || p.startsWith(`confirm: ${l} `) || p.includes(` has no ${l} text`));
  return r.problems.concat(headerCheck(G, only)).filter(mine);
}

module.exports = { check, parse, overlapCheck, scrollCheck, headerCheck, languageProblems };

if (require.main === module) {
  const cfg = fs.readFileSync(CFG, 'utf8');
  const strings = require('./lib/langs.cjs').assertClean(require('./lib/langs.cjs').load(), 'dock_geometry').src;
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
  // Overlap and scrolling on the generated layout, then negative cases (rows pulled over each other
  // by a negative gap; a page taller than the dock) that must be reported.
  const G = require('./gen_dock.cjs');
  const ov = overlapCheck(G);
  r.problems.push(...ov.problems);
  const sc = scrollCheck(G);
  r.problems.push(...sc.problems);
  const uiSmall = scrollCheck(G, { height: 276 });
  r.problems.push(...uiSmall.problems.map((p) => p.replace('at 1080p', 'at UI size Small')));
  const large = scrollCheck(G, { height: 187 });
  r.problems.push(...large.problems.map((p) => p.replace('at 1080p', 'at UI size Large')));
  // Header: the next-step line has two lines at the Compact width and starts with the prefix of
  // dock.next.offline ("Next: "), in every language.
  const head = headerCheck(G, strings);
  r.problems.push(...head);
  const longNext = JSON.parse(JSON.stringify(strings));
  longNext.en['dock.next.connected'] = 'Next: ' + 'a very long next step '.repeat(8);
  if (!headerCheck(G, longNext).some((p) => /dock\.next\.connected/.test(p))) r.problems.push('self-check: an over-long next-step line was not reported');
  const longAsk = JSON.parse(JSON.stringify(strings));
  longAsk.fr['dock.confirm.kick'] = longAsk.fr['dock.confirm.restore'].repeat(2);
  if (!headerCheck(G, longAsk).some((p) => /dock\.confirm\.kick/.test(p))) r.problems.push('self-check: an over-long confirmation was not reported');
  const negOv = overlapCheck(G, { pages: [G.PAGES[4]], geom: Object.assign({}, G.GEOM, { GAP: -8 }) });
  if (!negOv.problems.some((p) => /overlap/.test(p))) r.problems.push('self-check: two overlapping rows were not reported');
  const tall = { rows: G.PAGES[3][1].rows.concat([{ kind: 'row', nodes: [{ cls: 'EEM_Tall', idc: 1 }], h: 400, in: '' }]) };
  if (!scrollCheck(G, { pages: [[313873, tall]] }).problems.some((p) => /would scroll/.test(p))) r.problems.push('self-check: a page taller than the dock was not reported');
  for (const p of r.problems) console.error('dock_geometry: ' + p);
  if (r.problems.length) { console.error(`dock_geometry: ${r.problems.length} problem(s)`); process.exit(1); }
  console.log(`dock_geometry: ${r.measured} label measurements fit their controls in ${LANGS(strings).join(' + ')}, ${r.dyn} run-time labels fit too, no literal text or tooltip; no overlap in ${ov.flows} page layouts and the fixed part at ${Object.keys(G.WIDTHS).join(' / ')} width, no page scrolls at UI size Small, Normal or Large in ${sc.n + uiSmall.n + large.n} state layouts; the next-step line and every confirmation fit two lines in every language`);
}
