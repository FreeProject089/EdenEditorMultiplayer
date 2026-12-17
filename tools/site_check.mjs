// Browser QA of the static site (zero dependencies, CDP through tests/e2e/cdp.mjs).
//   node tools/site_check.mjs [--quick]
// Fails (exit 1) on: console error/warning, uncaught exception, failed or 4xx/5xx request,
// broken internal link or #anchor, horizontal overflow at 390 and 1440, <img> without alt,
// duplicate ids. --quick checks only the main pages and two docs pages.
// Docs site (MkDocs, mkdocs.yml): every page in both languages, their hreflang links, every address the old docs
// site published (each must still land on a page), both search indexes, and the docs behaviour (phone drawer, search,
// EN / FR switch landing on the same page).
// Never touches the tracked files: site/ is copied to a temp folder, built there (python -m mkdocs build, then
// tools/build_site_docs.cjs with EEM_SITE_DIR), checked there, and the copy is removed at the end (also on Ctrl+C or a
// crash). Header and footer of every page must have balanced <div> tags, and the footer grid must show 4 columns at 1440 px.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { launchBrowser } from '../tests/e2e/cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE_SRC = path.join(ROOT, 'site');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-site-check-'));
const SITE = path.join(TMP, 'site');
const quick = process.argv.includes('--quick');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser = null, server = null;
const cleanup = () => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) { /* best effort: a temp folder */ } };
const abort = (why, code) => { console.error('site_check: ' + why); Promise.resolve(browser && browser.close()).catch(() => {}).finally(() => { try { server && server.close(); } catch (_) { /* closed */ } cleanup(); process.exit(code); }); return new Promise(() => {}); };
process.on('SIGINT', () => abort('interrupted', 130));
process.on('SIGTERM', () => abort('terminated', 143));
process.on('unhandledRejection', (e) => abort('crashed: ' + ((e && e.stack) || e), 1));
process.on('uncaughtException', (e) => abort('crashed: ' + ((e && e.stack) || e), 1));
// Last resort (a top-level throw): the temp copy and the headless browser never outlive the check.
process.on('exit', () => {
  if (browser && browser.child && browser.child.pid && process.platform === 'win32') { try { spawnSync('taskkill', ['/T', '/F', '/PID', String(browser.child.pid)], { stdio: 'ignore' }); } catch (_) { /* gone */ } }
  cleanup();
});
// site/docs/ is build output (whatever a local build left there): the copy gets a fresh one from MkDocs.
fs.cpSync(SITE_SRC, SITE, { recursive: true, filter: (src) => path.relative(SITE_SRC, src).split(path.sep)[0] !== 'docs' });
// Build into the copy: the check sees what the build (and the Pages workflow) would publish.
const runBuild = (extra) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'build_site_docs.cjs')], { cwd: ROOT, encoding: 'utf8', env: Object.assign({}, process.env, { EEM_SITE_DIR: SITE }, extra || {}) });
{
  const mk = spawnSync(process.env.PYTHON || 'python', ['-m', 'mkdocs', 'build', '--strict', '--quiet', '-d', path.join(SITE, 'docs')], { cwd: ROOT, encoding: 'utf8' });
  if (mk.status !== 0) await abort('mkdocs build failed (pip install -r requirements-docs.txt):\n' + (mk.stderr || mk.stdout || String(mk.error || '')).slice(0, 2000), 1);
  const b = runBuild();
  if (b.status !== 0) await abort('build_site_docs failed:\n' + (b.stderr || b.stdout || '').slice(0, 2000), 1);
}

/** Every <div> opened in the page header and footer is closed there (a lost </div> once stacked all footer columns into one). */
function divBalance(html) {
  const out = [];
  const part = (re, name) => {
    const m = re.exec(html);
    if (!m) return;
    const open = (m[0].match(/<div[\s>]/g) || []).length, close = (m[0].match(/<\/div>/g) || []).length;
    if (open !== close) out.push(name + ': ' + open + ' <div> for ' + close + ' </div>');
  };
  part(/<header\b[^>]*>[\s\S]*?<\/header>/, 'header');
  const f = html.lastIndexOf('<footer');
  if (f >= 0) part(/<footer\b[^>]*>[\s\S]*<\/footer>/, 'footer');
  return out;
}
// The checker checks itself (AGENTS.md 4.14): it fires on a missing </div> and stays quiet on the fixed form.
if (divBalance('<footer><div class="fgrid"><div>a</div><div>b</footer>').length !== 1 || divBalance('<header><div>x</div></header><footer><div><div>a</div></div></footer>').length !== 0) await abort('divBalance self-test failed', 1);

/** A main page in English (X.html) and French (X.fr.html): each names the other, carries hreflang en / fr / x-default,
    and keeps only its own language (no .l-en / .l-fr element, no <!--l:xx--> run left by the split). */
