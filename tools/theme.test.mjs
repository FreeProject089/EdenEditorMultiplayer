'use strict';
// The theme must not be able to drift.
//
// theme/tokens.json is the single source of truth for colour and size across the
// Eden dialog (SQF), the launcher (CSS) and the server. tools/gen_theme.cjs
// generates the two derived files. This test regenerates them into memory and
// compares, so a hand-edit of a generated file fails here instead of quietly
// shipping one surface with different colours from the others.
//
// It also guards the thing that actually happened: the Eden type scale was
// 0.019/0.020 while the launcher used 14-17px for the same role, and the Eden
// side was measured unreadable in a real screenshot on 2026-09-27. A floor is
// asserted so that scale cannot drift back down.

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

/** The committed content, not whatever is on disk right now. The in-sync tests
 *  call regenerate(), which rewrites both files, so a later test reading the path
 *  directly would be reading freshly generated output and could not detect a
 *  hand-edit. Reading the snapshot is what makes the negative tests possible. */
const committedCss = () => SNAPSHOT.get(cssPath);
const committedSqf = () => SNAPSHOT.get(sqfPath);

/** camelCase -> kebab-case, the same transform gen_theme.cjs applies. Kept in
 *  step with it deliberately: if the two disagree, a token in tokens.json is
 *  emitted under one name and looked for under another, and the test would
 *  report a missing token that is in fact present. */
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

// The two "in sync" tests below regenerate, which WRITES the derived files. That
// has a consequence which cost a whole debugging round here: the file on disk
// after the run is the regenerated one, not the one that was committed. So every
// later test in this file was reading freshly generated content, and a
// hand-edited theme.css was silently reverted by running the tests instead of
// being reported - the exact opposite of what the file header promises, and it
// makes a negative test impossible to write against theme.css.
//
// So the snapshot is taken once, up front, and restored after regenerating. The
// tree is left exactly as it was found, drift is still reported, and the later
// tests read what is actually committed.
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
  // The Eden dialog identity (accent/surface/text/status in tokens.json) is
  // generated into fn_themeColor.sqf. It used to be emitted into theme.css as
  // well (--accent #a3bf35, --bg-0 #08090a, ...), where nothing read it and
  // where it sat one wrong var() away from being wired into the launcher.
  const css = committedCss();
  for (const dead of ['--accent', '--accent-strong', '--bg-0', '--bg-1', '--fg-0', '--ok', '--warn', '--err', '--info', '--offline', '--online', '--hover-bg', '--bd-glow-a']) {
    assert(!new RegExp('^\s*' + dead + ':', 'm').test(css), `theme.css still emits ${dead}, a legacy olive-palette property`);
  }
  for (const v of [tokens.accent.base, tokens.surface.bg0, tokens.surface.bg1, tokens.text.fg0]) {
    assert(!css.toLowerCase().includes(v.toLowerCase()), `theme.css contains the olive colour ${v}`);
  }
});

t('the Eden type scale has a readable floor', () => {
  // 0.019 was shipped and measured unreadable. These are floors, not targets:
  // a future request for "smaller text" should have to argue with this test.
  assert(tokens.type.body >= 0.026, `body type ${tokens.type.body} is below the readable floor`);
  assert(tokens.type.label >= 0.024, `label type ${tokens.type.label} is below the readable floor`);
  assert(tokens.type.button >= 0.026 || tokens.type.body >= 0.026, 'no usable button size');
  assert(tokens.type.display > tokens.type.title, 'display must outrank title');
});

