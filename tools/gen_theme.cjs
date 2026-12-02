// Generate the theme artefacts from theme/tokens.json: node tools/gen_theme.cjs
// SQF cannot read CSS, so one token file feeds every surface. Outputs (committed):
// addon/functions/fn_themeColor.sqf, launcher/src/ui/theme.css, server/src/palette.ts.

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
// The picker is hues x tones, derived here rather than listed in tokens.json, so
// the CSS and the server copy cannot drift apart.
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

// The server validates a claimed marker colour against this closed set.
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
  // A comma after every entry but the last: one SQF syntax error kills the whole
  // function (AGENTS.md §4.7). The spread keeps one entry per line.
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
// CSS needs its own numbers: sizeEx 0.028 is a fraction of screen height, 17px a
// pixel. Emitting SQF fractions as rem gives near-zero type, so type (SQF) and
// typeCssPx (CSS) are separate token blocks.
const kebab = (k) => k.replace(/([A-Z])/g, '-$1').toLowerCase();

// A CSS value may start with a function name (clamp(...)), not only a digit.
const cssPx = Object.entries(t.typeCssPx).filter(([k, v]) => !k.startsWith('$') && typeof v === 'string' && v.trim() !== '');
// $-prefixed keys are documentation, never values.
const shape = Object.entries(t.shape).filter(([k, v]) => !k.startsWith('$') && typeof v === 'number');
const space = Object.entries(t.space).filter(([k, v]) => !k.startsWith('$') && typeof v === 'number');
const shadow = Object.entries(t.shadow).filter(([k, v]) => !k.startsWith('$') && typeof v === 'string');
// The only effect token the launcher reads.
const LAUNCHER_EFFECTS = ['scrollThumbHover'];

// ---------------------------------------------------------------- ACETATE
//
// Launcher identity tokens (acetate*, text*, alpha, texture). Names use the same
// kebab rule as gen_panel.cjs (sheet2 -> --sheet-2) so both surfaces agree.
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

// ---------------------------------------------------------------- APP (sober look, light + dark)
//
// One declaration per key, light-dark(L, D): the page picks the scheme with color-scheme (system by
// default, html[data-theme] to force), so there is no second :root block and no duplicate property.
const appKeys = Object.keys(t.app.light).filter((k) => !k.startsWith('$'));
for (const k of appKeys) {
  if (!/^#[0-9a-fA-F]{6}$/.test(t.app.light[k]) || !/^#[0-9a-fA-F]{6}$/.test(t.app.dark[k] || '')) throw new Error('app.' + k + ' needs a #rrggbb light AND dark value');
}
const appLines = [
  '',
  '  /* APP: the desktop app, the same sober look as the website. --ui-<key>: light-dark(light, dark). */',
  ...appKeys.map((k) => `  --ui-${kebabD(k)}: light-dark(${t.app.light[k]}, ${t.app.dark[k]});`),
  `  --ui-font: ${t.app.font};`,
  `  --ui-mono: ${t.app.mono};`,
  `  --ui-shadow: ${t.app.shadow};`,
  `  --ui-ctl: ${t.app.ctl}px;`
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
  ...appLines,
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
