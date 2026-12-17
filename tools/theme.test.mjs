'use strict';
// theme/tokens.json is the single source of colour and size for Eden (SQF), the
// native app (Rust), the server console (CSS) and the server. Regenerates the derived files and fails on any
// hand-edit or drift, and keeps a floor under the type scale.
//   node tools/theme.test.mjs        (tools/check.bat runs it)
// It runs tools/gen_theme.cjs for real, so the derived files are rewritten during the run;
// the committed copies are put back on exit.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

/** Regenerate the derived files in place. The callers compare against SNAPSHOT. */
function regenerate() {
  execFileSync(process.execPath, [path.join(root, 'tools', 'gen_theme.cjs')], { cwd: root });
}

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
    pass += 1;
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${e.message}`);
    fail += 1;
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const tokens = JSON.parse(fs.readFileSync(path.join(root, 'theme', 'tokens.json'), 'utf8'));
const sqfPath = path.join(root, 'addon', 'functions', 'fn_themeColor.sqf');

/** The committed content: regenerate() rewrites the files, so reading the path
 *  after it could not detect a hand-edit. */
const committedSqf = () => SNAPSHOT.get(sqfPath);

/** camelCase -> kebab-case; must match the transform in gen_theme.cjs. */
const kebab = (k) => k.replace(/([A-Z])/g, '-$1').toLowerCase();

console.log('theme: one source of truth, generated artefacts must match\n');

t('every token group is present', () => {
  for (const g of ['accent', 'surface', 'text', 'status', 'state', 'peerColors', 'type', 'layout']) {
    assert(tokens[g] && typeof tokens[g] === 'object', `missing group ${g}`);
  }
  assert(Array.isArray(tokens.peerColors.list) && tokens.peerColors.list.length >= 6, 'need at least 6 peer colours');
});

t('every colour is a valid #rrggbb', () => {
  const seen = [];
  const walk = (obj) => {
    for (const v of Object.values(obj)) {
      if (typeof v === 'string' && v.startsWith('#')) seen.push(v);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(tokens);
  assert(seen.length >= 20, `only ${seen.length} colours found`);
  for (const c of seen) assert(/^#[0-9a-fA-F]{6}$/.test(c), `bad colour ${c}`);
  for (const c of tokens.peerColors.list) assert(/^#[0-9a-fA-F]{6}$/.test(c), `bad peer colour ${c}`);
});

// The in-sync tests below write the derived files. Snapshot them first and
// restore on exit, so a hand-edit is reported rather than silently reverted and
// later tests read what is committed.
const SNAPSHOT = new Map();
for (const p of [sqfPath]) SNAPSHOT.set(p, fs.readFileSync(p, 'utf8'));
process.on('exit', () => {
  for (const [p, content] of SNAPSHOT) {
    if (fs.existsSync(p) && fs.readFileSync(p, 'utf8') !== content) fs.writeFileSync(p, content, 'utf8');
  }
});

t('the generated SQF is in sync with the tokens', () => {
  const before = SNAPSHOT.get(sqfPath);
  regenerate();
  const after = fs.readFileSync(sqfPath, 'utf8');
  assert(after === before, 'fn_themeColor.sqf is stale or hand-edited: run node tools/gen_theme.cjs');
});

t('the SQF palette matches the tokens numerically', () => {
  const sqf = committedSqf();
  for (const c of tokens.peerColors.list) {
    const h = c.replace('#', '');
    const to3 = (n) => Number((n / 255).toFixed(3));
    const want = `[${to3(parseInt(h.slice(0, 2), 16))}, ${to3(parseInt(h.slice(2, 4), 16))}, ${to3(parseInt(h.slice(4, 6), 16))}, 1]`;
    assert(sqf.includes(want), `peer colour ${c} missing or wrong in fn_themeColor.sqf (wanted ${want})`);
  }
});

t('the Eden type scale has a readable floor', () => {
  // 0.019 was measured unreadable in game. These are floors, not targets.
  assert(tokens.type.body >= 0.026, `body type ${tokens.type.body} is below the readable floor`);
  assert(tokens.type.label >= 0.024, `label type ${tokens.type.label} is below the readable floor`);
  assert(tokens.type.button >= 0.026 || tokens.type.body >= 0.026, 'no usable button size');
  assert(tokens.type.display > tokens.type.title, 'display must outrank title');
});

t('the dialog uses the generated palette, not inline colours', () => {
  // An Arma config cannot call SQF, so config.cpp hardcodes colours; check they
  // agree. Compare numbers, not punctuation: SQF arrays are [r,g,b,a], config
  // values {r,g,b,a}, and the config parser refuses the bracket form (the addon
  // does not load).
  const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
  const sqf = fs.readFileSync(sqfPath, 'utf8');
  const hex = tokens.accent.base.replace('#', '');
  const to3 = (n) => Number((n / 255).toFixed(3));
  const [r, g, b] = [0, 2, 4].map((i) => to3(parseInt(hex.slice(i, i + 2), 16)));
  // The SQF side is an array literal, so the numbers can be followed by a comma.
  assert(
    new RegExp(`${r}[,\\s]`).test(sqf) &&
      new RegExp(`${g}[,\\s]`).test(sqf) &&
      new RegExp(`${b}[,\\s*\\]]`).test(sqf),
    `fn_themeColor.sqf does not carry the accent rgb ${r},${g},${b}`
  );
  // The Eden dock takes Eden's own colours (see the native-UI button test), so the
  // launcher accent is not expected in config.cpp; only the bracket form is checked.
  assert(
    !/color\w*\[\]\s*=\s*\[/.test(cfg),
    'config.cpp uses [r,g,b,a] for a colour; the Arma parser requires {r,g,b,a}'
  );
});


t('APP: every text/background pair meets WCAG AA in light and in dark', () => {
  // The desktop app palette (tokens.app): one declaration per key, light-dark().
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const app = tokens.app;
  assert(app && app.light && app.dark, 'tokens.json has no app.light / app.dark');
  assert(JSON.stringify(Object.keys(app.light).sort()) === JSON.stringify(Object.keys(app.dark).sort()), 'app.light and app.dark carry different keys');
  const bad = [];
  for (const scheme of ['light', 'dark']) {
    const C = app[scheme];
    const pairs = [];
    for (const bg of ['bg', 'surface', 'sunken', 'select']) {
      for (const fg of ['ink', 'ink2', 'ok', 'bad', 'warn', 'info']) pairs.push([fg, bg, 4.5]);
      pairs.push(['ink3', bg, 3]);
    }
    pairs.push(['accent', 'bg', 3], ['accent', 'surface', 3], ['onAccent', 'accent', 4.5], ['onAccent', 'accentHover', 4.5], ['onAccent', 'accentPress', 4.5], ['surface', 'bad', 4.5], ['surface', 'warn', 3]);
    for (const fg of ['codeInk', 'codeWarn', 'codeBad', 'codeInfo']) pairs.push([fg, 'codeBg', 4.5]);
    for (const [f, b, min] of pairs) {
      const r = ratio(C[f], C[b]);
      if (r < min) bad.push(`${scheme} ${f} on ${b} ${C[f]}/${C[b]} = ${r.toFixed(2)} < ${min}`);
    }
  }
  assert(bad.length === 0, bad.join('; '));
});

t('ACETATE: every text/background pair meets WCAG AA', () => {
  // Text pairs need 4.5:1; large/decorative pairs 3:1. tokens.json explains why
  // the raw accents are not text colours (stamp red on paper is 3.8:1).
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const A = tokens.acetate, X = tokens.acetateAux, T = tokens.textTable, P = tokens.textPaper;
  const text = [
    ['table text 1 on table', T.fg1, A.table], ['table text 2 on table', T.fg2, A.table],
    ['table text 2 on raised', T.fg2, X.tableRaised],
    ['paper text 1 on sheet', P.fg1, A.sheet], ['paper text 2 on sheet', P.fg2, A.sheet],
    ['paper text 1 on sheet2', P.fg1, A.sheet2], ['paper text 2 on sheet2', P.fg2, A.sheet2],
    ['amber on table', A.signal, A.table], ['ink on amber (PLAY, primary)', A.ink, A.signal],
    ['stamp ink on sheet', X.stampInk, A.sheet], ['stamp ink on sheet2', X.stampInk, A.sheet2],
    ['fix ink on sheet', X.fixInk, A.sheet], ['fix ink on sheet2', X.fixInk, A.sheet2],
    ['good ink on sheet', X.goodInk, A.sheet], ['good ink on sheet2', X.goodInk, A.sheet2],
    ['caution ink on sheet', X.cautionInk, A.sheet], ['caution ink on sheet2', X.cautionInk, A.sheet2],
    ['stamp lit on table', X.stampLit, A.table], ['fix lit on table', X.fixLit, A.table],
    ['good lit on table', X.goodLit, A.table], ['caution on table', X.caution, A.table],
    ['on-stamp on stamp (destructive button)', X.onStamp, A.stamp],
    ['table text 1 on ink (log body)', T.fg1, A.ink]
  ];
  const bad = text.filter(([, f, b]) => ratio(f, b) < 4.5)
    .map(([n, f, b]) => `${n} ${f}/${b} = ${ratio(f, b).toFixed(2)}`);
  assert(bad.length === 0, `below 4.5:1: ${bad.join('; ')}`);
  const large = [
    ['table text 3 on table (decorative)', T.fg3, A.table], ['paper text 3 on sheet (decorative)', P.fg3, A.sheet],
    ['paper text 3 on sheet2 (decorative)', P.fg3, A.sheet2]
  ];
  const bad3 = large.filter(([, f, b]) => ratio(f, b) < 3)
    .map(([n, f, b]) => `${n} = ${ratio(f, b).toFixed(2)}`);
  assert(bad3.length === 0, `below 3:1: ${bad3.join('; ')}`);
});

t('ACETATE: the panel group is only #rrggbb and carries the shared keys', () => {
  // gen_theme.cjs and gen_dock.cjs only read #rrggbb values from this group.
  for (const k of ['table', 'sheet', 'sheet2', 'ink', 'grid', 'signal', 'stamp', 'fix']) {
    assert(/^#[0-9a-fA-F]{6}$/.test(tokens.acetate[k] || ''), `acetate.${k} is missing or not #rrggbb`);
  }
  for (const [k, v] of Object.entries(tokens.acetate)) {
    if (k.startsWith('$')) continue;
    assert(/^#[0-9a-fA-F]{6}$/.test(v), `acetate.${k} is not #rrggbb`);
  }
});