function langPair(enName, enHtml, frName, frHtml) {
  const out = [];
  const twin = (h) => (/<html [^>]*data-twin="([^"]+)"/.exec(h) || [])[1];
  const lang = (h) => (/<html lang="([a-z]+)"/.exec(h) || [])[1];
  if (lang(enHtml) !== 'en' || lang(frHtml) !== 'fr') out.push(enName + ' / ' + frName + ': languages ' + lang(enHtml) + ' / ' + lang(frHtml) + ', expected en / fr');
  if (twin(enHtml) !== path.basename(frName) || twin(frHtml) !== path.basename(enName)) out.push(enName + ' / ' + frName + ': data-twin does not pair them');
  for (const [n, h] of [[enName, enHtml], [frName, frHtml]]) {
    for (const l of ['en', 'fr', 'x-default']) if (!new RegExp('<link rel="alternate" hreflang="' + l + '"').test(h)) out.push(n + ': missing hreflang ' + l);
    if (/\bclass="[^"]*\bl-(en|fr)\b/.test(h) || /<!--l:(en|fr)-->/.test(h)) out.push(n + ': text of both languages left in the page');
  }
  return out;
}
/** The home page's structured data: one SoftwareApplication that parses, with no rating or review. */
function jsonLd(h) {
  const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(h);
  if (!m) return ['no JSON-LD'];
  let j; try { j = JSON.parse(m[1]); } catch (e) { return ['JSON-LD does not parse: ' + e.message]; }
  const out = [];
  if (j['@type'] !== 'SoftwareApplication') out.push('JSON-LD is ' + j['@type'] + ', expected SoftwareApplication');
  if (/"(aggregateRating|review)"/.test(m[1])) out.push('JSON-LD carries a rating or a review');
  return out;
}
/** Mod compatibility: the home section (#mods), its link and compat.html exist together, or none of them. */
function compatState(home, pageExists, expected) {
  const out = [], sec = /\sid="mods"/.test(home), link = /href="compat(\.fr)?\.html"/.test(home);
  if (sec !== expected) out.push('mod compatibility section ' + (expected ? 'missing' : 'shown without a usable site/data/addons.json'));
  if (link !== expected) out.push('link to compat.html ' + (expected ? 'missing' : 'present without a list'));
  if (pageExists !== expected) out.push('compat.html ' + (expected ? 'not built' : 'built without a list'));
  return out;
}
{
  const en = '<html lang="en" data-twin="a.fr.html"><link rel="alternate" hreflang="en" href="x"><link rel="alternate" hreflang="fr" href="x"><link rel="alternate" hreflang="x-default" href="x">';
  const fr = en.replace('lang="en" data-twin="a.fr.html"', 'lang="fr" data-twin="a.html"');
  const ok = langPair('a.html', en, 'a.fr.html', fr).length === 0 && langPair('a.html', en + '<span class="l-fr">x</span>', 'a.fr.html', fr).length === 1 && langPair('a.html', en, 'a.fr.html', fr.replace('a.html', 'b.html')).length === 1 &&
    jsonLd('<script type="application/ld+json">{"@type":"SoftwareApplication"}</script>').length === 0 && jsonLd('<script type="application/ld+json">{"@type":"SoftwareApplication","aggregateRating":{}}</script>').length === 1 && jsonLd('<script type="application/ld+json">{</script>').length === 1 &&
    compatState('<p>', false, false).length === 0 && compatState('<section id="mods"><a href="compat.html">', true, true).length === 0 && compatState('<section id="mods">', false, false).length === 1 && compatState('<p>', false, true).length === 3;
  if (!ok) await abort('langPair / jsonLd / compatState self-test failed', 1);
}
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.txt': 'text/plain', '.xml': 'application/xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

// Serve with the CSP netlify.toml sets in production, so a blocked inline script or foreign origin shows up as a console error.
let CSP = '';
// Read from the repository: the temp copy holds site/ only (reading next to it once found nothing, so no CSP was applied).
try { CSP = (/Content-Security-Policy = "([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8')) || [])[1] || ''; } catch (e) { CSP = ''; }
if (!CSP) await abort('no Content-Security-Policy found in netlify.toml', 1);
server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(SITE, p);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  const hd = { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }; if (CSP) hd['content-security-policy'] = CSP;
  res.writeHead(200, hd);
  fs.createReadStream(f).pipe(res);
});
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
const base = 'http://127.0.0.1:' + server.address().port;
// Ready means it serves the home page, not just that listen() returned.
for (let i = 0; ; i++) {
  const st = await new Promise((r) => { const q = http.get(base + '/index.html', (res) => { res.resume(); r(res.statusCode); }); q.on('error', () => r(0)); q.setTimeout(3000, () => { q.destroy(); r(0); }); });
  if (st === 200) break;
  if (i >= 20) await abort('preview server did not serve /index.html (status ' + st + ')', 1);
  await sleep(250);
}