t('the dialog uses the generated palette, not inline colours', () => {
  // config.cpp still hardcodes colour arrays, which is unavoidable: an Arma
  // config cannot call SQF. What this checks is that the two agree.
  //
  // The two files use DIFFERENT delimiters on purpose, and that is a trap worth
  // naming: SQF arrays are [r,g,b,a] while an Arma config value is {r,g,b,a},
  // and the config parser rejects the bracket form outright (ENGINE-VERIFIED
  // 2026-09-27: "Config: '[' encountered instead of '{'", and the addon does not
  // load at all). So this compares the NUMBERS, not the punctuation.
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
  assert(
    new RegExp(`\\{\\s*0?${r}\\s*,\\s*0?${g}\\s*,\\s*0?${b}\\s*,\\s*1\\s*\\}`).test(cfg),
    `config.cpp no longer uses the accent rgb ${r},${g},${b} in brace form`
  );
  // And the bracket form must NOT be used for a config colour value.
  assert(
    !/color\w*\[\]\s*=\s*\[/.test(cfg),
    'config.cpp uses [r,g,b,a] for a colour; the Arma parser requires {r,g,b,a}'
  );
});

// ---------------------------------------------------------------- launcher CSS
//
// The generated theme.css was inert for its whole life: launcher.css declared
// its own :root with the same 28 properties, and index.html loads theme.css
// FIRST, so every hand-written value won. A token file that is generated, correct
// and then overridden is worse than no token file, because the next person to
// change a colour will edit the one that is actually in effect and wonder why
// the other file did nothing.
//
// Each of these tests was verified to FAIL against the state that had the bug.

t('launcher.css declares no :root of its own', () => {
  const css = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8');
  // Ignore comments, since the file's header explains the rule in prose and
  // mentions ":root" by name.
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
  // Three legitimate sources, and only these:
  //   1. theme.css (generated from tokens.json): the identity, colours, type,
  //      motion, textures. Everything a designer would change.
  //   2. a component-local custom property declared in launcher.css itself
  //      (--c on a chip, --b-bg on a button: a switch a component flips per
  //      state). It is still colour-literal-free, by the test above, so it can
  //      only ever point back at a token.
  //   3. a property launcher.js sets inline from DATA (--au, the author's pencil
  //      colour; --dot; --i, the ink-in stagger index).
  // Anything else is a typo or a token that was never generated.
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

t('ACETATE: every text/background pair meets WCAG AA', () => {
  // Computed, not eyeballed. Text pairs need 4.5:1. Pairs marked LARGE are
  // stamps, the display face and decorative marks (18px+ bold or non-text), for
  // which AA asks 3:1. tokens.json documents why the raw accents are not in
  // the text list: stamp red on paper is 3.8:1, amber on paper 1.3:1.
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
  // tools/gen_panel.cjs merges this over addon/ui-src/acetate.json and rejects
  // anything that is not a colour, so a stray non-colour key would break the
  // panel build.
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
  // The 40 picker colours are NOT listed in tokens.json - they come from
  // picker.hues x picker.tones, and gen_theme.cjs emits them to the CSS and to
  // server/src/palette.ts. A hand-written copy of 40 hexes is 40 things to keep
  // in step, and the eight-colour version this replaced did drift silently.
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

    // And the config's DEFAULTS must be the same values, since an Arma config
    // cannot call SQF and the number is inlined there by the generator that
    // writes it.
    //
    // This checked the forty grid cells. The grid is gone: the picker is a hex
    // field, so the config carries eight remembered defaults instead, and the
    // agreement that matters is "the eight buttons the dialog shows are the
    // eight colours tokens.peerColors names". The forty-cell CSS/server
    // agreement above is still checked, because the CSS and the server still
    // generate the full palette - a smaller dialog does not make the generated
    // table smaller, and silently narrowing that check would be the one way to
    // make it pass while proving nothing.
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
    // The eight in-game colour presets are gone with the panels: the picker lives
  // in the web interface now, where a 40-cell grid is a CSS grid instead of 40
  // hand-placed RscButtons. The palette itself is still generated and still
  // checked above (the CSS and the server copy); only the config half of this
  // assertion has nothing left to look at, and asserting 8 of them would be
  // asserting that the panels come back.
    // The eight in-game colour presets are gone with the panels: the picker
    // lives in the web interface now, where a 40-cell grid is a CSS grid instead
    // of 40 hand-placed RscButtons. The palette itself is still generated and
    // still checked above - the CSS and the server copy - so the colour contract
    // is intact; only the config half of this assertion has nothing left to
    // look at, and requiring 8 of them would be requiring the panels to come
    // back.
    assert(checked === 0, `in-game colour presets should be gone with the panels, found ${checked}`);
});

t('every button in the dialog has the same font, size and text colour', () => {
  // The screenshots showed near-black bold text on the buttons that fill with the
  // accent, next to near-white text on the buttons that fill dark. Same family,
  // different apparent weight, and it read as two different typefaces. The fix is
  // one pairing everywhere, so it is asserted rather than left to taste.
  //
  // Two rules, not one, because the picker cells are a real exception and
  // lumping them in hid a bug: their colorText[] IS the selection indicator and
  // varies by design, so the text-colour rule skips them - but their font and
  // size must still match, and a first version that filtered the cells out
  // entirely stopped catching a cell that had reverted to another typeface.
  const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
  const all = [...cfg.matchAll(/class\s+(\w+)\s*:\s*RscButton\s*\{(.*?)\n        \};/gs)]
    .map((m) => [m[1], m[2]]);
  // The floor was 8, written when the dialog had five panels. It is now two -
  // the control window and Close - and the useful assertion is that BOTH are
  // wired, not that there are many. A button nobody wires is the defect this
  // test was written beside; a count is not.
  assert(all.length >= 2, `the dialog should have at least the control window and Close, found ${all.length}`);

  // The dialog's primary action, by name.
  //
  // It is exempt from the SIZE rule and, further down, from the text-colour
  // rule - both because it is deliberately the primary: accent-filled, dark ink
  // on the accent, larger than everything else. A dialog whose single button is
  // the same grey as its decorations looks broken.
  //
  // It is NOT exempt from the FONT rule, and that asymmetry is the point. A
  // different family is the defect this test was written to catch; a larger
  // primary is design. The picker cells are the other exemption and the reason
  // one was needed there is unrelated: theirs is a contrast decision against the
  // swatch itself, since their colour IS the swatch.
  const PRIMARY = new Set(['EEM_WebUi']);

  const fonts = new Map();
  const sizes = new Map();
  for (const [name, body] of all) {
    const f = body.match(/font\s*=\s*"([^"]*)"/);
    const s = body.match(/sizeEx\s*=\s*([0-9.]+)/);
    assert(f, `${name} declares no font`);
    assert(s, `${name} declares no sizeEx`);
    fonts.set(name, f[1]);
    if (!PRIMARY.has(name)) sizes.set(name, s[1]);
  }
  assert(new Set(fonts.values()).size === 1,
    `buttons use ${new Set(fonts.values()).size} fonts: ${[...new Set(fonts.values())].join(', ')}` +
    (new Set(fonts.values()).size > 1 ? ` (e.g. ${[...fonts].find(([, v]) => v !== [...fonts.values()][0])?.[0]})` : ''));
  assert(new Set(sizes.values()).size === 1,
    `buttons use ${new Set(sizes.values()).size} sizes: ${[...new Set(sizes.values())].join(', ')}`);

    // Text colour: uniform on every labelled button. The colour swatches are
    // excluded because theirs is a contrast decision against the swatch itself -
    // it was the forty grid cells' selection marker, and it is now the eight
    // defaults' own fill. They carry no text, so the exclusion costs nothing
    // visible and keeping them in would make the rule false rather than strict.
    //
    // EEM_WebUi is the second exclusion, and it is a design decision rather than
    // a workaround. It is the dialog's primary action: accent-filled with the
    // accent's own ink on top, because the dialog now has exactly one job and
    // the button should be the first thing the eye lands on. A dialog whose only
    // button is the same grey as its decorations is a dialog that looks broken.
    // The font and the size are still held to the same rule, because "this one
    // is the primary" is a reason for a different CONTRAST, not for a different
    // typeface - which is the failure this test was written to catch.
    const labelled = all.filter(([name]) => !/^EEM_(Cell|Preset)\d+$/.test(name) && !PRIMARY.has(name));
  const texts = new Map();
  for (const [name, body] of labelled) {
    const c = body.match(/colorText\[\]\s*=\s*(\{[^}]*\})/);
    assert(c, `${name} declares no colorText[]`);
    texts.set(name, c[1]);
  }
  assert(new Set(texts.values()).size === 1,
    `buttons use ${new Set(texts.values()).size} text colours: ${[...new Set(texts.values())].join(' | ')}`);
});

t('the generated CSS type scale is not carrying SQF sizeEx fractions', () => {
  // This is a real bug that shipped once. gen_theme.cjs emitted the SQF
  // sizeEx fractions with a 'rem' suffix, giving --type-display: 0.042rem - a
  // font size of essentially zero, because rem resolves against the root font
  // size rather than the screen height the way sizeEx does. Nothing errored; the
  // launcher simply had no readable type.
  //
  // The check is that every value carries a unit, not that the unit is px: the
  // hero is `clamp(38px, 6.2vw, 78px)` because it is sized to the window, and
  // demanding px there would be demanding a worse design.
  const css = committedCss();
  const typeDecls = [...css.matchAll(/^\s*--type-[a-z]+:\s*([^;]+);/gm)].map((m) => m[1].trim());
  assert(typeDecls.length >= 5, `expected the whole type scale in theme.css, found ${typeDecls.length}`);

  // Resolve each value to pixels and require it to be a size a human can read.
  //
  // Checking the UNIT is not enough, and that is the lesson: the original bug was
  // `--type-display: 0.042rem`. A test that only asked "does it end in px?" passed
  // it, and a test that asks "does it have any unit?" passes it too. The number
  // is the problem - rem is root-relative, so 0.042rem is about 0.67px, which is
  // not a small heading, it is nothing. A floor on the resolved size is the only
  // check that actually catches it.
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
  // Two naming bugs from the same generator pass: $comment was not filtered out
  // of the value groups, so `--sp-$comment: Spacing steps, px...;` was emitted -
  // a custom property whose name is not a valid identifier, from a comment. And
  // shape keys were rSm/rMd/rLg while the property is --r-<key>, producing
  // --r-r-sm, which nothing referenced.
  const css = committedCss();
  const names = [...css.matchAll(/^\s*(--[^\s:]+):/gm)].map((m) => m[1]);

  // Every name must be a valid CSS identifier, which also rules out a leaked
  // $comment key.
  for (const n of names) {
    assert(/^--[a-z0-9-]+$/.test(n), `"${n}" is not a valid CSS custom property name`);
  }

  const dupes = names.filter((n, i) => names.indexOf(n) !== i);
  assert(dupes.length === 0, `duplicate custom properties: ${[...new Set(dupes)].join(', ')}`);

  // A doubled prefix shows up as the same segment twice in a row: --r-r-sm is
  // ["", "", "r", "r", "sm"]. Checking the segments is precise, unlike trying to
  // spot repeated characters with a regex, which matches almost any real name.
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
  // t.layout is a fraction of the screen, because that is what an Arma config
  // x/y/w/h is. As a CSS length 0.46em is 0.46 of the current font size and has
  // nothing to do with the dialog width. A token that means one thing in SQF and
  // another in CSS is two tokens sharing a name.
  const css = committedCss();
  assert(!/--layout-/.test(css), 'theme.css emits --layout-* from SQF screen fractions; those are not CSS lengths');
});

t('launcher.css hardcodes no font size', () => {
  // Same class as the colour literals, and it shipped the same way: typeCssPx
  // existed, the file had 33 font-size declarations of its own, and every one of
  // the 33 was a number the token file had never heard of. A scale nothing reads
  // is documentation, not a token.
  const css = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'launcher.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [...css.matchAll(/font-size:\s*([^;]+)/g)]
    .map((m) => m[1].trim())
    // .92em is a ratio applied on top of an inherited size, not a size itself.
    .filter((v) => !v.startsWith('var(') && /^\d/.test(v));
  assert(
    found.length === 0,
    `launcher.css sets ${found.length} literal font-size(s), e.g. ${[...new Set(found)].slice(0, 3).join(', ')}; add them to typeCssPx`
  );
});

t('every step of the CSS type scale is used', () => {
  // Guards both directions at once. A dead step means someone added a token
  // instead of using one; an undeclared value means gen_theme.cjs skipped it.
  // The latter already happened: a filter that only accepted values starting
  // with a digit dropped `clamp(38px, 6.2vw, 78px)`, so the hero referenced
  // --type-display while the file never defined it.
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
  // The header comment once contained "--tx-*/--*-lit". "*/" ends a CSS comment,
  // so the rest of the comment was parsed as a selector and the first real rule
  // (`*, *::before { box-sizing: border-box }`) was thrown away. Every element
  // was content-box for the whole life of the file: inputs overflowed their
  // fields, the rail was taller than the window and pushed the language button
  // out of view. Nothing errored. The fix is to look at what the parser sees.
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