t('the picker palette is derived, and the server copy matches it', () => {
  // The picker colours are picker.hues x picker.tones at picker.saturation, never a hand-written list. The
  // server checks a claimed marker colour against its copy (server-rs/src/palette.rs PEER_PALETTE).
  const hueN = tokens.picker.hues.length;
  const toneN = tokens.picker.tones.length;
  const want = hueN * toneN;
  assert(want >= 24, `the picker grid should be a real grid, got ${hueN}x${toneN}`);
  const hsv = (h, sat, v) => {
    const c = v * sat, hp = (((h % 360) + 360) % 360) / 60, x = c * (1 - Math.abs((hp % 2) - 1)), m = v - c;
    const [r, g, b] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
    return '#' + [r, g, b].map((n) => Math.round(Number((n + m).toFixed(3)) * 255).toString(16).padStart(2, '0')).join('');
  };
  const grid = [];
  for (const hue of tokens.picker.hues) for (const tone of tokens.picker.tones) grid.push(hsv(hue, tokens.picker.saturation, tone));
  const rs = fs.readFileSync(path.join(root, 'server-rs', 'src', 'palette.rs'), 'utf8');
  const m = /PEER_PALETTE: \[&str; (\d+)\] = \[([\s\S]*?)\];/.exec(rs);
  assert(m, 'server-rs/src/palette.rs has no PEER_PALETTE');
  const server = [...m[2].matchAll(/"(#[0-9a-fA-F]{6})"/g)].map((x) => x[1].toLowerCase());
  assert(server.length === want && Number(m[1]) === want, `the server palette has ${server.length} colours, the grid has ${want}`);
  for (let i = 0; i < want; i++) {
    assert(server[i] === grid[i], `cell ${i}: the server has ${server[i]}, the tokens give ${grid[i]}; they must be the same cell`);
  }

    // Any colour preset left in config.cpp must match tokens.peerColors.
    const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
    let checked = 0;
    const peer = tokens.peerColors.list;
    for (const cm of cfg.matchAll(/class EEM_Preset(\d+) : RscButton \{[^}]*?colorBackground\[\] = \{([\d.]+), ([\d.]+), ([\d.]+), 1\};/g)) {
      const i = Number(cm[1]);
      assert(i < peer.length,
        `config has EEM_Preset${i} but tokens.peerColors.list has only ${peer.length}`);
      const got = '#' + [Number(cm[2]), Number(cm[3]), Number(cm[4])]
        .map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
      assert(
        got === peer[i],
        `config preset ${i} is ${got}, tokens.peerColors.list says ${peer[i]}; the button would show a colour that is not the one it stands for`
      );
      checked++;
    }
    // The in-game presets went away with the old panels; the palette is still
    // checked above against the server copy.
    assert(checked === 0, `in-game colour presets should be gone with the panels, found ${checked}`);
});

