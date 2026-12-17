// Generate the theme artefacts from theme/tokens.json: node tools/gen_theme.cjs
// SQF cannot read CSS, so one token file feeds every surface. Outputs (committed):
// addon/functions/fn_themeColor.sqf, app-native/src/gen/theme.rs, console/theme.css. No --check mode:
// tools/theme.test.mjs runs this and fails when fn_themeColor.sqf or console/theme.css comes out different.
// The picker palette (picker.* tokens) has no output any more: the server keeps its own copy
// (server-rs/src/palette.rs) and tools/theme.test.mjs derives the grid from the tokens and compares. Run by tools/build.bat and tools/release.bat.
// The text inside the string arrays below is generated output: edit it as code, not as comments.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TOKENS = path.join(ROOT, 'theme', 'tokens.json');
const OUT_SQF = path.join(ROOT, 'addon', 'functions', 'fn_themeColor.sqf');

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

// Sizes in CSS pixels (typeCssPx), radii and spacing: the native app's metrics. $-prefixed keys are documentation.
const cssPx = Object.entries(t.typeCssPx).filter(([k, v]) => !k.startsWith('$') && typeof v === 'string' && v.trim() !== '');
const shape = Object.entries(t.shape).filter(([k, v]) => !k.startsWith('$') && typeof v === 'number');
const space = Object.entries(t.space).filter(([k, v]) => !k.startsWith('$') && typeof v === 'number');
const kebabD = (k) => k.replace(/([A-Z0-9])/g, '-$1').toLowerCase();
const rgbOf = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
// APP: the sober look of the app, the website and the console, light and dark.
const appKeys = Object.keys(t.app.light).filter((k) => !k.startsWith('$'));
for (const k of appKeys) {
  if (!/^#[0-9a-fA-F]{6}$/.test(t.app.light[k]) || !/^#[0-9a-fA-F]{6}$/.test(t.app.dark[k] || '')) throw new Error('app.' + k + ' needs a #rrggbb light AND dark value');
}

// app-native/src/gen/theme.rs. The native app paints from the same `app` palette as the website: light and dark, one accent.
// Sizes are px (egui points); typeCssPx values that are not plain px (display: clamp(a, vw, b)) give their bounds.
const OUT_RS = path.join(ROOT, 'app-native', 'src', 'gen', 'theme.rs');
const snake = (k) => k.replace(/([A-Z0-9])/g, '_$1').toLowerCase().replace(/^_/, '');
const rsRgb = (h) => `[${rgbOf(h).join(', ')}]`;
const pxNums = (v) => (String(v).match(/(\d+(?:\.\d+)?)px/g) || []).map((x) => parseFloat(x));
const rsF = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n));
const rsType = [];
for (const [k, v] of cssPx) {
  const n = pxNums(v);
  if (n.length === 1) rsType.push(`pub const TYPE_${snake(k).toUpperCase()}: f32 = ${rsF(n[0])};`);
  else if (n.length >= 2) {
    rsType.push(`pub const TYPE_${snake(k).toUpperCase()}_MIN: f32 = ${rsF(Math.min(...n))};`);
    rsType.push(`pub const TYPE_${snake(k).toUpperCase()}_MAX: f32 = ${rsF(Math.max(...n))};`);
  }
}
const rs = [
  '// GENERATED FILE - do not edit.',
  '// Source: theme/tokens.json (app, shape, space, typeCssPx)   Regenerate: node tools/gen_theme.cjs',
  '',
  '#[derive(Clone, Copy, Debug, PartialEq)]',
  'pub struct Palette {',
  ...appKeys.map((k) => `    pub ${snake(k)}: [u8; 3],`),
  '}',
  '',
  ...['light', 'dark'].flatMap((s) => [
    `pub const ${s.toUpperCase()}: Palette = Palette {`,
    ...appKeys.map((k) => `    ${snake(k)}: ${rsRgb(t.app[s][k])},`),
    '};',
    ''
  ]),
  `pub const CTL: f32 = ${rsF(t.app.ctl)};`,
  ...shape.map(([k, v]) => `pub const RADIUS_${snake(k).toUpperCase()}: f32 = ${rsF(v)};`),
  `pub const SPACE: [f32; ${space.length}] = [${space.map(([, v]) => rsF(v)).join(', ')}];`,
  ...rsType,
  ''
].join('\n');
fs.mkdirSync(path.dirname(OUT_RS), { recursive: true });
fs.writeFileSync(OUT_RS, rs, 'utf8');

// console/theme.css: the admin console the server embeds (tools/gen_console.cjs folds it into
// one page). Same `app` palette as the app, as two plain blocks rather than light-dark(): the page sets html[data-theme] before its first paint.
const OUT_CONSOLE = path.join(ROOT, 'console', 'theme.css');
const consoleVars = (s) => [
  `  color-scheme: ${s};`,
  ...appKeys.map((k) => `  --${kebabD(k)}: ${t.app[s][k]};`)
];
const consoleCss = [
  '/* GENERATED FILE - do not edit.',
  '   Source: theme/tokens.json (app)   Regenerate: node tools/gen_theme.cjs, then node tools/gen_console.cjs */',
  ':root {',
  ...consoleVars('light'),
  `  --sans: ${t.app.font};`,
  `  --mono: ${t.app.mono};`,
  `  --display: ${t.acetateFonts.display};`,
  `  --shadow: ${t.app.shadow};`,
  '}',
  ':root[data-theme="dark"] {',
  ...consoleVars('dark'),
  '}',
  ''
].join('\n');
fs.mkdirSync(path.dirname(OUT_CONSOLE), { recursive: true });
fs.writeFileSync(OUT_CONSOLE, consoleCss, 'utf8');

console.log(`gen_theme: ${colors.length} colours, ${sizes.length} SQF sizes, ${cssPx.length} CSS sizes`);
console.log(`  -> ${path.relative(ROOT, OUT_CONSOLE)}`);
console.log(`  -> ${path.relative(ROOT, OUT_RS)}`);
console.log(`  -> ${path.relative(ROOT, OUT_SQF)}`);
