// Generate the theme artefacts from theme/tokens.json.
//
//   node tools/gen_theme.cjs
//
// WHY A GENERATOR
// ---------------
// The colour and size values used to live in three places: addon/config.cpp
// (SQF colour arrays), launcher/src/ui/launcher.css (CSS custom properties) and
// nothing at all on the server. Three copies drift. They HAD drifted: the Eden
// dialog was using 0.019/0.020 while the launcher used 14-17px for the same
// concept, and the Eden side was measured unreadable in a real screenshot on
// 2026-09-27.
//
// SQF cannot read CSS at runtime, so the SQF constants have to be generated.
// That is the whole reason for this file.
//
// OUTPUTS (both committed, so a normal build needs no step):
//   addon/functions/fn_themeColor.sqf     hex -> SQF colour arrays, one function
//   launcher/src/ui/theme.css        :root custom properties
//
// THEME.REGISTRY is the first name of the generated SQF function. The menu
// calls EEM_fnc_theme, which is declared in CfgFunctions like any other.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TOKENS = path.join(ROOT, 'theme', 'tokens.json');
const OUT_SQF = path.join(ROOT, 'addon', 'functions', 'fn_themeColor.sqf');
const OUT_CSS = path.join(ROOT, 'launcher', 'src', 'ui', 'theme.css');

const t = JSON.parse(fs.readFileSync(TOKENS, 'utf8'));

/** "#a3bf35" -> [0.639, 0.749, 0.208, 1] (rounded to 3 decimals, as Arma wants). */
function toSqfColor(hex, alpha = 1) {
  const h = String(hex).replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) throw new Error(`not a #rrggbb colour: ${hex}`);
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const f = (n) => Number(n.toFixed(3));
  return `[${f(r)}, ${f(g)}, ${f(b)}, ${f(alpha)}]`;
}

/** Flatten the token groups into a stable list of key -> value (strings). */
function flatColors() {
  const out = [];
  for (const group of ['accent', 'surface', 'text', 'status', 'state']) {
    for (const [k, v] of Object.entries(t[group])) {
      if (typeof v === 'string' && v.startsWith('#')) out.push([`${group}.${k}`, v]);
    }
  }
  t.peerColors.list.forEach((v, i) => out.push([`peerColors.${i}`, v]));
  return out;
}

const colors = flatColors();
const sizes = Object.entries(t.type).filter(([, v]) => typeof v === 'number');
const layout = Object.entries(t.layout).filter(([, v]) => typeof v === 'number');