t('every button of the native EEM UI keeps the Eden font and takes its colours from the tokens', () => {
  // The dock (tools/gen_dock.cjs) derives from Eden's ctrl* classes and keeps their font face; its
  // colours are set on purpose, per button kind, from theme/tokens.json and acetate.json. This
  // test once said "never overrides a colour" through a regex holding a backspace byte where a
  // word boundary was meant: it matched nothing, and never noticed the palette moved into the config.
  const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
  const ui = cfg.slice(cfg.indexOf('// <<EEM-UI-BEGIN'), cfg.indexOf('// EEM-UI-END>>'));
  // Whole class bodies: a colour array closes a brace, so [^}]* would stop at the first one.
  const buttons = [];
  for (const m of ui.matchAll(/class\s+(\w+)\s*:\s*ctrlButton(?:Toolbar)?\s*\{/g)) {
    let d = 0;
    let j = m.index + m[0].length - 1;
    for (; j < ui.length; j++) {
      if (ui[j] === '{') d++;
      else if (ui[j] === '}' && --d === 0) break;
    }
    buttons.push([m[1], ui.slice(m.index + m[0].length, j)]);
  }
  assert(buttons.length >= 30, `the native UI should have dozens of buttons, found ${buttons.length}`);
  const tok = JSON.parse(fs.readFileSync(path.join(root, 'theme', 'tokens.json'), 'utf8'));
  const ace = JSON.parse(fs.readFileSync(path.join(root, 'addon', 'ui-src', 'acetate.json'), 'utf8'));
  const palette = new Set();
  for (const group of [tok.eden, tok.acetate, tok.acetateAux, ace]) {
    for (const v of Object.values(group || {})) {
      if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) palette.add([1, 3, 5].map((i) => Number((parseInt(v.slice(i, i + 2), 16) / 255).toFixed(3))).join(','));
    }
  }
  let colours = 0;
  for (const [name, body] of buttons) {
    assert(!/\bfont\s*=/.test(body), `${name} overrides the font: it must inherit Eden's`);
    for (const c of body.matchAll(/\b(color\w*)\[\]\s*=\s*\{([^}]*)\}/g)) {
      const rgb = c[2].split(',').slice(0, 3).map((x) => Number(x.trim())).join(',');
      assert(palette.has(rgb), `${name} ${c[1]} is {${c[2].trim()}}, not a colour of theme/tokens.json or acetate.json: regenerate with node tools/gen_dock.cjs`);
      colours++;
    }
  }
  assert(colours > 0, 'no button colour was read: the class bodies were not parsed');
});

