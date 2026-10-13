'use strict';
// Build addon/ui/panel.html from addon/ui-src/.
//
//   node tools/gen_panel.cjs            write addon/ui/panel.html (+ panel_keys.sqf)
//   node tools/gen_panel.cjs --check    exit 1 if either is stale, write nothing
//
// The panel is ONE self-contained file: CSS, JS, tokens, strings, the rendered
// documentation sources and the versions are all inlined. The engine gives a
// page no base URL, so <script src> and <link> cannot resolve, and the page is
// not allowed a network (tools/panel_bridge.test.mjs scans for that).
//
// Inputs (all read-only here):
//   addon/ui-src/{panel.css,bridge.js,mock.js,boot.js,app.js,markdown.js,acetate.json,index.tpl.html}
//   launcher/src/ui/components/commands.js           the shared command parser, INLINED (the panel's command line)
//   launcher/src/ui/components/colorpicker.{js,css}   the shared colour picker, INLINED
//                                                     (an ES module there, a plain script here)
//   theme/tokens.json           peerColors.list (the 8 presets); optional `acetate` group
//   i18n/strings.json           every panel.* key, both languages
//   docs/*.md                   the in-game documentation
//   version.json                the versions the About view prints
//
// Two properties it enforces, because both have shipped broken before:
//   * every panel.* key used by app.js exists in EN and FR, and every panel.*
//     key in strings.json is used (a dead key is a second place to edit);
//   * the embedded JSON never contains the two-character sequence "://" or a
//     raw "</script": slashes are written as "\/" (valid JSON, identical value)
//     so the static "no external URL" scan is meaningful for the whole file.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'addon', 'ui-src');
const OUT = path.join(ROOT, 'addon', 'ui', 'panel.html');
const OUT_KEYS = path.join(SRC, 'panel_keys.sqf');
const CHECK = process.argv.includes('--check');

// [id, file, language of the document, short display name per UI language].
// The index shows the documents written in the UI language first and lists the
// others under a labelled "only in <lang>" group, so a French reader is never
// handed an English page unlabelled. LOBBY.md is not embedded: it describes the
// lobby.* vocabulary that was deleted (commit a3bc41a).
const DOCS = [
  ['GUIDE', 'GUIDE.md', 'fr', { en: 'Getting started', fr: 'Démarrage' }],
  ['TROUBLESHOOTING', 'TROUBLESHOOTING.md', 'fr', { en: 'Troubleshooting', fr: 'Dépannage' }],
  ['BRANCHES', 'BRANCHES.md', 'en', { en: 'Branches and merge', fr: 'Branches et fusion' }],
  ['PROTOCOL', 'PROTOCOL.md', 'en', { en: 'Protocol', fr: 'Protocole' }],
  ['ARCHITECTURE', 'ARCHITECTURE.md', 'en', { en: 'Architecture', fr: 'Architecture' }],
  ['CONFLICTS', 'CONFLICTS.md', 'en', { en: 'Conflicts and undo', fr: 'Conflits et annulation' }],
  ['COMPAT', 'COMPAT.md', 'en', { en: 'Compatibility', fr: 'Compatibilité' }]
];

const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n?/g, '\n');
const fail = (m) => { console.error('gen_panel: ' + m); process.exit(1); };

/** JSON safe to sit inside a <script> and free of "://". */
function safeJson(v) {
  return JSON.stringify(v)
    .replace(/[\u007f-￿]/g, (c) => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4))
    .replace(/</g, '\\u003c')
    .replace(/\//g, '\\/');
}

const kebab = (k) => k.replace(/([A-Z0-9])/g, '-$1').toLowerCase();

