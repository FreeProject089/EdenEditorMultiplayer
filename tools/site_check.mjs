// Browser QA of the static site (zero dependencies, CDP through tests/e2e/cdp.mjs).
//   node tools/site_check.mjs [--quick]
// Fails (exit 1) on: console error/warning, uncaught exception, failed or 4xx/5xx request,
// broken internal link or #anchor, horizontal overflow at 390 and 1440, <img> without alt,
// duplicate ids. --quick checks only the main pages (no docs/).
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
if (fs.existsSync(docsDir)) {
  const docs = fs.readdirSync(docsDir).filter((f) => f.endsWith('.html'));
  for (const d of quick ? ['index.html', 'GUIDE.html'] : docs) pages.push('docs/' + d);
}

const problems = [];
const bad = (page, msg) => problems.push(page + ': ' + msg);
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
    for (const p of pages) {
      cur = p;
      await pg.goto(base + '/' + p);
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
        out.ids = Object.keys(ids);
        return out;
      })()`);
      if (r.overflow) bad(p + '@' + width, 'horizontal overflow ' + r.overflow);
      if (r.noAlt.length) bad(p + '@' + width, 'img without alt: ' + r.noAlt.join(', '));
      if (r.dupIds.length) bad(p + '@' + width, 'duplicate ids: ' + r.dupIds.join(', '));
      if (width === 1440) {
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

// Hero must never clip or cover its content (regression: the facts line was cut by the bottom fade).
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
} finally { await browser.close(); server.close(); }

const uniq = [...new Set(problems)];
if (uniq.length) { console.error('site_check: ' + uniq.length + ' problem(s)\n' + uniq.map((x) => '  - ' + x).join('\n')); process.exit(1); }
console.log('site_check: OK (' + pages.length + ' pages x 2 widths, no console error, no 404, no overflow, all img have alt, links resolve)'
);
