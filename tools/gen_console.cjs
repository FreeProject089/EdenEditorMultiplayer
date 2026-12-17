// Fold the server console (console/) into one page for the server: node tools/gen_console.cjs [--check]
// Output (committed): server-rs/src/console_assets.rs.
//
// The page is one document with one <style> and one <script>, both inline and allowed by hash, so
// it works where it is re-served from another origin (the EEM app proxies it at /admin-console/
// and fetches only the page). Sources are read with LF line ends: a CRLF checkout must not change
// the bytes the hashes cover.
// Run it after tools/gen_i18n.cjs or tools/gen_theme.cjs touch console/; tests/console_page.test.ts
// runs --check, so a stale page fails the test suite.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const DIR = path.join(ROOT, 'console');
const OUT_RS = path.join(ROOT, 'server-rs', 'src', 'console_assets.rs');
const LOGO = path.join(ROOT, 'assets', 'logo', 'eem-mark.svg');
const TOKENS = path.join(ROOT, 'theme', 'tokens.json');
// Latin subset only: the face sets the product name and nothing else.
// The font comment below is inside the hashed page: changing it changes the style hash too, which is fine,
// since both are regenerated together.
const STENCIL = path.join(ROOT, 'assets', 'font', 'saira-stencil-400-latin.woff2');

const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
const fail = (m) => { console.error('gen_console: ' + m); process.exit(1); };
const sha = (s) => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";

function build() {
  let html = read('index.html');
  const tokens = JSON.parse(fs.readFileSync(TOKENS, 'utf8'));
  const logo = fs.readFileSync(LOGO, 'utf8');
  const box = /viewBox="([^"]+)"/.exec(logo);
  const ds = Array.from(logo.matchAll(/<path\b[^>]*?\sd="([^"]+)"/g), (m) => m[1]);
  if (!box || !ds.length) fail('assets/logo/eem-mark.svg: no viewBox or no path');
  const logoPaths = ds.map((d) => '<path d="' + d + '"/>').join('');
  // The browser tab icon: the mark in the dark accent on the dark background, from the tokens.
  const tabIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="72" fill="' + tokens.app.dark.bg +
    '"/><svg x="56" y="56" width="400" height="400" viewBox="' + box[1] + '" fill="' + tokens.app.dark.accent + '">' + logoPaths + '</svg></svg>';
  const face = '/* Saira Stencil One, SIL Open Font License 1.1 (assets/font/OFL-sairastencilone.txt), latin subset. */\n' +
    "@font-face { font-family: 'Saira Stencil One'; font-style: normal; font-weight: 400; font-display: swap; src: url(data:font/woff2;base64," +
    fs.readFileSync(STENCIL).toString('base64') + ") format('woff2'); }\n";
  const css = face + read('theme.css') + '\n' + read('console.css');
  const js = read('i18n.js') + '\n' + read('console.js');

  if (/<\/style/i.test(css)) fail('a stylesheet contains </style');
  if (/<\/script|<!--|<script/i.test(js)) fail('the script contains </script, <script or <!--, which would end or confuse the inline block');
  if (/\sstyle\s*=/i.test(html)) fail('index.html has a style attribute: the CSP allows none');
  if (/\son[a-z]+\s*=/i.test(html)) fail('index.html has an inline event handler: the CSP allows none');
  if (/\s(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i.test(html)) fail('index.html requests something outside the page');

  const styleIn = '<style>\n' + css + '</style>';
  const scriptIn = '<script>\n' + js + '</script>';
  const swap = (re, what, by) => {
    const n = (html.match(re) || []).length;
    if (n !== 1) fail(`index.html must have exactly one ${what} (found ${n})`);
    html = html.replace(re, () => by);
  };
  swap(/<!--LOGO-->/g, 'LOGO marker', '<symbol id="i-logo" viewBox="' + box[1] + '">' + logoPaths + '</symbol>');
  swap(/<!--ICON-->/g, 'ICON marker', '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,' + encodeURIComponent(tabIcon) + '">');
  swap(/<link rel="stylesheet" href="theme\.css">\n<link rel="stylesheet" href="console\.css">/g, 'theme.css + console.css link pair', styleIn);
  swap(/<script src="i18n\.js"><\/script>\n<script src="console\.js"><\/script>/g, 'i18n.js + console.js script pair', scriptIn);
  if (/<link\b(?![^>]*href="data:)|<script\s+src/i.test(html)) fail('index.html still links a file the servers do not serve');

  const styleHash = sha('\n' + css);
  const scriptHash = sha('\n' + js);
  // frame-ancestors is ignored in a <meta> policy: the servers send it as a header (HEADERS below).
  const policy = `default-src 'none'; script-src ${scriptHash}; style-src ${styleHash}; img-src data:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'`;
  const csp = policy + "; frame-ancestors 'none'";
  swap(/<!--CSP-->/g, 'CSP marker', `<meta http-equiv="Content-Security-Policy" content="${policy}">`);
  if ((html.match(/<style>/g) || []).length !== 1) fail('more than one <style>');
  if ((html.match(/<script>/g) || []).length !== 1) fail('more than one <script>');

  const headers = [
    ['Content-Type', 'text/html; charset=utf-8'],
    ['Cache-Control', 'no-store'],
    ['X-Content-Type-Options', 'nosniff'],
    ['Content-Security-Policy', csp],
    ['X-Frame-Options', 'DENY'],
    ['Referrer-Policy', 'no-referrer'],
    ['Cross-Origin-Opener-Policy', 'same-origin'],
    ['Cross-Origin-Resource-Policy', 'same-origin']
  ];

  // JSON escapes, rewritten one at a time into Rust's: \uXXXX -> \u{XXXX}, \b and \f have no Rust form.
  const rsStr = (s) => JSON.stringify(s).replace(/\\(u[0-9a-fA-F]{4}|.)/g, (m, e) =>
    e[0] === 'u' && e.length === 5 ? '\\u{' + e.slice(1) + '}' : e === 'b' ? '\\u{8}' : e === 'f' ? '\\u{c}' : m);
  const rs = [
    '// GENERATED FILE - do not edit.',
    '// Source: console/ (index.html, theme.css, console.css, i18n.js, console.js), assets/logo/eem-mark.svg, theme/tokens.json, the stencil face   Regenerate: node tools/gen_console.cjs',
    '// The server console, served at GET /admin/ with HEADERS.',
    '',
    'pub const PAGE: &str = ' + rsStr(html) + ';',
    'pub const CSP: &str = ' + rsStr(csp) + ';',
    'pub const HEADERS: &[(&str, &str)] = &[',
    ...headers.map(([k, v]) => `    (${rsStr(k)}, ${rsStr(v)}),`),
    '];',
    ''
  ].join('\n');

  return { html, csp, headers: Object.fromEntries(headers), rs, bytes: Buffer.byteLength(html) };
}

module.exports = { build, OUT_RS };
if (require.main !== module) return;
const out = build();
const targets = [[OUT_RS, out.rs]];
if (process.argv.includes('--check')) {
  const stale = targets.filter(([p, c]) => !fs.existsSync(p) || fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n') !== c).map(([p]) => path.relative(ROOT, p));
  if (stale.length) fail('stale: ' + stale.join(', ') + ' (run node tools/gen_console.cjs)');
  console.log('gen_console: up to date');
} else {
  for (const [p, c] of targets) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c, 'utf8'); }
  console.log(`gen_console: one page, ${out.bytes} bytes`);
  for (const [p] of targets) console.log('  -> ' + path.relative(ROOT, p));
}
