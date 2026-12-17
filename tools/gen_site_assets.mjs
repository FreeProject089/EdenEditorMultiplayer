// Generates the site's raster brand assets from the logo (assets/logo/eem-mark-site.svg) and a background photo (headless Edge/Chrome via CDP):
//   site/img/og-image.png (1200x630), site/img/favicon-32.png, site/img/apple-touch-icon.png (180), site/favicon.ico (PNG-in-ICO, 48)
//   node tools/gen_site_assets.mjs
// Run by hand when the logo or the background changes; the outputs are committed under site/.
// The pages below are served from a throwaway 127.0.0.1 server so url(/img/...) resolves.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from '../tests/e2e/cdp.mjs';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mark = fs.readFileSync(path.join(SITE, '..', 'assets', 'logo', 'eem-mark-site.svg'), 'utf8');
const BG = 'img/bg/arma-dusk-jets.webp';

const pages = {
  '/og.html': `<!doctype html><meta charset="utf-8"><style>
  html,body{margin:0;width:1200px;height:630px;overflow:hidden;background:#08090a;font-family:Impact,"Arial Narrow Bold","Segoe UI",sans-serif;color:#eef2f4}
  .bg{position:absolute;inset:0;background:url(/${BG}) center/cover;filter:saturate(.9)}
  .sh{position:absolute;inset:0;background:linear-gradient(90deg,rgba(8,9,10,.88) 0,rgba(8,9,10,.55) 50%,rgba(8,9,10,.08) 100%),linear-gradient(0deg,rgba(8,9,10,.9),transparent 45%)}
  .c{position:absolute;left:72px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center}
  .lg{display:flex;align-items:center;gap:18px;margin-bottom:34px}.lg svg{width:84px;height:auto}.lg b{font-size:44px;letter-spacing:.12em;color:#a3bf35;font-weight:400}
  h1{margin:0;font-size:108px;line-height:.98;font-weight:400;text-transform:uppercase;letter-spacing:.015em}h1 span{color:#a3bf35}
  p{margin:26px 0 0;font:500 34px "Segoe UI",system-ui,sans-serif;color:#cfd6dc}
  .f{position:absolute;left:72px;bottom:44px;font:600 22px "Segoe UI",system-ui,sans-serif;letter-spacing:.14em;color:#a3bf35;text-transform:uppercase}
  </style><div class="bg"></div><div class="sh"></div><div class="c"><div class="lg">${mark}<b>EEM</b></div><h1>Eden Editor<br><span>Multiplayer</span></h1><p>Build one Arma 3 mission together, in real time.</p></div><div class="f">Free &middot; Open source &middot; Windows &amp; Linux</div>`,
  '/icon.html': `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#0c0e10}
  body{width:var(--s,180px);height:var(--s,180px);display:grid;place-items:center}svg{width:70%;height:auto}</style>${mark}`
};

const MIME = { '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (pages[p]) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages[p]); return; }
  const f = path.join(SITE, p);
  if (!f.startsWith(SITE) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;
const br = await launchBrowser();
const shot = async (w, h, url, out, setSize) => {
  const pg = await br.newPage(w, h);
  await pg.goto(base + url);
  if (setSize) await pg.eval(`document.documentElement.style.setProperty('--s','${w}px')`);
  await sleep(600);
  const r = await pg.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
  pg.close();
  const buf = Buffer.from(r.data, 'base64');
  if (out) fs.writeFileSync(path.join(SITE, out), buf);
  return buf;
};
try {
  await shot(1200, 630, '/og.html', 'img/og-image.png');
  await shot(180, 180, '/icon.html', 'img/apple-touch-icon.png', true);
  await shot(32, 32, '/icon.html', 'img/favicon-32.png', true);
  const p48 = await shot(48, 48, '/icon.html', null, true);
  // An ICO with one PNG frame, written by hand: the 6-byte ICONDIR, one 16-byte entry (48x48,
  // 32 bpp, data at offset 22), then the PNG itself. Browsers take a PNG frame as is.
  const head = Buffer.alloc(22);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4);
  head[6] = 48; head[7] = 48; head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
  head.writeUInt32LE(p48.length, 14); head.writeUInt32LE(22, 18);
  fs.writeFileSync(path.join(SITE, 'favicon.ico'), Buffer.concat([head, p48]));
  console.log('site assets written: og-image.png, apple-touch-icon.png, favicon-32.png, favicon.ico');
} finally { await br.close(); server.close(); }
