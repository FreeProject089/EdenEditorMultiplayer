// Browser QA of the static site (zero dependencies, CDP through tests/e2e/cdp.mjs).
//   node tools/site_check.mjs [--quick]
// Fails (exit 1) on: console error/warning, uncaught exception, failed or 4xx/5xx request,
// broken internal link or #anchor, horizontal overflow at 390 and 1440, <img> without alt,
// duplicate ids. --quick checks only the main pages (no docs/).
// Docs site: every page in both languages, the hreflang pairs, the redirect stubs of retired pages, search.json
// (every entry and section anchor resolves), and the docs behaviour (phone drawer, Ctrl+K search, EN / FR switch).
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../tests/e2e/cdp.mjs';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const quick = process.argv.includes('--quick');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.txt': 'text/plain', '.xml': 'application/xml', '.ico': 'image/x-icon' };

// Serve with the CSP netlify.toml sets in production, so a blocked inline script or foreign origin shows up as a console error.
let CSP = '';
try { CSP = (/Content-Security-Policy = "([^"]+)"/.exec(fs.readFileSync(path.join(SITE, '..', 'netlify.toml'), 'utf8')) || [])[1] || ''; } catch (e) { CSP = ''; }
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(SITE, p);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  const hd = { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }; if (CSP) hd['content-security-policy'] = CSP;
  res.writeHead(200, hd);
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;