const problems0 = [];
const pages = ['index.html', 'releases.html', 'tech.html', 'credits.html', '404.html'];
// Every main page in both languages, and the French copies are checked like the English ones (links, ids, overflow).
for (const p of fs.readdirSync(SITE).filter((f) => f.endsWith('.html') && !/\.fr\.html$/.test(f) && f !== '404.html')) {
  if (!pages.includes(p)) pages.splice(pages.indexOf('404.html'), 0, p);
}
for (const p of pages.filter((x) => x !== '404.html' && !/\.fr\.html$/.test(x))) {
  const fr = p.replace(/\.html$/, '.fr.html');
  if (!fs.existsSync(path.join(SITE, fr))) { problems0.push(p + ': no French page ' + fr); continue; }
  for (const x of langPair(p, fs.readFileSync(path.join(SITE, p), 'utf8'), fr, fs.readFileSync(path.join(SITE, fr), 'utf8'))) problems0.push(x);
  pages.splice(pages.indexOf(p) + 1, 0, fr);
}
for (const p of ['index.html', 'index.fr.html']) for (const x of jsonLd(fs.readFileSync(path.join(SITE, p), 'utf8'))) problems0.push(p + ': ' + x);
// Ko-fi stays a first-class, secondary action: the support block on home and credits, never styled as the primary button.
for (const p of ['index.html', 'index.fr.html', 'credits.html', 'credits.fr.html']) {
  const h = fs.existsSync(path.join(SITE, p)) ? fs.readFileSync(path.join(SITE, p), 'utf8') : '';
  const blk = /<div class="support" id="support">[\s\S]*?<\/a><\/div>/.exec(h);
  if (!blk || !blk[0].includes('href="https://ko-fi.com/freeproject"')) problems0.push(p + ': Ko-fi support block missing');
  else if (/class="btn[^"]*primary/.test(blk[0])) problems0.push(p + ': the Ko-fi button must stay secondary');
}
for (const p of ['docs/index.html', 'docs/fr/index.html']) if (!fs.existsSync(path.join(SITE, p)) || !fs.readFileSync(path.join(SITE, p), 'utf8').includes('href="https://ko-fi.com/freeproject"')) problems0.push(p + ': no Ko-fi link');
for (const p of ['index.html', 'index.fr.html']) if (!/class="nav-ws" href="https:\/\/steamcommunity\.com\//.test(fs.readFileSync(path.join(SITE, p), 'utf8'))) problems0.push(p + ': no Workshop link in the phone menu');
const docsDir = path.join(SITE, 'docs');
const problems = problems0;
const bad = (page, msg) => problems.push(page + ': ' + msg);
const idsOf = (file) => new Set([...fs.readFileSync(file, 'utf8').matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
// Every address the old docs site published (its sitemap at 0.6.0, plus the pages it had already retired). Frozen on
// purpose: links to these live in forum posts, Workshop text and the 0.6 app, so each must keep landing on a page.
const OLD_DOCS = ['', 'index.html', 'index.fr.html', 'PRIVACY.html', 'PRIVACY_FR.html', 'TERMS.html', 'TERMS_FR.html']
  .concat(['app', 'architecture', 'build', 'contributing', 'diagnostics', 'extension', 'mod-compat', 'protocol', 'release', 'security', 'server', 'sync', 'testing', 'translating'].flatMap((n) => ['dev-' + n + '.html', 'dev-' + n + '.fr.html']))
  .concat(['app', 'branches', 'faq', 'first-session', 'hosting', 'install', 'mission-files', 'mods', 'panel', 'troubleshooting', 'versions'].flatMap((n) => ['user-' + n + '.html', 'user-' + n + '.fr.html']))
  .concat(['GETTING_STARTED', 'GETTING_STARTED.fr', 'GUIDE', 'GUIDE.fr', 'HOSTING', 'HOSTING.fr', 'TROUBLESHOOTING', 'TROUBLESHOOTING.fr', 'FAQ', 'FAQ.fr', 'LAUNCHER', 'ARCHITECTURE', 'PROTOCOL', 'SYNC', 'CONFLICTS', 'BRANCHES', 'BUILD', 'TESTING', 'SECURITY', 'WORKSHOP', 'CONTRIBUTING_GUIDE', 'TESTERS', 'INSTALLERS', 'DEDICATED', 'SERVER', 'COMMANDS', 'CAPACITY'].map((n) => n + '.html'));
/** Where a docs address ends up: [file, hash], following one redirect stub (meta refresh), or a reason it does not. */
function landing(rel) {
  const fileOf = (r) => path.join(docsDir, r === '' || r.endsWith('/') ? r + 'index.html' : r);
  const f = fileOf(rel);
  if (!fs.existsSync(f)) return { why: 'nothing at /docs/' + rel };
  const h = fs.readFileSync(f, 'utf8');
  const m = /<meta http-equiv="refresh" content="0; url=([^"]+)">/.exec(h);
  if (!m) return { file: f };
  if (/<script/i.test(h)) return { why: '/docs/' + rel + ': a redirect stub must not carry a script' };
  if (!/<meta name="robots" content="noindex">/.test(h)) return { why: '/docs/' + rel + ': redirect stub without noindex' };
  const [to, hash] = m[1].split('#');
  const t = fileOf(path.posix.join(path.posix.dirname(rel), to) + (to.endsWith('/') ? '/' : ''));
  if (!fs.existsSync(t) || /http-equiv="refresh"/.test(fs.readFileSync(t, 'utf8'))) return { why: '/docs/' + rel + ' redirects to ' + m[1] + ', which is not a page' };
  if (hash && !idsOf(t).has(hash)) return { why: '/docs/' + rel + ' redirects to a missing section ' + m[1] };
  return { file: t };
}
const docPages = [], stubs = [];
if (!fs.existsSync(path.join(docsDir, 'index.html'))) bad('docs', 'no docs home (site/docs/index.html)');
else {
  // The MkDocs pages: one index.html per page folder (assets, search and copied files left out).
  const walkDocs = (dir, rel) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) { if (!/^(assets|search|brand|javascripts|stylesheets|images)$/.test(e.name)) walkDocs(path.join(dir, e.name), rel + e.name + '/'); }
      else if (e.name === 'index.html') docPages.push(rel);
      else if (rel === '' && e.name.endsWith('.html') && e.name !== '404.html') stubs.push(e.name);
    }
  };
  walkDocs(docsDir, '');
  docPages.sort();
  const sample = quick ? ['', 'user/first-session/'] : docPages;
  for (const d of sample) pages.push('docs/' + d);
  for (const rel of OLD_DOCS) { const l = landing(rel); if (l.why) bad('old docs address', l.why); }
  for (const s of stubs) { const l = landing(s); if (l.why) bad('docs/' + s, l.why); }
  // Language pairs: every page names its English and French address (hreflang), and both exist.
  for (const d of docPages) {
    const h = fs.readFileSync(path.join(docsDir, d, 'index.html'), 'utf8');
    for (const l of ['en', 'fr', 'x-default']) {
      const m = new RegExp('<link rel="alternate" hreflang="' + l + '" href="([^"]+)"').exec(h);
      if (!m) { bad('docs/' + d, 'missing hreflang ' + l); continue; }
      const u = new URL(m[1], 'https://x.invalid/docs/' + d);
      const rel = u.pathname.replace(/^.*?\/docs\//, '');
      if (!docPages.includes(rel)) bad('docs/' + d, 'hreflang ' + l + ' points to ' + m[1] + ', not a docs page');
    }
  }
  // Search: one index for both languages (the French entries under fr/), every entry pointing at a page (and a
  // section on it) that exists.
  {
    const rel = 'search/search_index.json';
    let idx = null;
    try { idx = JSON.parse(fs.readFileSync(path.join(docsDir, rel), 'utf8')); } catch (e) { bad('docs/' + rel, 'unreadable: ' + e.message); }
    const docs = (idx && idx.docs) || [];
    const fr = docs.filter((e) => String(e.location).startsWith('fr/')).length;
    if (docs.length - fr < 20 || fr < 20) bad('docs/' + rel, (docs.length - fr) + ' English and ' + fr + ' French entries, expected both languages indexed');
    const seenIds = new Map();
    for (const e of docs) {
      const [loc, hash] = String(e.location).split('#');
      const page = loc;
      if (!docPages.includes(page)) { bad('docs/' + rel, 'entry ' + e.location + ' is not a page'); continue; }
      if (!hash) continue;
      if (!seenIds.has(page)) seenIds.set(page, idsOf(path.join(docsDir, page, 'index.html')));
      if (!seenIds.get(page).has(decodeURIComponent(hash))) bad('docs/' + rel, 'entry ' + e.location + ': no such section');
    }
  }
}
// "In Eden" (site/data/eden.json + site/img/eden/<slot>.<ext>): present on the home page and in its nav exactly when
// at least one slot has an image; each published copy exists, carries its pixel size
// and is referenced; no stale hashed copy is left.
let edenCount = 0;
function edenStatic() {
  const edenDir = path.join(SITE, 'img', 'eden');
  let slots = [];
  try { slots = JSON.parse(fs.readFileSync(path.join(SITE, 'data', 'eden.json'), 'utf8').replace(/^﻿/, '')); } catch (e) { bad('data/eden.json', 'unreadable: ' + e.message); }
  // Every image dropped in site/img/eden/ is shown; site/data/eden.json only gives captions to the files it names.
  const files = fs.existsSync(edenDir) ? fs.readdirSync(edenDir) : [];
  const sources = new Set(files.filter((f) => /^[a-z0-9-]+\.(webp|png|jpg)$/.test(f)).map((f) => f.replace(/\.\w+$/, '')));
  const filled = (Array.isArray(slots) ? slots : []).filter((s) => s && sources.has(s.file) && s.caption);
  edenCount = sources.size;
  const home = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const homeFr = fs.existsSync(path.join(SITE, 'index.fr.html')) ? fs.readFileSync(path.join(SITE, 'index.fr.html'), 'utf8') : '';
  const imgsOf = (h) => [...h.matchAll(/<ul class="eden">([\s\S]*?)<\/ul>/g)].flatMap((m) => [...m[1].matchAll(/<img src="([^"]+)"([^>]*)>/g)].map((x) => [x[1], x[2]]));
  const homeImgs = imgsOf(home);
  if (homeImgs.length !== edenCount) bad('index.html', 'In Eden shows ' + homeImgs.length + ' image(s), site/img/eden has ' + edenCount);
  if (homeFr && imgsOf(homeFr).length !== edenCount) bad('index.fr.html', 'In Eden shows ' + imgsOf(homeFr).length + ' image(s), site/img/eden has ' + edenCount);
  if (/id="eden"/.test(home) !== edenCount > 0) bad('index.html', 'In Eden section ' + (edenCount ? 'missing' : 'present without any image'));
  if (/href="#eden"/.test(home) !== edenCount > 0) bad('index.html', 'In Eden nav link ' + (edenCount ? 'missing' : 'present without any image'));
  const used = new Set();
  for (const [src, attrs] of homeImgs) {
    used.add(path.basename(src));
    if (!fs.existsSync(path.join(SITE, src))) bad('index.html', 'In Eden image missing: ' + src);
    if (!/ width="\d+" height="\d+"/.test(attrs) || !/ loading="lazy"/.test(attrs) || !/ alt="[^"]+"/.test(attrs)) bad('index.html', 'In Eden image without size, lazy loading or alt: ' + src);
  }
  const escH = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  for (const s of filled) if (!home.includes(escH(s.caption.en)) || (homeFr && !homeFr.includes(escH(s.caption.fr || s.caption.en)))) bad('index.html', 'In Eden caption missing in EN or FR for ' + s.file);
  for (const f of files) if (/^[a-z0-9-]+\.[0-9a-f]{8}\.(webp|png|jpg)$/.test(f) && !used.has(f)) bad('img/eden/' + f, 'stale published copy');
}
edenStatic();
const edenReal = edenCount;
// Mod compatibility follows site/data/addons.json (read with the build's own reader, so both agree on the schema).
const compatLib = createRequire(import.meta.url)('./site_pages/build.cjs');
function compatStatic(expected, tag) {
  const home = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  for (const x of compatState(home, fs.existsSync(path.join(SITE, 'compat.html')), expected)) bad('index.html' + (tag || ''), x);
  if (fs.existsSync(path.join(SITE, 'compat.fr.html')) !== expected) bad('compat.fr.html' + (tag || ''), expected ? 'not built' : 'built without a list');
}
compatStatic(!!compatLib.readCompat());
// Immutable cache (/css, /js, /img): a file that already shipped under a name must never change content under it.
{
  // Read from the working tree (site/), never the temp copy: this is about what git already shipped.
  const root = ROOT;
  const ls = spawnSync('git', ['ls-tree', '-r', '--name-only', 'HEAD', 'site/css', 'site/js', 'site/img'], { cwd: root, encoding: 'utf8' });
  if (ls.status === 0) {
    for (const rel of ls.stdout.split(/\r?\n/).filter(Boolean)) {
      const file = path.join(root, rel);
      if (!fs.existsSync(file) || /\.(md|json|txt)$/.test(rel)) continue;
      // Screenshot sources are replaced in place by design; pages only ever link their hashed copies.
      if (/^site\/img\/(shots|eden)\/[^/]+$/.test(rel) && !/\.[0-9a-f]{8}\.\w+$/.test(rel)) continue;
      const old = spawnSync('git', ['show', 'HEAD:' + rel], { cwd: root, maxBuffer: 64 << 20 });
      // git may check text out with CRLF: compare text assets with LF line ends, binaries byte for byte.
      const lf = (b) => (/\.(css|js|svg|html)$/.test(rel) ? Buffer.from(b.toString('utf8').replace(/\r\n/g, '\n')) : b);
      if (old.status === 0 && !lf(old.stdout).equals(lf(fs.readFileSync(file)))) bad(rel.replace(/^site\//, ''), 'changed under the same name, but /css, /js and /img are cached as immutable: give it a new name');
    }
  }
  // No placeholder invite or link left in the site or its tools.
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === 'node_modules' || e.name === '__pycache__' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
  for (const file of [...walk(SITE_SRC), ...walk(path.join(root, 'tools'))].filter((x) => /\.(html|js|mjs|cjs|json|md|css|py)$/.test(x))) {
    if (/discord\.gg\/x{3,}/i.test(fs.readFileSync(file, 'utf8'))) bad(path.relative(root, file), 'placeholder Discord invite');
  }
  // The home page, releases.html and the version chips agree with each other. The version is read, never typed:
  // site/version.json (what the build published) and site/data/new.json (the "New in" cards, shown only for that version).
  const home = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const rd = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch (_) { return null; } };
  const sv = rd(path.join(SITE, 'version.json')), nw = rd(path.join(SITE, 'data', 'new.json'));
  const v = sv && typeof sv.addon === 'string' ? sv.addon : '';
  if (!v) bad('version.json', 'no addon version');
  else {
    if (!home.includes('<span class="relver">v' + v + '</span>')) bad('index.html', 'latest release card is not v' + v + ' (site/version.json)');
    const wantNew = !!(nw && nw.version === v && Array.isArray(nw.cards) && nw.cards.length);
    if (home.includes('New in ' + v + '<') !== wantNew) bad('index.html', '"New in ' + v + '" block ' + (wantNew ? 'missing' : 'shown, but site/data/new.json is for v' + (nw && nw.version)));
    if (/New in \d+\.\d+\.\d+</.test(home) && !home.includes('New in ' + v + '<')) bad('index.html', '"New in" block names another version than v' + v);
    if (!fs.readFileSync(path.join(SITE, 'releases.html'), 'utf8').includes('id="v' + v + '"')) bad('releases.html', 'v' + v + ' missing');
    if (nw && nw.version !== v) console.warn('site_check: note: site/data/new.json is for v' + nw.version + ', the site publishes v' + v + ' (block hidden)');
  }
  // Header and footer markup (static): balanced <div>, on every page.
  for (const f of [...walk(SITE)].filter((x) => x.endsWith('.html'))) {
    const h = fs.readFileSync(f, 'utf8');
    if (/<meta http-equiv="refresh"/.test(h)) continue;
    for (const x of divBalance(h)) bad(path.relative(SITE, f).replace(/\\/g, '/'), x);
  }
  if (!/href="https:\/\/steamcommunity\.com\/sharedfiles\/filedetails\/\?id=3848662766"[^>]*>Subscribe on Steam/.test(home)) bad('index.html', 'no "Subscribe on Steam" link to the Workshop item');
}
browser = await launchBrowser();
const linkSeen = new Map();

try {
  for (const width of [1440, 390]) {
    const pg = await browser.newPage(width, 900);
    await pg.send('Log.enable');
    let cur = '';
    const urlToPath = (u) => u.replace(base, '');
    pg.on('Runtime.exceptionThrown', (e) => { const d = e.exceptionDetails; bad(cur + '@' + width, 'uncaught: ' + ((d.exception && d.exception.description) || d.text).split('\n')[0]); });
    pg.on('Runtime.consoleAPICalled', (e) => { if (e.type === 'error' || e.type === 'warning' || e.type === 'assert') bad(cur + '@' + width, 'console.' + e.type + ': ' + e.args.map((a) => a.value || a.description || '').join(' ').slice(0, 200)); });
    pg.on('Log.entryAdded', (e) => { const x = e.entry; if (x.level === 'error' || x.level === 'warning') { if (/favicon/.test(x.url || '')) return; bad(cur + '@' + width, 'log.' + x.level + ': ' + x.text + ' ' + (x.url ? urlToPath(x.url) : '')); } });
    pg.on('Network.responseReceived', (e) => { if (e.response.status >= 400 && e.response.url.startsWith(base)) bad(cur + '@' + width, 'HTTP ' + e.response.status + ' ' + urlToPath(e.response.url)); });
    pg.on('Network.loadingFailed', (e) => { if (!e.canceled) bad(cur + '@' + width, 'request failed: ' + (e.errorText || '') + ' ' + (e.requestId)); });
    const main = pages.filter((p) => !p.startsWith('docs/'));
    for (const [p, lang] of pages.map((x) => [x, 'en']).concat(main.map((x) => [x, 'fr']))) {
      cur = p + (lang === 'fr' ? ' (fr)' : '');
      await pg.goto(base + '/' + p);
      if (lang === 'fr' || p === pages[0]) { await pg.eval(`localStorage.${lang === 'fr' ? "setItem('eem-site-lang2', 'fr')" : "removeItem('eem-site-lang2')"}`); await pg.goto(base + '/' + p); }
      if (lang === 'fr' && (await pg.eval('document.documentElement.lang')) !== 'fr') bad(cur + '@' + width, 'stored FR choice not applied');
      await sleep(width === 1440 ? 1400 : 900);
      // Scroll through the page so lazy content loads and scroll handlers run.
      await pg.eval(`(async () => { const h = document.documentElement.scrollHeight; for (let y = 0; y < h; y += 700) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 40)); } window.scrollTo(0, 0); })()`);
      await sleep(300);
      const r = await pg.eval(`(() => {
        const out = { overflow: null, noAlt: [], dupIds: [], links: [], h1: document.querySelectorAll('h1').length, title: document.title, desc: !!document.querySelector('meta[name=description]') };
        const de = document.documentElement;
        if (de.scrollWidth > innerWidth + 1) {
          const w = [];
          document.querySelectorAll('body *').forEach((el) => { const b = el.getBoundingClientRect(); if (b.right > innerWidth + 1 && b.width > 0 && w.length < 4 && getComputedStyle(el).position !== 'fixed') w.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + '.' + String(el.className).split(' ')[0])); });
          out.overflow = de.scrollWidth + ' > ' + innerWidth + ' (' + w.join(', ') + ')';
        }
        document.querySelectorAll('img').forEach((i) => { if (!i.hasAttribute('alt')) out.noAlt.push(i.getAttribute('src')); });
        const ids = {}; document.querySelectorAll('[id]').forEach((e) => { ids[e.id] = (ids[e.id] || 0) + 1; });
        for (const k in ids) if (ids[k] > 1) out.dupIds.push(k);
        document.querySelectorAll('a[href]').forEach((a) => out.links.push(a.getAttribute('href')));
        document.querySelectorAll('a[data-fr]').forEach((a) => { out.links.push(a.getAttribute('data-fr')); out.links.push(a.getAttribute('data-en')); });
        out.ids = Object.keys(ids);
        // The footer grid: its columns side by side (a lost </div> once put them all in the first column).
        const fg = document.querySelector('footer .fgrid');
        if (fg) { const lefts = new Set([...fg.children].map((c) => Math.round(c.getBoundingClientRect().left))); out.fcols = { tracks: getComputedStyle(fg).gridTemplateColumns.split(' ').filter(Boolean).length, lefts: lefts.size, kids: fg.children.length }; }
        return out;
      })()`);
      if (lang === 'fr' && p === main[main.length - 1]) await pg.eval(`localStorage.removeItem('eem-site-lang2')`);
      if (r.overflow) bad(cur + '@' + width, 'horizontal overflow ' + r.overflow);
      if (r.noAlt.length) bad(p + '@' + width, 'img without alt: ' + r.noAlt.join(', '));
      if (r.dupIds.length) bad(p + '@' + width, 'duplicate ids: ' + r.dupIds.join(', '));
      if (width === 1440 && !p.startsWith('docs/')) {
        if (!r.fcols) bad(cur + '@1440', 'no footer .fgrid');
        else if (r.fcols.tracks !== 4 || r.fcols.lefts !== 4) bad(cur + '@1440', 'footer grid shows ' + r.fcols.lefts + ' column(s) for ' + r.fcols.kids + ' blocks (' + r.fcols.tracks + ' tracks), expected 4');
      }
      if (width === 1440 && lang === 'en') {
        if (r.h1 !== 1) bad(p, 'expected exactly one h1, found ' + r.h1);
        if (!r.desc) bad(p, 'missing meta description');
        for (const href of r.links) {
          if (/^(https?:|mailto:|tel:|javascript:|data:)/i.test(href)) continue;
          const u = new URL(href, base + '/' + p);
          const key = u.pathname;
          const file = path.join(SITE, decodeURIComponent(key.endsWith('/') ? key + 'index.html' : key));
          if (!file.startsWith(SITE) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { bad(p, 'broken link ' + href); continue; }
          if (u.hash.length > 1 && file.endsWith('.html')) {
            if (!linkSeen.has(file)) linkSeen.set(file, new Set([...fs.readFileSync(file, 'utf8').matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1])));
            const id = decodeURIComponent(u.hash.slice(1));
            if (!linkSeen.get(file).has(id) && !(file === path.join(SITE, p) && r.ids.includes(id))) bad(p, 'broken anchor ' + href);
          }
        }
      }
    }
    pg.close();
  }

// Docs behaviour (Material for MkDocs): the phone drawer opens inside the screen and closes, search finds a word of
// the page and highlights it, and the language menu lands on the same page in French.
if (!quick && docPages.length) {
  const sample = docPages.includes('user/install/') ? 'user/install/' : docPages.find((d) => d && !d.startsWith('fr/'));
  const pg = await browser.newPage(390, 844);
  await pg.goto(base + '/docs/' + sample); await sleep(900);
  const m = await pg.eval(`(async () => {
    const out = [];
    const b = document.querySelector('label.md-header__button[for="__drawer"]'); if (!b || !b.offsetParent) return ['no visible menu button at 390 px'];
    const r0 = b.getBoundingClientRect(); if (r0.height < 40) out.push('menu button under 40 px (' + r0.height + ')');
    b.click(); await new Promise(r => setTimeout(r, 500));
    const n = document.querySelector('.md-sidebar--primary').getBoundingClientRect();
    if (!document.getElementById('__drawer').checked || n.left < -1 || n.right > innerWidth + 1) out.push('drawer did not open inside the viewport');
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push('horizontal overflow with the drawer open');
    if (!document.querySelector('.md-sidebar--primary a[href*="first-session"]')) out.push('the drawer does not list the pages');
    document.querySelector('label.md-overlay').click(); await new Promise(r => setTimeout(r, 400));
    if (document.getElementById('__drawer').checked) out.push('tapping outside did not close the drawer');
    return out;
  })()`);
  for (const x of m) bad('docs/' + sample + '@390', x);
  pg.close();
  const pd = await browser.newPage(1440, 900);
  await pd.goto(base + '/docs/' + sample); await sleep(900);
  const s1 = await pd.eval(`(async () => {
    const out = [];
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    const q = document.querySelector('.md-search__input');
    if (document.activeElement !== q) out.push('"/" did not focus the search');
    const word = (document.querySelector('.md-content h1').textContent.match(/[A-Za-z]{5,}/) || ['session'])[0];
    q.focus(); q.value = word; q.dispatchEvent(new Event('input', { bubbles: true })); q.dispatchEvent(new KeyboardEvent('keyup', { key: 'e', bubbles: true }));
    for (let i = 0; i < 30 && !document.querySelector('.md-search-result__item'); i++) await new Promise(r => setTimeout(r, 200));
    if (!document.querySelector('.md-search-result__item a[href]')) out.push('search for "' + word + '" gave no result');
    else if (!document.querySelector('.md-search-result mark')) out.push('search results do not highlight the match');
    return out;
  })()`);
  for (const x of s1) bad('docs/' + sample + '@1440', x);
  await pd.goto(base + '/docs/' + sample); await sleep(700);
  await pd.eval(`document.querySelector('.md-select__link[hreflang="fr"]').click()`).catch(() => {});
  await sleep(1200);
  const at = await pd.eval('location.pathname + "|" + document.documentElement.lang');
  if (at !== '/docs/fr/' + sample + '|fr') bad('docs/' + sample, 'FR switch landed on ' + at + ', expected /docs/fr/' + sample);
  pd.close();
}

// The hero must never clip or cover its content (the bottom fade once cut the facts line).
{
  const pg = await browser.newPage(1280, 800);
  for (const [w, h] of [[1280, 600], [1280, 700], [1366, 768], [1600, 800], [1920, 900], [1920, 1080], [1665, 1217]]) {
    await pg.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await pg.goto(base + '/index.html');
    await sleep(700);
    const msg = await pg.eval(`(() => {
      const hero = document.querySelector('.hero'); if (!hero) return 'no .hero';
      const hb = hero.getBoundingClientRect(); const out = [];
      const els = hero.querySelectorAll('.kicker,h1,.lead,.cta,.cta a,.fine,.hero-shot img');
      if (els.length < 6) out.push('only ' + els.length + ' hero element(s) found: the selectors no longer match the page');
      els.forEach((el) => {
        const r = el.getBoundingClientRect(); if (!r.width) return;
        if (r.bottom > hb.bottom + 0.5 || r.top < hb.top - 0.5) out.push('clipped: ' + el.className + el.tagName);
        const top = document.elementFromPoint(Math.min(innerWidth - 2, r.left + r.width / 2), Math.min(innerHeight - 2, Math.max(1, r.top + r.height / 2)));
        if (r.top + r.height / 2 < innerHeight && top && !el.contains(top) && !top.contains(el)) out.push('covered: ' + el.className + el.tagName + ' by ' + top.className);
      });
      const f = hero.querySelector('.facts'), c = hero.querySelector('.scue');
      if (f && c && f.getBoundingClientRect().bottom > c.getBoundingClientRect().top - 4) out.push('facts touch the scroll cue');
      return out.join('; ');
    })()`);
    if (msg) bad('index.html hero@' + w + 'x' + h, msg);
  }
  pg.close();
}
// "In Eden" with one image: publish a sample into one slot, rebuild, check the home page (EN and FR,
// 390 and 1440, opening full size). All of it happens in the temp copy: nothing to put back. The zero-image case is the normal run above.
if (!quick && edenReal === 0) {
  const sample = path.join(SITE, 'img', 'eden', 'panel-session.png');
  // Windows can hold a just-served file for a moment (indexer, antivirus): retry a failed build a few times.
  const rebuild = async () => {
    let r = null;
    for (let i = 0; i < 6; i++) { r = runBuild(); if (r.status === 0) return; await sleep(1000); }
    bad('build_site_docs', 'failed: ' + (r.stderr || '').slice(0, 300));
  };
  fs.mkdirSync(path.dirname(sample), { recursive: true });
  fs.copyFileSync(path.join(SITE, 'img', 'og-eem.png'), sample);
  try {
    await rebuild();
    const before = problems.length;
    edenStatic();
    if (edenCount !== 1) bad('In Eden sample', 'expected 1 filled slot, found ' + edenCount);
    for (const width of [1440, 390]) {
      const pg = await browser.newPage(width, 900);
      pg.on('Runtime.exceptionThrown', (e) => bad('In Eden sample@' + width, 'uncaught: ' + (e.exceptionDetails.text || '')));
      for (const [p, lang] of [['index.html', 'en'], ['index.html', 'fr']]) {
        await pg.goto(base + '/' + p);
        await pg.eval(lang === 'fr' ? "localStorage.setItem('eem-site-lang2', 'fr')" : "localStorage.removeItem('eem-site-lang2')");
        await pg.goto(base + '/' + p); await sleep(700);
        const r = await pg.eval(`(async () => {
          const out = [];
          const im = document.querySelector('.eden img'); if (!im) return ['no In Eden image'];
          im.scrollIntoView();
          // Lazy image: wait for its load (or error) event, up to 8 s, instead of a fixed delay.
          if (!(im.complete && im.naturalWidth)) await new Promise((r) => { im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true }); setTimeout(r, 8000); });
          if (!im.complete || !im.naturalWidth) out.push('image did not load: ' + im.getAttribute('src'));
          if (document.documentElement.scrollWidth > innerWidth + 1) out.push('horizontal overflow');
          if (document.documentElement.lang !== '${lang}') out.push('page language is ' + document.documentElement.lang);
          const z = document.querySelector('.eden .zoom');
          if (z) {
            z.click(); await new Promise(r => setTimeout(r, 400));
            const lb = document.getElementById('lb'), li = document.getElementById('lbi');
            if (!lb || lb.hidden || !li || (li.getAttribute('src') || '').indexOf('img/eden/') < 0) out.push('click did not open the picture full size');
          } else if (!document.querySelector('.eden a[href*="img/eden/"]')) out.push('the picture cannot be opened full size');
          return out;
        })()`);
        for (const x of r) bad(p + ' (' + lang + ', In Eden sample)@' + width, x);
      }
      await pg.eval("localStorage.removeItem('eem-site-lang2')");
      pg.close();
    }
    if (problems.length === before) console.log('site_check: In Eden with one sample image OK');
  } finally {
    fs.rmSync(sample, { force: true });
  }
}
// Mod compatibility with a list: a fixture in the temp folder (never build/), rebuilt into the copy, checked in both
// languages. A mod marked untested is left out; the others are listed with their Workshop link.
if (!quick) {
  const fixture = path.join(TMP, 'compat-fixture.json');
  fs.writeFileSync(fixture, JSON.stringify({ updated: '2026-01-01', mods: [
    { name: 'Fixture Mod Alpha', version: '1.2.3', role: 'editor', source: 'https://github.com/FreeProject089/EdenEditorMultiplayer/tree/main/addons/alpha', modSource: 'https://github.com/example/alpha-mod', workshopId: '123456789', status: 'supported', notes: { en: 'Works as is.', fr: 'Fonctionne tel quel.' } },
    { name: 'Fixture Mod Beta', status: 'partial', notes: 'Attributes only.', modSource: 'https://example.com/beta-mod' },
    { name: 'Fixture Mod Gamma', status: 'untested' },
    { name: 'Fixture Mod Delta', status: 'supported', minEem: '99.0.0' }] }));
  const r = runBuild({ EEM_COMPAT_INDEX: fixture });
  if (r.status !== 0) bad('compat fixture', 'build failed: ' + (r.stderr || '').slice(0, 300));
  else {
    compatStatic(true, ' (compat fixture)');
    const en = fs.readFileSync(path.join(SITE, 'compat.html'), 'utf8'), fr = fs.existsSync(path.join(SITE, 'compat.fr.html')) ? fs.readFileSync(path.join(SITE, 'compat.fr.html'), 'utf8') : '';
    for (const x of langPair('compat.html', en, 'compat.fr.html', fr)) bad('compat fixture', x);
    if (!/Fixture Mod Alpha/.test(en) || !/Fixture Mod Beta/.test(en) || /Fixture Mod (Gamma|Delta)/.test(en)) bad('compat.html', 'the list does not match the fixture (Alpha and Beta shown; Gamma, untested, and Delta, for a later EEM, left out)');
    if (!en.includes('filedetails/?id=123456789')) bad('compat.html', 'no Workshop link for a mod with an id');
    if (!en.includes('<code>1.2.3</code>') || !en.includes('addons/alpha" rel="noopener"')) bad('compat.html', 'addon version or source link missing');
    if (!en.includes('href="https://github.com/example/alpha-mod"') || !en.includes('Mod source') || !fr.includes('Source du mod')) bad('compat.html', 'mod source link missing');
    if (en.includes('example.com/beta-mod')) bad('compat.html', 'a mod source outside github.com is shown');
    if (!en.includes('Only the editors need the mod') || !fr.includes('Seuls les éditeurs')) bad('compat.html', 'who needs the mod (role) missing');
    if (!fr.includes('Fonctionne tel quel.')) bad('compat.fr.html', 'French notes missing');
    for (const width of [1440, 390]) {
      const pg = await browser.newPage(width, 900);
      pg.on('Runtime.exceptionThrown', (e) => bad('compat fixture@' + width, 'uncaught: ' + (e.exceptionDetails.text || '')));
      for (const p of ['compat.html', 'compat.fr.html', 'index.html']) {
        await pg.goto(base + '/' + p); await sleep(500);
        const o = await pg.eval('document.documentElement.scrollWidth > innerWidth + 1');
        if (o) bad(p + ' (compat fixture)@' + width, 'horizontal overflow');
      }
      pg.close();
    }
  }
}
} finally { await browser.close(); browser = null; server.close(); cleanup(); }

const uniq = [...new Set(problems)];
if (uniq.length) { console.error('site_check: ' + uniq.length + ' problem(s)\n' + uniq.map((x) => '  - ' + x).join('\n')); process.exit(1); }
console.log('site_check: OK (' + pages.length + ' pages x 2 widths, no console error, no 404, no overflow, all img have alt, links resolve; docs: ' + docPages.length + ' pages, ' + OLD_DOCS.length + ' old addresses, search indexes, drawer and language switch checked; header/footer div balance and 4-column footer checked; In Eden: ' + edenReal + ' image(s), sample with one image checked; main pages also in French)'
);