// ---------------------------------------------------------------- the picker
//
// The colour picker is 8 hues x 5 tones. The 40 values are DERIVED here rather
// than listed in tokens.json, because a list of 40 hexes is a list of 40 things
// to keep in step across the config, the CSS and the server - and the config
// already went wrong that way once, when the swatch classes copied a generator
// loop variable instead of carrying their own value.
//
// Deriving it means adding a tone is one line in tokens.json and everything
// downstream follows.
const hsvToRgb = (h, s, v) => {
  const c = v * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r = 0, g = 0, b = 0;
  if (hp < 1) [r, g, b] = [c, x, 0];
  else if (hp < 2) [r, g, b] = [x, c, 0];
  else if (hp < 3) [r, g, b] = [0, c, x];
  else if (hp < 4) [r, g, b] = [0, x, c];
  else if (hp < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = v - c;
  const f = (n) => Number((n + m).toFixed(3));
  return [f(r), f(g), f(b), 1];
};
const hex = (rgb) => '#' + rgb.slice(0, 3)
  .map((n) => Math.round(n * 255).toString(16).padStart(2, '0')).join('');

const PICKER = [];
for (const hue of t.picker.hues) {
  for (const tone of t.picker.tones) {
    PICKER.push({ hue, tone, rgb: hsvToRgb(hue, t.picker.saturation, tone) });
  }
}
const PICKER_HEX = PICKER.map((p) => hex(p.rgb));

// The server validates a claimed marker colour against a closed set, so it needs
// the same 40. It cannot read this file, so the list is emitted next to it.
const OUT_PALETTE = path.join(ROOT, 'server', 'src', 'palette.ts');
const paletteTs = [
  '// GENERATED FILE - do not edit.',
  '// Source: theme/tokens.json (picker.hues / picker.tones / picker.saturation)',
  '// Regenerate: node tools/gen_theme.cjs',
  '//',
  '// The colours a client is allowed to claim for its marker. Closed on purpose:',
  '// a marker is drawn over somebody else\'s terrain, so an unvalidated value',
  '// would let one client paint the map, and would let it send a 4KB array where',
  '// a colour belongs. tools/theme.test.mjs fails if this drifts from the tokens.',
  "'use strict';",
  '',
  `const PEER_PALETTE = ${JSON.stringify(PICKER_HEX)};`,
  '',
  '/** "#a3bf35" -> [0.639, 0.749, 0.208] (alpha is added by the caller). */',
  'function hexToRgb(h: string): number[] | null {',
  "  const s = String(h).replace('#', '');",
  "  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;",
  '  return [0, 2, 4].map((i) => Number((parseInt(s.slice(i, i + 2), 16) / 255).toFixed(3)));',
  '}',
  '',
  '/** The 40 allowed colours, as [r,g,b] triples. */',
  'function peerPalette(): number[][] {',
  '  return PEER_PALETTE.map((h) => hexToRgb(h)).filter((c): c is number[] => c !== null);',
  '}',
  '',
  'module.exports = { PEER_PALETTE, peerPalette, hexToRgb };',
  ''
].join('\n');
fs.mkdirSync(path.dirname(OUT_PALETTE), { recursive: true });
fs.writeFileSync(OUT_PALETTE, paletteTs, 'utf8');

// The alpha placeholder has to become a runtime expression, not a literal.
// Simpler and clearer: emit each entry with a small runtime alpha fix instead.
const sqfReal = [
  '// GENERATED FILE - do not edit.',
  '// Source: theme/tokens.json   Regenerate: node tools/gen_theme.cjs',
  '//',
  '// SQF cannot read CSS, so the Eden dialog needs its own copy of the palette.',
  '// This file IS that copy. tools/theme.test.mjs fails if it drifts from the',
  '// tokens, which is the only reason the two cannot diverge silently.',
  '//',
  '// Usage:',
  '//     private _accent = call EEM_fnc_themeColor;                      // default',
  '//     private _warn   = (call EEM_fnc_themeColor) getOrDefault ["status.warn", [1,1,1,1]];',
  '//     private _fade   = (call EEM_fnc_themeColor) getOrDefault ["accent.base", [1,1,1,1]];',
  '//     _fade set [3, 0.4];                                           // translucent',
  '',
  'params ["_name"];',
  'if !(_name isEqualType "") then { _name = "" };',
  'private _t = createHashMapFromArray [',
  // Every entry needs a trailing comma except the last: the file is read line
  // by line, and a missing one is a syntax error that kills the whole
  // function, which is the same silent-death class as everywhere else in SQF.
  // The spread matters: without it join() flattens the array into one line and
  // the entries end up separated by a stray comma.
  ...colors.map(([k, v], i) => `    [${JSON.stringify(k)}, ${toSqfColor(v)}]${i < colors.length - 1 ? ',' : ''}`),
  '];',
  'if (_name != "") exitWith { _t getOrDefault [_name, [1, 1, 1, 1]] };',
  '_t',
  ''
].join('\n');

fs.mkdirSync(path.dirname(OUT_SQF), { recursive: true });
fs.writeFileSync(OUT_SQF, sqfReal, 'utf8');

// ---------------------------------------------------------------- CSS
//
// The CSS side needs its OWN numbers, not the SQF ones with a unit swapped in.
// Two unit systems describe two different coordinate spaces:
//
//   sizeEx 0.028   a fraction of screen HEIGHT  (Arma config / draw space)
//   17px           a pixel on a desktop app     (CSS space)
//
// The first version of this file emitted the SQF fractions with a 'rem' suffix,
// which produced --type-display: 0.042rem - a font size of essentially zero,
// since rem resolves against the root font size rather than the screen height.
// A token shared across two spaces has to be a shared ROLE, not a shared
// number, so type (SQF) and typeCssPx (CSS) are separate blocks and each is
// emitted with the unit its space actually uses.
const kebab = (k) => k.replace(/([A-Z])/g, '-$1').toLowerCase();

// A CSS value can start with a digit (20px), a dot (.92em), a minus, or a
// function name (clamp(38px, 6.2vw, 78px)). The first version of this line
// required a leading digit or dot, which silently dropped --type-display: the
// hero ended up referencing a custom property that was never emitted, and the
// hero is the first thing anyone sees.
const cssPx = Object.entries(t.typeCssPx).filter(([k, v]) => !k.startsWith('$') && typeof v === 'string' && v.trim() !== '');
// $comment is a documentation key living beside the real values, so it has to
// be filtered out of every group. The first version of this file did not, and
// emitted `--sp-$comment: Spacing steps, px. Same reasoning as shape.px;` into
// the stylesheet: a custom property whose name is not a valid identifier, from a
// comment. Nothing failed, the CSS simply had one more junk declaration.
const shape = Object.entries(t.shape).filter(([k, v]) => !k.startsWith('$') && typeof v === 'number');
const space = Object.entries(t.space).filter(([k, v]) => !k.startsWith('$') && typeof v === 'number');
const shadow = Object.entries(t.shadow).filter(([k, v]) => !k.startsWith('$') && typeof v === 'string');
// The olive-era effect and backdrop values are for the Eden dialog and the
// legacy surface; the ACETATE launcher reads one of them.
const LAUNCHER_EFFECTS = ['scrollThumbHover'];

// ---------------------------------------------------------------- ACETATE
//
// The launcher identity: a dark chart table, printed map-paper sheets on it,
// collaborators as grease-pencil acetate overlays. The colours, fonts, motion
// and textures live in tokens.json (acetate, acetateAux, textTable, textPaper,
// alpha, acetateFonts, acetateMotion, texture); this section only emits them.
// Names use the same kebab rule as tools/gen_panel.cjs (a digit starts a new
// segment: sheet2 -> --sheet-2) so the launcher and the in-game panel agree.
const kebabD = (k) => k.replace(/([A-Z0-9])/g, '-$1').toLowerCase();
const hexes = (obj) => Object.entries(obj)
  .filter(([k, v]) => !k.startsWith('$') && typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v));
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// Minimal data-URI encoding: only the characters that break a url("...") or a
// fragment need escaping; single quotes replace the double quotes inside.
function svgDataUri(file) {
  const svg = fs.readFileSync(file, 'utf8').trim().replace(/"/g, "'").replace(/\s*[\r\n]+\s*/g, '');
  const enc = svg.replace(/%/g, '%25').replace(/#/g, '%23').replace(/</g, '%3C').replace(/>/g, '%3E');
  return 'url("data:image/svg+xml,' + enc + '")';
}

const acetateLines = [
  '',
  '  /* ACETATE: the table and the sheets printed on it. */',
  ...hexes(t.acetate).map(([k, v]) => `  --${kebabD(k)}: ${v};`),
  '  /* text-safe twins of the accents, and the two extra status colours */',
  ...hexes(t.acetateAux).map(([k, v]) => `  --${kebabD(k)}: ${v};`),
  '  /* text on the table (tx) and on paper (pp); 3 is decorative only */',
  ...hexes(t.textTable).map(([k, v]) => `  --tx-${k.replace(/^fg/, '')}: ${v};`),
  ...hexes(t.textPaper).map(([k, v]) => `  --pp-${k.replace(/^fg/, '')}: ${v};`),
  '',
  '  /* derived tints: --<colour>-a<percent> */',
  ...t.alpha.of.flatMap((pathStr) => {
    const [g, k] = pathStr.split('.');
    const hx = t[g] && t[g][k];
    if (!hx) throw new Error('alpha.of names a missing colour: ' + pathStr);
    const [r, gg, b] = rgbOf(hx);
    return t.alpha.levels.map((lv) => `  --${kebabD(k)}-a${lv}: rgba(${r}, ${gg}, ${b}, ${Number((lv / 100).toFixed(2))});`);
  }),
  '',
  `  --font-display: ${t.acetateFonts.display};`,
  ...Object.entries(t.acetateMotion)
    .filter(([k, v]) => !k.startsWith('$') && typeof v === 'number')
    .map(([k, v]) => `  --dur-${kebabD(k)}: ${v}ms;`),
  `  --ease: ${t.acetateMotion.easing};`,
  '',
  ...Object.entries(t.texture)
    .filter(([k, v]) => !k.startsWith('$') && typeof v === 'string')
    .map(([k, v]) => `  --tex-${kebabD(k)}: ${v};`),
  '  /* topographic contour tiles (tools/gen_texture.cjs): --tex-table on the table, --tex-paper on sheets. 576px, seamless, use as background-image with background-size 576px */',
  ...['table', 'paper'].map((k) => `  --tex-${k}: ${svgDataUri(path.join(ROOT, 'theme', 'texture', `contours-${k}.svg`))};`)
];

const fontFaceCss = [
  '/* Self-hosted fonts (SIL OFL 1.1, licences in launcher/src/ui/fonts). Latin +',
  '   latin-ext. font-display: swap, and every stack ends in a system font, so a',
  '   missing file degrades instead of breaking. */',
  ...t.acetateFonts.faces.map((f) => [
    '@font-face {',
    `  font-family: '${f.family}';`,
    '  font-style: normal;',
    `  font-weight: ${f.weight};`,
    '  font-display: swap;',
    `  src: url('/fonts/${f.file}') format('woff2');`,
    `  unicode-range: ${f.range};`,
    '}'
  ].join('\n')),
  ''
];

const reducedMotionCss = [
  '',
  '/* prefers-reduced-motion: every ACETATE duration goes to zero, and anything',
  '   still animating is cut to a single frame. Nothing in the launcher depends',
  '   on an animation to convey state: stamps and rows are readable at frame 1. */',
  '@media (prefers-reduced-motion: reduce) {',
  '  :root { ' + Object.entries(t.acetateMotion)
    .filter(([, v]) => typeof v === 'number')
    .map(([k]) => `--dur-${kebabD(k)}: 0ms;`).join(' ') + ' }',
  '  *, *::before, *::after {',
  '    animation-duration: 0.001ms !important;',
  '    animation-delay: 0ms !important;',
  '    animation-iteration-count: 1 !important;',
  '    transition-duration: 0.001ms !important;',
  '    scroll-behavior: auto !important;',
  '  }',
  '}',
  ''
];

const css = [
  '/* GENERATED FILE - do not edit.',
  '   Source: theme/tokens.json   Regenerate: node tools/gen_theme.cjs',
  '   theme.css must stay FIRST in the launcher stylesheet: a later :root would',
  '   silently win, and 28 of these properties used to be redefined by hand in',
  '   launcher.css, which made this file inert. tools/theme.test.mjs fails on',
  '   any :root or colour literal in launcher.css. */',
  ...fontFaceCss,
  ':root {',
  `  /* ${t.name} theme v${t.version} */`,
  '  /* The launcher paints only from the ACETATE names below. The olive palette',
  '     (accent/bg/fg/ok/warn/err/info) is the Eden dialog identity, is generated into',
  '     fn_themeColor.sqf, and is deliberately NOT emitted here: a second palette in',
  '     the stylesheet is one wrong var() away from being wired in by mistake. */',
  '  /* peer marker colours: the 8 defaults, then the 40 picker cells',
  "     (8 hues x 5 tones), derived from tokens.picker rather than listed. */",
  ...t.peerColors.list.map((c, i) => `  --peer-${i}: ${c};`),
  ...PICKER_HEX.map((c, i) => `  --pick-${i}: ${c};`),
  '',
  '  /* type scale. See the header: the SQF fractions are a different unit. */',
  ...cssPx.map(([k, v]) => `  --type-${kebab(k)}: ${v};`),
  '',
  `  --font: ${t.font.sans};`,
  `  --mono: ${t.font.mono};`,
  '',
  '  /* shape and spacing, px */',
  ...shape.map(([k, v]) => `  --r-${kebab(k)}: ${v}px;`),
  ...space.map(([k, v]) => `  --sp-${kebab(k)}: ${v}px;`),
  '',
  '  /* elevation: one hairline shadow for controls, one lift for the sheets and the toast */',
  ...shadow.map(([k, v]) => `  --shadow-${kebab(k)}: ${v};`),
  '',
  '  /* the scrollbar thumb is the only interaction value the launcher still reads */',
  ...Object.entries(t.effect)
    .filter(([k, v]) => LAUNCHER_EFFECTS.includes(k) && typeof v === 'string')
    .map(([k, v]) => `  --${kebab(k)}: ${v};`),
  ...acetateLines,
  '}',
  '',
  '/* t.layout is deliberately NOT emitted here. Those are fractions of the screen',
  '   (an Arma config x/y/w/h is a fraction), so 0.46 as a CSS length is 0.46em',
  '   of the current font size and has nothing to do with the dialog width. The',
  '   dialog dimensions live in config.cpp; tools/theme.test.mjs checks them',
  '   there. A token that means one thing in SQF and another in CSS is two',
  '   tokens with one name, which is worse than having none. */',
  ...reducedMotionCss
].join('\n');

fs.mkdirSync(path.dirname(OUT_CSS), { recursive: true });
fs.writeFileSync(OUT_CSS, css, 'utf8');

console.log(`gen_theme: ${colors.length} colours, ${sizes.length} SQF sizes, ${cssPx.length} CSS sizes`);
console.log(`  -> ${path.relative(ROOT, OUT_SQF)}`);
console.log(`  -> ${path.relative(ROOT, OUT_CSS)}`);