const pages = ['index.html', 'releases.html', 'tech.html', 'credits.html', '404.html'];
const docsDir = path.join(SITE, 'docs');
const problems = [];
const bad = (page, msg) => problems.push(page + ': ' + msg);
const idsOf = (file) => new Set([...fs.readFileSync(file, 'utf8').matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
const docPages = [], stubs = [];
if (fs.existsSync(docsDir)) {
  for (const d of fs.readdirSync(docsDir).filter((f) => f.endsWith('.html')).sort()) {
    const h = fs.readFileSync(path.join(docsDir, d), 'utf8');
    if (/<meta http-equiv="refresh"/.test(h)) stubs.push([d, h]); else docPages.push([d, h]);
  }
  for (const [d] of quick ? docPages.filter(([d]) => d === 'index.html' || d === 'GETTING_STARTED.html') : docPages) pages.push('docs/' + d);
  // Redirect stubs: a target that exists (with its anchor), noindex, no script.
  for (const [d, h] of stubs) {
    const to = (/<meta http-equiv="refresh" content="0; url=([^"]+)">/.exec(h) || [])[1];
    if (!to) { bad('docs/' + d, 'redirect stub without a target'); continue; }
    const [file, hash] = to.split('#');
    if (!fs.existsSync(path.join(docsDir, file))) bad('docs/' + d, 'redirects to a missing page ' + to);
    else if (hash && !idsOf(path.join(docsDir, file)).has(hash)) bad('docs/' + d, 'redirects to a missing anchor ' + to);
    if (/<script/i.test(h)) bad('docs/' + d, 'a redirect stub must not carry a script');
    if (!/<meta name="robots" content="noindex">/.test(h)) bad('docs/' + d, 'redirect stub without noindex');
  }
  // Language pairs: data-twin points to a page that points back, and both carry the hreflang links.
  const have = new Map(docPages);
  for (const [d, h] of docPages) {
    const twin = (/<html [^>]*data-twin="([^"]+)"/.exec(h) || [])[1];
    if (!twin) continue;
    const th = have.get(twin);
    if (!th) { bad('docs/' + d, 'data-twin ' + twin + ' does not exist'); continue; }
    if ((/<html [^>]*data-twin="([^"]+)"/.exec(th) || [])[1] !== d) bad('docs/' + d, 'twin ' + twin + ' does not point back');
    for (const l of ['en', 'fr', 'x-default']) if (!new RegExp('<link rel="alternate" hreflang="' + l + '"').test(h)) bad('docs/' + d, 'missing hreflang ' + l);
  }
  // search.json: entries resolve, sections point at real headings, both languages present, no stub indexed.
  try {
    const idx = JSON.parse(fs.readFileSync(path.join(docsDir, 'search.json'), 'utf8'));
    if (!Array.isArray(idx) || !idx.length) bad('docs/search.json', 'empty or not an array');
    const langs = new Set();
    for (const e of idx) {
      langs.add(e.l);
      if (!have.has(e.u)) { bad('docs/search.json', 'entry ' + e.u + ' is not a docs page'); continue; }
      if (!e.t || !Array.isArray(e.s)) bad('docs/search.json', e.u + ': missing title or sections');
      const ids = idsOf(path.join(docsDir, e.u));
      for (const sec of e.s || []) if (sec[1] && !ids.has(sec[1])) bad('docs/search.json', e.u + ': section #' + sec[1] + ' not on the page');
    }
    for (const l of ['en', 'fr']) if (!langs.has(l)) bad('docs/search.json', 'no ' + l + ' page indexed');
  } catch (e) { bad('docs/search.json', 'unreadable: ' + e.message); }
}
// "In Eden" (site/data/eden.json + site/img/eden/<slot>.<ext>): present on the home page, in its nav and on both
// Getting started pages exactly when at least one slot has an image; each published copy exists, carries its pixel size
// and is referenced; no stale hashed copy is left.
let edenCount = 0;
function edenStatic() {
  const edenDir = path.join(SITE, 'img', 'eden');
  let slots = [];
  try { slots = JSON.parse(fs.readFileSync(path.join(SITE, 'data', 'eden.json'), 'utf8').replace(/^﻿/, '')); } catch (e) { bad('data/eden.json', 'unreadable: ' + e.message); }
  const files = fs.existsSync(edenDir) ? fs.readdirSync(edenDir) : [];
  const filled = slots.filter((s) => ['.webp', '.png', '.jpg'].some((e) => files.includes(s.file + e)));
  edenCount = filled.length;
  const home = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const gs = { en: path.join(SITE, 'docs', 'GETTING_STARTED.html'), fr: path.join(SITE, 'docs', 'GETTING_STARTED.fr.html') };
  const imgsOf = (h) => [...h.matchAll(/<ul class="eden">([\s\S]*?)<\/ul>/g)].flatMap((m) => [...m[1].matchAll(/<img src="([^"]+)"([^>]*)>/g)].map((x) => [x[1], x[2]]));
  const homeImgs = imgsOf(home);
  if (homeImgs.length !== filled.length) bad('index.html', 'In Eden shows ' + homeImgs.length + ' image(s), ' + filled.length + ' slot(s) have one');
  if (/id="eden"/.test(home) !== filled.length > 0) bad('index.html', 'In Eden section ' + (filled.length ? 'missing' : 'present without any image'));
  if (/href="#eden"/.test(home) !== filled.length > 0) bad('index.html', 'In Eden nav link ' + (filled.length ? 'missing' : 'present without any image'));
  const used = new Set();
  for (const [src, attrs] of homeImgs) {
    used.add(path.basename(src));
    if (!fs.existsSync(path.join(SITE, src))) bad('index.html', 'In Eden image missing: ' + src);
    if (!/ width="\d+" height="\d+"/.test(attrs) || !/ loading="lazy"/.test(attrs) || !/ alt="[^"]+"/.test(attrs)) bad('index.html', 'In Eden image without size, lazy loading or alt: ' + src);
  }
  const escH = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  for (const s of filled) if (!home.includes(escH(s.caption.en)) || !home.includes(escH(s.caption.fr))) bad('index.html', 'In Eden caption missing in EN or FR for ' + s.file);
  for (const [lang, f] of Object.entries(gs)) {
    if (!fs.existsSync(f)) continue;
    const h = fs.readFileSync(f, 'utf8');
    const im = imgsOf(h);
    if (im.length !== filled.length || /id="in-eden"/.test(h) !== filled.length > 0) bad('docs/' + path.basename(f), 'In Eden block shows ' + im.length + ' image(s), ' + filled.length + ' slot(s) have one');
    for (const [src] of im) if (!fs.existsSync(path.join(SITE, 'docs', src))) bad('docs/' + path.basename(f), 'In Eden image missing: ' + src);
    for (const s of filled) if (!h.includes(escH(s.caption[lang]))) bad('docs/' + path.basename(f), 'In Eden caption not in ' + lang + ' for ' + s.file);
  }
  for (const f of files) if (/^[a-z0-9-]+\.[0-9a-f]{8}\.(webp|png|jpg)$/.test(f) && !used.has(f)) bad('img/eden/' + f, 'stale published copy');
}
edenStatic();
// Immutable cache (/css, /js, /img): a file that already shipped under a name must never change content under it.
{
  const { spawnSync } = await import('node:child_process');
  const root = path.join(SITE, '..');
  const ls = spawnSync('git', ['ls-tree', '-r', '--name-only', 'HEAD', 'site/css', 'site/js', 'site/img'], { cwd: root, encoding: 'utf8' });
  if (ls.status === 0) {
    for (const rel of ls.stdout.split(/\r?\n/).filter(Boolean)) {
      const file = path.join(root, rel);
      if (!fs.existsSync(file) || /\.(md|json|txt)$/.test(rel)) continue;
      const old = spawnSync('git', ['show', 'HEAD:' + rel], { cwd: root, maxBuffer: 64 << 20 });
      if (old.status === 0 && !old.stdout.equals(fs.readFileSync(file))) bad(rel.replace(/^site\//, ''), 'changed under the same name, but /css, /js and /img are cached as immutable: give it a new name');
    }
  }
  // No placeholder invite or link left in the site or its tools.
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === 'node_modules' || e.name === '__pycache__' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
  for (const file of [...walk(SITE), ...walk(path.join(root, 'tools'))].filter((x) => /\.(html|js|mjs|cjs|json|md|css|py)$/.test(x))) {
    if (/discord\.gg\/x{3,}/i.test(fs.readFileSync(file, 'utf8'))) bad(path.relative(root, file), 'placeholder Discord invite');
  }
  // The home page: latest release card and "New in" block name the newest published release.
  const home = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
  const rels = fs.readdirSync(path.join(root, 'docs', 'releases')).map((x) => /^v(\d+\.\d+\.\d+)\.md$/.exec(x)).filter(Boolean)
    .filter((m) => !/status=draft/.test(fs.readFileSync(path.join(root, 'docs', 'releases', m[0]), 'utf8'))).map((m) => m[1])
    .sort((a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; });
  if (rels[0]) {
    if (!home.includes('<span class="relver">v' + rels[0] + '</span>')) bad('index.html', 'latest release card is not v' + rels[0]);
    if (!home.includes('New in ' + rels[0] + '<')) bad('index.html', '"New in ' + rels[0] + '" block missing (site/data/new.json)');
    if (!fs.readFileSync(path.join(SITE, 'releases.html'), 'utf8').includes('id="v' + rels[0] + '"')) bad('releases.html', 'v' + rels[0] + ' missing');
  }
  if (!/href="https:\/\/steamcommunity\.com\/sharedfiles\/filedetails\/\?id=3848662766"[^>]*>Subscribe on Steam/.test(home)) bad('index.html', 'no "Subscribe on Steam" link to the Workshop item');
}
const browser = await launchBrowser();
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
        return out;
      })()`);
      if (lang === 'fr' && p === main[main.length - 1]) await pg.eval(`localStorage.removeItem('eem-site-lang2')`);
      if (r.overflow) bad(cur + '@' + width, 'horizontal overflow ' + r.overflow);
      if (r.noAlt.length) bad(p + '@' + width, 'img without alt: ' + r.noAlt.join(', '));
      if (r.dupIds.length) bad(p + '@' + width, 'duplicate ids: ' + r.dupIds.join(', '));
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

// Docs behaviour: phone drawer, Ctrl+K search, the EN / FR switch going to the twin page.
if (!quick && docPages.length) {
  const withTwin = docPages.find(([d, h]) => /data-twin=/.test(h) && !/\.fr\.html$|_FR\.html$/.test(d));
  const sample = (withTwin || docPages.find(([d]) => d !== 'index.html') || docPages[0])[0];
  const pg = await browser.newPage(390, 844);
  await pg.goto(base + '/docs/' + sample); await sleep(700);
  const m = await pg.eval(`(async () => {
    const out = [];
    const b = document.querySelector('.dmenu'); if (!b || !b.offsetParent) return ['no visible menu button at 390 px'];
    const r0 = b.getBoundingClientRect(); if (r0.height < 44) out.push('menu button under 44 px');
    b.click(); await new Promise(r => setTimeout(r, 400));
    const n = document.getElementById('dnav').getBoundingClientRect();
    if (!document.body.classList.contains('dopen') || n.left < -1 || n.right > innerWidth + 1) out.push('drawer did not open inside the viewport');
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push('horizontal overflow with the drawer open');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await new Promise(r => setTimeout(r, 300));
    if (document.body.classList.contains('dopen')) out.push('Escape did not close the drawer');
    const tm = document.querySelector('.tocm'); if (tm && !tm.offsetParent) out.push('"On this page" disclosure hidden at 390 px');
    return out;
  })()`);
  for (const x of m) bad('docs/' + sample + '@390', x);
  pg.close();
  const pd = await browser.newPage(1440, 900);
  await pd.goto(base + '/docs/' + sample); await sleep(700);
  const s1 = await pd.eval(`(async () => {
    const out = [];
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    const q = document.activeElement;
    if (!q || q.type !== 'search') return ['Ctrl+K did not focus the search'];
    const word = (document.querySelector('.doc h1').textContent.match(/[A-Za-z]{4,}/) || ['EEM'])[0];
    q.value = word; q.dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 700));
    const res = q.closest('.sbox').querySelector('.dres');
    if (res.hidden || !res.querySelector('a[href]')) out.push('search for "' + word + '" gave no result');
    if (!res.querySelector('mark')) out.push('search results do not highlight the match');
    q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true }));
    if (document.activeElement.type !== 'search') out.push('"/" did not focus the search');
    return out;
  })()`);
  for (const x of s1) bad('docs/' + sample + '@1440', x);
  if (withTwin) {
    const twin = (/data-twin="([^"]+)"/.exec(withTwin[1]) || [])[1];
    await pd.eval(`document.querySelector('#lang button[data-l="fr"]').click()`).catch(() => {});
    await sleep(1200);
    const at = await pd.eval('location.pathname + "|" + document.documentElement.lang');
    if (at !== '/docs/' + twin + '|fr') bad('docs/' + sample, 'FR switch landed on ' + at + ', expected /docs/' + twin);
    // The stored choice now sends the English page to its twin before the first render.
    await pd.goto(base + '/docs/' + sample); await sleep(900);
    const at2 = await pd.eval('location.pathname');
    if (at2 !== '/docs/' + twin) bad('docs/' + sample, 'stored FR choice did not open the French page (' + at2 + ')');
    await pd.eval(`localStorage.removeItem('eem-site-lang2')`);
  }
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
      hero.querySelectorAll('.kicker,h1,.tag,.lead,.cta,.cta a,.facts,.scue').forEach((el) => {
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
// "In Eden" with one image: publish a sample into one slot, rebuild, check the home page and Getting started (EN and FR,
// 390 and 1440, opening full size), then remove the sample and rebuild. The zero-image case is the normal run above.
if (!quick && edenCount === 0) {
  const { spawnSync } = await import('node:child_process');
  const root = path.join(SITE, '..');
  const sample = path.join(SITE, 'img', 'eden', 'panel-session.png');
  // Windows can hold a just-served file for a moment (indexer, antivirus): retry a failed build a few times.
  const rebuild = async () => {
    let r = null;
    for (let i = 0; i < 6; i++) { r = spawnSync(process.execPath, [path.join(root, 'tools', 'build_site_docs.cjs')], { cwd: root, encoding: 'utf8' }); if (r.status === 0) return; await sleep(1000); }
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
      for (const [p, lang] of [['index.html', 'en'], ['index.html', 'fr'], ['docs/GETTING_STARTED.html', 'en'], ['docs/GETTING_STARTED.fr.html', 'fr']]) {
        await pg.goto(base + '/' + p);
        await pg.eval(lang === 'fr' ? "localStorage.setItem('eem-site-lang2', 'fr')" : "localStorage.removeItem('eem-site-lang2')");
        await pg.goto(base + '/' + p); await sleep(700);
        const r = await pg.eval(`(async () => {
          const out = [];
          const im = document.querySelector('.eden img'); if (!im) return ['no In Eden image'];
          im.scrollIntoView(); await new Promise(r => setTimeout(r, 500));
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
    await rebuild();
    edenStatic();
  }
}
} finally { await browser.close(); server.close(); }

const uniq = [...new Set(problems)];
if (uniq.length) { console.error('site_check: ' + uniq.length + ' problem(s)\n' + uniq.map((x) => '  - ' + x).join('\n')); process.exit(1); }
console.log('site_check: OK (' + pages.length + ' pages x 2 widths, no console error, no 404, no overflow, all img have alt, links resolve; docs: ' + docPages.length + ' pages, ' + stubs.length + ' redirects, search index and language switch checked; In Eden: ' + edenCount + ' image(s), sample with one image checked; main pages also in French)'
);