const consoleThemePath = path.join(root, 'console', 'theme.css');
const kebabD = (k) => k.replace(/([A-Z0-9])/g, '-$1').toLowerCase();
t('CONSOLE: the generated theme is in sync with the tokens', () => {
  const before = fs.readFileSync(consoleThemePath, 'utf8');
  regenerate();
  const after = fs.readFileSync(consoleThemePath, 'utf8');
  if (after !== before) fs.writeFileSync(consoleThemePath, before, 'utf8');
  assert(after === before, 'console/theme.css is stale or hand-edited: run node tools/gen_theme.cjs');
  for (const s of ['light', 'dark']) for (const [k, v] of Object.entries(tokens.app[s])) {
    if (typeof v === 'string' && v.startsWith('#')) assert(before.includes(`--${kebabD(k)}: ${v};`), `console/theme.css has no ${s} --${kebabD(k)}: ${v}`);
  }
});

t('CONSOLE: the stylesheet and script hardcode no colour', () => {
  const scan = (text) => (text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, '').match(/#[0-9a-fA-F]{3,8}\b(?![\w-])|rgba?\([^)]*\)|hsla?\([^)]*\)/g) || []);
  for (const f of ['console.css', 'console.js']) {
    const found = scan(fs.readFileSync(path.join(root, 'console', f), 'utf8'));
    assert(found.length === 0, `console/${f} hardcodes ${found.length} colour(s), e.g. ${found.slice(0, 3).join(', ')}; use the generated variables`);
  }
  assert(scan('.a { color: #ffb000; }').length === 1 && scan('.a { background: url("data:x,%23888"); color: var(--ink); }').length === 0, 'the colour scan does not see its own examples');
});

t('CONSOLE: no colour in the served page except the generated theme and the tab icon', () => {
  const named = /(?:^|[:\s,(])(white|black|red|green|blue|yellow|orange|gr[ae]y|silver|navy|maroon|purple|teal|olive|lime|aqua|fuchsia)(?=\s*[;,)}!]|\s*$)/gim;
  const scanCss = (text) => {
    const bare = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, '');
    return (bare.match(/#[0-9a-fA-F]{3,8}\b(?![\w-])|rgba?\([^)]*\)|hsla?\([^)]*\)/g) || []).concat(bare.match(named) || []);
  };
  assert(scanCss('.a { color: white; }').length === 1 && scanCss('.a { border: 1px solid black }').length === 1 && scanCss('.a { color: var(--ink); background: transparent; }').length === 0,
    'the colour scan does not see its own examples');
  const found = scanCss(fs.readFileSync(path.join(root, 'console', 'console.css'), 'utf8'));
  assert(found.length === 0, `console/console.css names ${found.length} colour(s): ${found.slice(0, 3).join(', ')}`);
  const html = fs.readFileSync(path.join(root, 'console', 'index.html'), 'utf8');
  assert(!/#[0-9a-fA-F]{3,8}\b(?![\w-])|%23[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|\bfill="(?!currentColor|none)/.test(html), 'console/index.html carries a colour: the tab icon and the mark come from the generator');
  const theme = fs.readFileSync(consoleThemePath, 'utf8').replace(/\r\n?/g, '\n');
  const page = createRequire(import.meta.url)(path.join(root, 'tools', 'gen_console.cjs')).build().html;
  const style = (/<style>([\s\S]*?)<\/style>/.exec(page) || [])[1] || '';
  assert(style.includes(theme), 'the served style block does not carry console/theme.css as generated');
  const rest = scanCss(style.replace(theme, ''));
  assert(rest.length === 0, `the served page has ${rest.length} colour(s) outside the generated theme: ${rest.slice(0, 3).join(', ')}`);
  const icon = decodeURIComponent((/rel="icon"[^>]*href="data:image\/svg\+xml,([^"]+)"/.exec(page) || [])[1] || '');
  const iconColours = (icon.match(/#[0-9a-fA-F]{3,8}\b/g) || []).sort();
  const want = [tokens.app.dark.accent, tokens.app.dark.bg].sort();
  assert(JSON.stringify(iconColours) === JSON.stringify(want), `the tab icon uses ${iconColours.join(', ')}, not the dark background and accent tokens`);
});

console.log(`\ntheme: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
