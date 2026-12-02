'use strict';
// theme/tokens.json is the single source of colour and size for Eden (SQF), the
// launcher (CSS) and the server. Regenerates the derived files and fails on any
// hand-edit or drift, and keeps a floor under the type scale.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

/** Regenerate the derived files, then report whether anything changed. */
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
const cssPath = path.join(root, 'launcher', 'src', 'ui', 'theme.css');

/** The committed content: regenerate() rewrites the files, so reading the path
 *  after it could not detect a hand-edit. */
const committedCss = () => SNAPSHOT.get(cssPath);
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
for (const p of [sqfPath, cssPath]) SNAPSHOT.set(p, fs.readFileSync(p, 'utf8'));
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

t('the generated CSS is in sync with the tokens', () => {
  const before = SNAPSHOT.get(cssPath);
  regenerate();
  const after = fs.readFileSync(cssPath, 'utf8');
  assert(after === before, 'theme.css is stale or hand-edited: run node tools/gen_theme.cjs');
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

t('the CSS carries the tokens verbatim', () => {
  const css = committedCss();
  for (const [v, k] of [[tokens.acetate.table, '--table'], [tokens.acetate.sheet, '--sheet'], [tokens.acetate.signal, '--signal'], [tokens.acetate.stamp, '--stamp'], [tokens.acetate.fix, '--fix']]) {
    assert(css.includes(`${k}: ${v};`), `theme.css missing ${k}: ${v}`);
  }
});

t('theme.css carries no second (olive) palette', () => {
  // The Eden identity (accent/surface/text/status) belongs in fn_themeColor.sqf
  // only; in theme.css it would be one wrong var() away from the launcher.
  const css = committedCss();
  for (const dead of ['--accent', '--accent-strong', '--bg-0', '--bg-1', '--fg-0', '--ok', '--warn', '--err', '--info', '--offline', '--online', '--hover-bg', '--bd-glow-a']) {
    assert(!new RegExp('^\s*' + dead + ':', 'm').test(css), `theme.css still emits ${dead}, a legacy olive-palette property`);
  }
  for (const v of [tokens.accent.base, tokens.surface.bg0, tokens.surface.bg1, tokens.text.fg0]) {
    assert(!css.toLowerCase().includes(v.toLowerCase()), `theme.css contains the olive colour ${v}`);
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

// ---------------------------------------------------------------- launcher CSS
//
// index.html loads theme.css first, so any :root or literal in launcher.css
// silently overrides the generated tokens.

t('launcher.css declares no :root of its own', () => {
  const css = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8');
  // Ignore comments: the file header mentions ":root" in prose.
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/:root\b/.test(code), 'launcher.css re-declares :root, which overrides the generated theme.css');
});

t('launcher.css hardcodes no colour', () => {
  const css = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8');
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = code.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) || [];
  assert(
    found.length === 0,
    `launcher.css hardcodes ${found.length} colour(s), e.g. ${found.slice(0, 3).join(', ')}; put them in theme/tokens.json`
  );
});

t('every var() in launcher.css is defined by the generated theme', () => {
  // Legitimate sources: theme.css (generated), a component-local property
  // declared in launcher.css (--c, --b-bg; colour-free by the test above), or a
  // property the UI scripts set from data (--au, --dot, --i).
  const raw = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const used = new Set();
  for (const m of raw.matchAll(/var\((--[a-z0-9-]+)/g)) used.add(m[1]);
  const defined = new Set();
  for (const m of committedCss().matchAll(/^\s*(--[a-z0-9-]+):/gm)) defined.add(m[1]);
  const local = new Set([...raw.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  const uiDir = path.join(root, 'launcher', 'src', 'ui');
  const js = fs.readdirSync(uiDir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(uiDir, f), 'utf8')).join('\n');
  const fromJs = new Set([...js.matchAll(/setProperty\('(--[a-z0-9-]+)'/g)].map((m) => m[1]));
  const missing = [...used].filter((v) => !defined.has(v) && !local.has(v) && !fromJs.has(v));
  assert(used.size > 0, 'no var() found in launcher.css; the test is not looking at the real file');
  assert(missing.length === 0, `undefined custom properties: ${missing.join(', ')}`);
  // A local property must not shadow a generated one: that is the :root bug again.
  const shadow = [...local].filter((v) => defined.has(v));
  assert(shadow.length === 0, `launcher.css re-declares generated properties: ${shadow.join(', ')}`);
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
    pairs.push(['accent', 'bg', 3], ['accent', 'surface', 3], ['onAccent', 'accent', 4.5], ['surface', 'bad', 4.5], ['surface', 'warn', 3]);
    for (const fg of ['codeInk', 'codeWarn', 'codeBad', 'codeInfo']) pairs.push([fg, 'codeBg', 4.5]);
    for (const [f, b, min] of pairs) {
      const r = ratio(C[f], C[b]);
      if (r < min) bad.push(`${scheme} ${f} on ${b} ${C[f]}/${C[b]} = ${r.toFixed(2)} < ${min}`);
    }
  }
  assert(bad.length === 0, bad.join('; '));
  const css = committedCss();
  for (const k of Object.keys(app.light)) {
    const name = '--ui-' + k.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/([a-z])([0-9])/g, '$1-$2').toLowerCase();
    assert(css.includes(`${name}: light-dark(${app.light[k]}, ${app.dark[k]});`), `theme.css is missing ${name}`);
  }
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
  // gen_panel.cjs rejects any non-colour value in this group.
  for (const k of ['table', 'sheet', 'sheet2', 'ink', 'grid', 'signal', 'stamp', 'fix']) {
    assert(/^#[0-9a-fA-F]{6}$/.test(tokens.acetate[k] || ''), `acetate.${k} is missing or not #rrggbb`);
  }
  for (const [k, v] of Object.entries(tokens.acetate)) {
    if (k.startsWith('$')) continue;
    assert(/^#[0-9a-fA-F]{6}$/.test(v), `acetate.${k} is not #rrggbb: gen_panel.cjs would refuse it`);
  }
});

t('ACETATE: fonts, motion and reduced motion are generated and files exist', () => {
  const css = committedCss();
  const faces = tokens.acetateFonts.faces;
  assert(faces.length >= 6, 'expected latin + latin-ext faces for three families');
  let bytes = 0;
  for (const f of faces) {
    const p = path.join(root, 'launcher', 'src', 'ui', 'fonts', f.file);
    assert(fs.existsSync(p), `font file missing: ${f.file}`);
    bytes += fs.statSync(p).size;
    assert(css.includes(`url('/fonts/${f.file}')`), `theme.css has no @font-face for ${f.file}`);
  }
  assert(bytes < 400 * 1024, `fonts weigh ${bytes} bytes, budget is 400 KB`);
  for (const lic of ['OFL-ibmplexmono.txt', 'OFL-ibmplexsanscondensed.txt', 'OFL-sairastencilone.txt']) {
    assert(fs.existsSync(path.join(root, 'launcher', 'src', 'ui', 'fonts', lic)), `licence missing: ${lic}`);
  }
  // Three motions and no more: a 150ms crossfade between views, a 120ms fill
  // on hover, a 100ms press on the PLAY stamp.
  for (const [k, v] of Object.entries({ sheet: 150, stamp: 100, ink: 120 })) {
    assert(tokens.acetateMotion[k] === v, `motion ${k} should be ${v}ms`);
    assert(css.includes(`--dur-${k}: ${v}ms;`), `theme.css missing --dur-${k}`);
  }
  assert(/@media \(prefers-reduced-motion: reduce\)/.test(css), 'no reduced-motion block in theme.css');
  assert(/--dur-sheet: 0ms/.test(css.slice(css.indexOf('prefers-reduced-motion: reduce) {'))), 'reduced motion does not zero the durations');
});

t('launcher.css never requests anything outside the origin', () => {
  const code = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/https?:\/\//.test(code) && !/@import/.test(code), 'launcher.css references an external resource; CSP is default-src self');
  const html = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'index.html'), 'utf8');
  assert(!/(src|href)="https?:\/\//.test(html), 'index.html loads an external resource');
});

t('the picker palette is derived, and the server copy matches it', () => {
  // The picker colours are picker.hues x picker.tones, emitted by gen_theme.cjs
  // to the CSS and to server/src/palette.ts; never a hand-written list.
  const css = committedCss();
  const hueN = tokens.picker.hues.length;
  const toneN = tokens.picker.tones.length;
  const want = hueN * toneN;
  assert(want >= 24, `the picker grid should be a real grid, got ${hueN}x${toneN}`);

  const picked = [...css.matchAll(/^\s*--pick-(\d+):\s*(#[0-9a-f]{6});/gm)];
  assert(picked.length === want, `theme.css declares ${picked.length} --pick-* but the grid is ${want}`);
  for (let i = 0; i < picked.length; i++) {
    assert(picked[i][1] === String(i), `--pick-* ids must be dense from 0; found ${picked[i][1]} at position ${i}`);
  }

  // The server copy, which cannot read the JSON and has to be emitted.
  const pal = fs.readFileSync(path.join(root, 'server', 'src', 'palette.ts'), 'utf8');
  const m = pal.match(/PEER_PALETTE\s*=\s*(\[[^\]]*\])/);
  assert(m, 'server/src/palette.ts has no PEER_PALETTE');
  const server = JSON.parse(m[1]);
  assert(server.length === want, `the server palette has ${server.length} colours, the grid has ${want}`);
  for (let i = 0; i < want; i++) {
    assert(
      server[i] === picked[i][2],
      `cell ${i}: server has ${server[i]}, theme.css has ${picked[i][2]}; they must be the same cell`
    );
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
    // checked above through the CSS and the server copy.
    assert(checked === 0, `in-game colour presets should be gone with the panels, found ${checked}`);
});

t('every button of the native EEM UI inherits the Eden look (font, size, colours)', () => {
  // The dock (tools/gen_dock.cjs) derives from Eden's ctrl* classes; it looks like
  // Eden only if it never overrides their font or colours (AGENTS.md §4).
  const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
  const ui = cfg.slice(cfg.indexOf('// <<EEM-UI-BEGIN'), cfg.indexOf('// EEM-UI-END>>'));
  const buttons = [...ui.matchAll(/class\s+(\w+)\s*:\s*ctrlButton(?:Toolbar)?\s*\{([^}]*)\}/g)].map((m) => [m[1], m[2]]);
  assert(buttons.length >= 30, `the native UI should have dozens of buttons, found ${buttons.length}`);
  for (const [name, body] of buttons) {
    assert(!/font\s*=/.test(body), `${name} overrides the font: it must inherit Eden's`);
    assert(!/color(Text|Background\w*|Focused|Disabled)\[\]/.test(body), `${name} overrides a colour: it must inherit Eden's`);
  }
});

t('the generated CSS type scale is not carrying SQF sizeEx fractions', () => {
  // SQF sizeEx fractions emitted as CSS (e.g. 0.042rem) render at near zero
  // size without any error. Values need a unit, not necessarily px (the hero is a clamp()).
  const css = committedCss();
  const typeDecls = [...css.matchAll(/^\s*--type-[a-z]+:\s*([^;]+);/gm)].map((m) => m[1].trim());
  assert(typeDecls.length >= 5, `expected the whole type scale in theme.css, found ${typeDecls.length}`);

  // A unit check alone passes 0.042rem (about 0.67px): put a floor on the
  // resolved pixel size.
  const resolvePx = (v) => {
    const clamp = v.match(/clamp\(\s*([\d.]+)px/);
    if (clamp) return Number(clamp[1]);
    const px = v.match(/^([\d.]+)px$/);
    if (px) return Number(px[1]);
    const rem = v.match(/^([\d.]+)rem$/);
    if (rem) return Number(rem[1]) * 16; // the CSS default root font size
    return null; // em, vw, ...: not statically resolvable, skip
  };
  for (const v of typeDecls) {
    assert(!/^-?\d*\.?\d+$/.test(v), `--type-* is "${v}", a unitless SQF sizeEx fraction, which a browser cannot use`);
    const px = resolvePx(v);
    if (px === null) continue;
    assert(px >= 10, `--type-* is "${v}", which resolves to about ${px.toFixed(2)}px; the smallest readable step is 10px`);
  }
  for (const [k, v] of Object.entries(tokens.typeCssPx)) {
    if (k.startsWith('$')) continue;
    assert(css.includes(`--type-${kebab(k)}: ${v};`), `theme.css does not carry --type-${kebab(k)}: ${v} from tokens.json`);
  }
});

t('the generated CSS has no comment key and no doubled prefix', () => {
  // Guards against a leaked $comment key (--sp-$comment) and a doubled prefix
  // (rSm under --r-<key> giving --r-r-sm).
  const css = committedCss();
  const names = [...css.matchAll(/^\s*(--[^\s:]+):/gm)].map((m) => m[1]);

  for (const n of names) {
    assert(/^--[a-z0-9-]+$/.test(n), `"${n}" is not a valid CSS custom property name`);
  }

  const dupes = names.filter((n, i) => names.indexOf(n) !== i);
  assert(dupes.length === 0, `duplicate custom properties: ${[...new Set(dupes)].join(', ')}`);

  // A doubled prefix is the same segment twice in a row (--r-r-sm).
  for (const n of names) {
    const seg = n.split('-');
    for (let i = 1; i < seg.length - 1; i++) {
      assert(
        !(seg[i] && seg[i] === seg[i + 1]),
        `"${n}" repeats the segment "${seg[i]}"; the key in tokens.json already carries the prefix`
      );
    }
  }
});

t('the SQF sizeEx values are not emitted as CSS lengths at all', () => {
  // t.layout is a screen fraction (Arma x/y/w/h); as a CSS length it means
  // something else entirely.
  const css = committedCss();
  assert(!/--layout-/.test(css), 'theme.css emits --layout-* from SQF screen fractions; those are not CSS lengths');
});

t('launcher.css hardcodes no font size', () => {
  // Same rule as colour literals: sizes come from typeCssPx.
  const css = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [...css.matchAll(/font-size:\s*([^;]+)/g)]
    .map((m) => m[1].trim())
    // .92em is a ratio applied on top of an inherited size, not a size itself.
    .filter((v) => !v.startsWith('var(') && /^[\d.]/.test(v));
  assert(
    found.length === 0,
    `launcher.css sets ${found.length} literal font-size(s), e.g. ${[...new Set(found)].slice(0, 3).join(', ')}; add them to typeCssPx`
  );
});

t('every step of the CSS type scale is used', () => {
  // Both directions: a dead step, or a token gen_theme.cjs skipped (a clamp()
  // value was once dropped this way).
  const css = committedCss();
  const launcher = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8');
  const declared = [...css.matchAll(/^\s*(--type-[a-z]+):/gm)].map((m) => m[1]);
  assert(declared.length === Object.keys(tokens.typeCssPx).filter((k) => !k.startsWith('$')).length,
    `theme.css declares ${declared.length} type steps but tokens.json has ${Object.keys(tokens.typeCssPx).filter((k) => !k.startsWith('$')).length}`);
  for (const name of declared) {
    assert(launcher.includes(`var(${name})`), `${name} is declared in theme.css but no rule uses it`);
  }
  for (const [k, v] of Object.entries(tokens.typeCssPx)) {
    if (k.startsWith('$')) continue;
    assert(css.includes(`--type-${kebab(k)}: ${v};`), `theme.css is missing --type-${kebab(k)}: ${v}`);
  }
});

t('launcher.css: no comment swallows the rule after it', () => {
  // A "*/" inside a comment (e.g. "--tx-*/--*-lit") ends it early, and the
  // next rule (the box-sizing reset) is silently dropped.
  const css = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8');
  let i = 0;
  for (;;) {
    const open = css.indexOf('/*', i);
    if (open < 0) break;
    const close = css.indexOf('*/', open + 2);
    assert(close > 0, 'an unterminated comment in launcher.css');
    const body = css.slice(open + 2, close);
    assert(!body.includes('/*'), `a comment at offset ${open} contains "/*"`);
    i = close + 2;
  }
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert(/^\*,\s*\*::before,\s*\*::after\s*\{\s*box-sizing:\s*border-box/m.test(code), 'the box-sizing reset is not the first real rule');
  assert(!code.includes('*/'), 'a stray "*/" survived outside a comment');
});

t('launcher type scale: six steps, nothing readable under 12px', () => {
  const steps = Object.keys(tokens.typeCssPx).filter((k) => !k.startsWith('$'));
  assert(steps.length === 6, `expected 6 steps (11/12/13/15/20/display), found ${steps.length}: ${steps.join(', ')}`);
  const px = (k) => Number(String(tokens.typeCssPx[k]).replace(/^clamp\(\s*/, '').match(/^[\d.]+/)[0]);
  assert(px('tiny') >= 11 && px('micro') >= 12, 'tiny must be 11px or more and micro 12px or more');
  const css = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // --type-tiny is for kickers and grid references only.
  const tiny = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[2].includes('var(--type-tiny)')).map((m) => m[1].trim());
  const allowed = ['.brand__sub', '.ruler', '.mod__tag'];
  for (const sel of tiny) assert(allowed.some((a) => sel.startsWith(a)), `${sel} uses the 11px step, which is reserved for kickers and grid references`);
});

t('launcher motion: three motions, no hover tilt, one keyframe', () => {
  const css = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const frames = [...css.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]);
  assert(frames.length === 1 && frames[0] === 'sheet-in', `only the view crossfade may be a keyframe, found: ${frames.join(', ')}`);
  // A rotation is allowed on the stamp component, the PLAY stamp and the pencil
  // mark, and nowhere else.
  for (const m of css.matchAll(/([^{}]+)\{[^{}]*transform:[^;{}]*rotate\([^)]*\)[^;{}]*;/g)) {
    const sel = m[1].trim();
    assert(/^\.(stamp|stampbtn|pencil)\b/.test(sel), `${sel} rotates: only the stamps and the pencil mark may`);
    assert(!/:hover/.test(sel), `${sel} tilts on hover`);
  }
  assert(!/translateY\(-/.test(css), 'an element lifts on hover (translateY(-N)); only the PLAY stamp presses');
});

console.log(`\ntheme: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