function build() {
  const version = JSON.parse(read(path.join(ROOT, 'version.json')));
  const tokens = JSON.parse(read(path.join(ROOT, 'theme', 'tokens.json')));
  const strings = JSON.parse(read(path.join(ROOT, 'i18n', 'strings.json')));
  const acetate = Object.assign({}, JSON.parse(read(path.join(SRC, 'acetate.json'))), tokens.acetate || {});

  // ---- tokens -> :root
  const vars = [];
  for (const [k, v] of Object.entries(acetate)) {
    if (k.startsWith('$')) continue;
    if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) fail(`acetate.${k} is not #rrggbb: ${v}`);
    vars.push(`  --${kebab(k)}: ${v.toLowerCase()};`);
  }
  const rootCss = ':root {\n' + vars.join('\n') + '\n}';

  // ---- presets: the 8 predefined colours
  const presets = (tokens.peerColors && tokens.peerColors.list) || [];
  if (presets.length !== 8) fail(`theme/tokens.json peerColors.list must hold 8 colours, has ${presets.length}`);
  for (const c of presets) if (!/^#[0-9a-fA-F]{6}$/.test(c)) fail(`bad preset colour ${c}`);

  // ---- app source and key discipline
  const app = read(path.join(SRC, 'app.js'));
  const views = (/var VIEWS = \[([^\]]*)\]/.exec(app) || [, ''])[1].match(/'([a-z]+)'/g) || [];
  if (views.length !== 10) fail(`app.js VIEWS should list 10 views, found ${views.length}`);
  const navOrder = (/var NAV = \[([^\]]*)\]/.exec(app) || [, ''])[1].match(/'([a-z]+)'/g) || [];
  if (navOrder.slice().sort().join() !== views.slice().sort().join()) fail('app.js NAV must list exactly the views of VIEWS, in display order');
  const used = new Set([...app.matchAll(/'(panel\.[A-Za-z0-9.]*[A-Za-z0-9])'/g)].map((m) => m[1]));
  for (const v of views) used.add('panel.nav.' + v.replace(/'/g, ''));
  const langs = ['en', 'fr'];
  const have = {};
  for (const l of langs) {
    // panel.fb.* and panel.msg.* are consumed by SQF (fn_tr), not by the page.
    have[l] = Object.keys(strings[l] || {}).filter((k) => k.startsWith('panel.') && !/^panel\.(fb|msg)\./.test(k));
  }
  const problems = [];
  for (const l of langs) {
    // A key used as X may be defined as X, or as the plural pair X.one + X.other
    // (app.js tn()). A defined X.one / X.other counts as used when X is.
    const defined = (k) => have[l].includes(k) || (have[l].includes(k + '.one') && have[l].includes(k + '.other'));
    const isUsed = (k) => used.has(k) || used.has(k.replace(/\.(one|other)$/, ''));
    for (const k of used) if (!defined(k)) problems.push(`${l} lacks ${k}`);
    for (const k of have[l]) if (!isUsed(k)) problems.push(`${l}.${k} is defined but app.js never uses it`);
  }
  for (const k of have.en) {
    const ph = (s) => [...new Set(String(s).match(/%\d/g) || [])].sort().join(',');
    if (ph(strings.en[k]) !== ph(strings.fr[k])) problems.push(`placeholder mismatch on ${k}`);
  }
  if (problems.length) fail('i18n keys out of step with app.js:\n  ' + problems.slice(0, 25).join('\n  '));
  const i18n = {};
  for (const l of langs) { i18n[l] = {}; for (const k of have[l].sort()) i18n[l][k] = strings[l][k]; }

  // ---- docs
  const docs = DOCS.map(([id, file, lang, names]) => {
    // Source-repo phrasing means nothing in-game: rewrite it for the embedded copy only.
    const md = read(path.join(ROOT, 'docs', file))
      .replace(/Note\.md asked for a /g, 'The design calls for a ')
      .replace(/per Note\.md Phase (\d+)/g, 'per the Phase $1 spec');
    const title = (/^#\s+(.+)$/m.exec(md) || [, id])[1].replace(/`/g, '').trim();
    return { id, title, lang, names, md };
  });

  // The logo (theme/logo/eem-mark.svg) and the topographic table texture
  // (theme/texture/contours-table.svg) travel as DATA, not as url(): the page may
  // not contain a CSS image reference or an http(s) string (the xmlns), so app.js builds
  // inline <svg> from the path / the tile body (url(#id) is the one allowed form).
  const markSvg = read(path.join(ROOT, 'theme', 'logo', 'eem-mark.svg'));
  const mark = { viewBox: /viewBox="([^"]+)"/.exec(markSvg)[1], d: /<path d="([^"]+)"/.exec(markSvg)[1] };
  const topoSvg = read(path.join(ROOT, 'theme', 'texture', 'contours-table.svg')).trim();
  const topoM = /^<svg[^>]*width="(\d+)"[^>]*>([\s\S]*)<\/svg>$/.exec(topoSvg);
  if (!topoM) fail('contours-table.svg has an unexpected shape');
  const topo = { size: Number(topoM[1]), body: topoM[2].replace(/\s*[\r\n]+\s*/g, '') };

  const data = {
    mark, topo,
    versions: { addon: version.addon, server: version.server, launcher: version.launcher, protocol: version.protocol, label: version.label },
    presets,
    i18n,
    docs
  };

  // The shared picker is an ES module (export line, no globals). Here it becomes
  // one plain script: the export line is dropped and the module body is wrapped so
  // its helpers (clamp, parseHex, ...) do not leak into the page. app.js reads it
  // as window.EEM_CP.
  const cpSrc = read(path.join(ROOT, 'launcher', 'src', 'ui', 'components', 'colorpicker.js'));
  if (/^\s*import\s/m.test(cpSrc)) fail('colorpicker.js imports something: it cannot be inlined');
  const cpBody = cpSrc.replace(/^export\s*\{[^}]*\};?\s*$/m, '');
  if (/\bexport\b/.test(cpBody.replace(/\/\/[^\n]*/g, ''))) fail('colorpicker.js has an export the inliner does not know');
  const cpJs = 'var EEM_CP = (function () {\n' + cpBody.trim() + '\nreturn { createColorPicker: createColorPicker, parseHex: parseHex, toHex: toHex };\n})();';
  const cpCss = read(path.join(ROOT, 'launcher', 'src', 'ui', 'components', 'colorpicker.css'));

  // The command parser is ONE file shared with the launcher's browser console and the terminal
  // program (launcher/src/ui/components/commands.js). It is a UMD module; here it gets a `module`
  // to export into, and its leading doc comment is dropped (it names script tags and URLs the
  // page's static scan rightly refuses to see anywhere in panel.html).
  const cmdSrc = read(path.join(ROOT, 'launcher', 'src', 'ui', 'components', 'commands.js'));
  if (/^\s*(import|export)\s/m.test(cmdSrc)) fail('commands.js uses ES module syntax: it cannot be inlined');
  const cmdBody = cmdSrc.replace(/^\/\*[\s\S]*?\*\/\s*/, '');
  if (cmdBody === cmdSrc) fail('commands.js must start with its doc comment (gen_panel drops it)');
  const cmdJs = ['var EEM_CMD = (function () {', 'var module = { exports: {} };', cmdBody.trim(), 'return module.exports;', '})();'].join('\n');

  const js = [
    read(path.join(SRC, 'markdown.js')),
    cpJs,
    cmdJs,
    read(path.join(SRC, 'bridge.js')),
    read(path.join(SRC, 'mock.js')),
    read(path.join(SRC, 'boot.js')),
    app
  ].join('\n');
  if (/<\/script/i.test(js)) fail('a source file contains "</script", which would end the inline block');

  const html = read(path.join(SRC, 'index.tpl.html'))
    .replace('/*@TOKENS@*/', () => rootCss)
    .replace('/*@CSS@*/', () => cpCss + '\n' + read(path.join(SRC, 'panel.css')))
    .replace('/*@DATA@*/', () => 'window.EEM_DATA = ' + safeJson(data) + ';')
    .replace('/*@JS@*/', () => js);

  // ---- panel_keys.sqf: lets tools/i18n.test.mjs (which scans .sqf under addon/)
  //      see that the panel keys are consumed. The real check is above.
  const keys = [
    '// GENERATED by tools/gen_panel.cjs - do not edit.',
    '// The panel keys consumed by addon/ui-src/app.js. This file exists so the',
    '// dead-key check in tools/i18n.test.mjs, which reads .sqf files, sees them.',
    '// The authoritative check (every key used and defined in EN and FR) is in',
    '// tools/gen_panel.cjs and runs on every build.',
    // a plural base X (app.js tn()) is listed as X.one and X.other, the keys that exist
    ...[...used].flatMap((k) => (have.en.includes(k) ? [k] : [k + '.one', k + '.other'])).sort().map((k) => '// ' + k),
    ''
  ].join('\n');

  return { html: html.endsWith('\n') ? html : html + '\n', keys };
}

const out = build();
const cur = (p) => (fs.existsSync(p) ? read(p) : null);
if (CHECK) {
  const stale = [];
  if (cur(OUT) !== out.html) stale.push(path.relative(ROOT, OUT));
  if (cur(OUT_KEYS) !== out.keys) stale.push(path.relative(ROOT, OUT_KEYS));
  if (stale.length) {
    console.error('gen_panel --check: STALE -> ' + stale.join(', ') + '\n  run: node tools/gen_panel.cjs');
    process.exit(1);
  }
  console.log(`gen_panel --check: up to date (${out.html.length} bytes)`);
} else {
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, out.html);
  fs.writeFileSync(OUT_KEYS, out.keys);
  console.log(`gen_panel: wrote ${path.relative(ROOT, OUT)} (${out.html.length} bytes), panel_keys.sqf`);
}
