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
const motion = Object.entries(t.motion).filter(([k, v]) => !k.startsWith('$') && typeof v === 'number');

const css = [
  '/* GENERATED FILE - do not edit.',
  '   Source: theme/tokens.json   Regenerate: node tools/gen_theme.cjs',
  '   theme.css must stay FIRST in the launcher stylesheet: a later :root would',
  '   silently win, and 28 of these properties used to be redefined by hand in',
  '   launcher.css, which made this file inert. tools/theme.test.mjs fails on',
  '   any :root or colour literal in launcher.css. */',
  ':root {',
  `  /* ${t.name} theme v${t.version} */`,
  `  --accent: ${t.accent.base};`,
  `  --accent-strong: ${t.accent.strong};`,
  `  --accent-dim: ${t.accent.dim};`,
  `  --accent-ink: ${t.accent.ink};`,
  '',
  `  --bg-0: ${t.surface.bg0};`,
  `  --bg-1: ${t.surface.bg1};`,
  `  --bg-2: ${t.surface.bg2};`,
  `  --bg-3: ${t.surface.bg3};`,
  `  --line: ${t.surface.line};`,
  `  --scrim: ${t.surface.scrim};`,
  '',
  `  --fg-0: ${t.text.fg0};`,
  `  --fg-1: ${t.text.fg1};`,
  `  --fg-2: ${t.text.fg2};`,
  `  --fg-3: ${t.text.fg3};`,
  '',
  `  --ok: ${t.status.ok};`,
  `  --warn: ${t.status.warn};`,
  `  --err: ${t.status.error};`,
  `  --info: ${t.status.info};`,
  '',
  `  --offline: ${t.state.offline};`,
  `  --online: ${t.state.online};`,
  '',
  '  /* peer marker colours, index 0 is the default for a client that sent none */',
  ...t.peerColors.list.map((c, i) => `  --peer-${i}: ${c};`),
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
  '  /* elevation and motion */',
  ...shadow.map(([k, v]) => `  --shadow-${kebab(k)}: ${v};`),
  ...motion.map(([k, v]) => `  --t-${kebab(k)}: ${v}ms cubic-bezier(.4,0,.2,1);`),
  '',
  '  /* interaction and overlay values; see the effect group in tokens.json */',
  ...Object.entries(t.effect)
    .filter(([k, v]) => !k.startsWith('$') && typeof v === 'string')
    .map(([k, v]) => `  --${kebab(k)}: ${v};`),
  '',
  '  /* the decorative backdrop behind the whole app */',
  ...Object.entries(t.backdrop)
    .filter(([k, v]) => !k.startsWith('$') && typeof v === 'string')
    .map(([k, v]) => `  --bd-${kebab(k)}: ${v};`),
  '}',
  '',
  '/* t.layout is deliberately NOT emitted here. Those are fractions of the screen',
  '   (an Arma config x/y/w/h is a fraction), so 0.46 as a CSS length is 0.46em',
  '   of the current font size and has nothing to do with the dialog width. The',
  '   dialog dimensions live in config.cpp; tools/theme.test.mjs checks them',
  '   there. A token that means one thing in SQF and another in CSS is two',
  '   tokens with one name, which is worse than having none. */',
  ''
].join('\n');

fs.mkdirSync(path.dirname(OUT_CSS), { recursive: true });
fs.writeFileSync(OUT_CSS, css, 'utf8');

console.log(`gen_theme: ${colors.length} colours, ${sizes.length} SQF sizes, ${cssPx.length} CSS sizes`);
console.log(`  -> ${path.relative(ROOT, OUT_SQF)}`);
console.log(`  -> ${path.relative(ROOT, OUT_CSS)}`);
