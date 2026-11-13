// Screenshots + spacing audit of the launcher UI against a real launcher on a scratch stack.
//   node tools/launcher_shots.mjs [--audit]    -> docs/img/launcher-<view>-<W>x<H>.png
import path from 'node:path';
import { launchBrowser } from '../tests/e2e/cdp.mjs';
import { startStack, seed, ROOT, sleep } from '../tests/e2e/harness.mjs';
import fs from 'node:fs';

const SIZES = [[1024, 768], [1440, 900], [1920, 1080]];
const VIEWS = ['play', 'sessions', 'server', 'console', 'mods', 'setup', 'logs', 'docs', 'about'];
const AUDIT = `(() => {
  const out = [];
  const view = document.querySelector('.view:not([hidden])');
  const vw = window.innerWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.push('page scrolls sideways: ' + document.documentElement.scrollWidth + ' > ' + vw);
  if (view) {
    const vr = view.getBoundingClientRect();
    view.querySelectorAll('button, .btn, h1, h2, h3, label, .card, input, select, td, th').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const txt = (el.textContent || el.value || '').trim().slice(0, 36);
      if (r.right > vw + 1) out.push('outside the window: ' + txt + ' [' + el.className + ']');
      else if (r.right > vr.right + 1) out.push('past the view edge: ' + txt + ' [' + el.className + ']');
      if ('BUTTON' === el.tagName && el.scrollWidth > el.clientWidth + 2) out.push('clipped button: ' + txt);
      if (/^H[123]$/.test(el.tagName) && el.scrollWidth > el.clientWidth + 2) out.push('clipped heading: ' + txt);
    });
    const first = view.firstElementChild;
    if (first) { const r = first.getBoundingClientRect(); if (r.left < 12) out.push('content touches the left edge: ' + first.className); if (vw - r.right < 12) out.push('content touches the right edge: ' + first.className); }
  }
  return Array.from(new Set(out)).slice(0, 12);
})()`;
const audit = process.argv.includes('--audit');
// Opt-in for --gallery: `--scale 2` captures at device pixel ratio 2 (2880x1800); `--lang en|fr` forces the launcher language.
const optArg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const SCALE = Number(optArg('--scale')) || 1;
const LANG = optArg('--lang');
const gi = process.argv.indexOf('--gallery');
if (gi > 0) {
  // Website gallery: `node tools/launcher_shots.mjs --gallery <outDir>` -> <outDir>/<name>.png at 1440x900, on a seeded scratch stack.
  const out = path.resolve(process.argv[gi + 1] || 'gallery-shots');
  fs.mkdirSync(out, { recursive: true });
  const st = await startStack({ launcher: true });
  const seeded = await seed(st);
  const br = await launchBrowser();
  try {
    const pg = await br.newPage(1440, 900, SCALE);
    if (LANG) { await pg.goto(st.launcherUrl + '/'); await sleep(600); await pg.eval(`localStorage.setItem('eem.lang', ${JSON.stringify(LANG)})`); }
    const open = async (v) => { await pg.goto('about:blank'); await pg.goto(st.launcherUrl + '/'); await sleep(1100); await pg.eval(`(() => { const t = document.querySelector('[role=tab][data-view="${v}"]'); if (t) t.click(); })()`); await sleep(700); };
    const click = async (sel) => { await pg.eval(`(() => { const t = document.querySelector(${JSON.stringify(sel)}); if (t) t.click(); })()`); await sleep(600); };
    const MASK = `(() => { const B = String.fromCharCode(92); const re = new RegExp('C:' + B + B + 'Users' + B + B + '[^' + B + B + ']+' + B + B, 'gi'); const rep = 'C:' + B + 'Users' + B + 'you' + B; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let t; while ((t = w.nextNode())) t.nodeValue = t.nodeValue.replace(re, rep); document.querySelectorAll('input').forEach((i) => { i.value = i.value.replace(re, rep); }); })()`;
    const shot = async (n) => { await pg.eval(MASK); return pg.screenshot(path.join(out, n + '.png')); };
    await pg.goto(st.launcherUrl + '/boot.html'); await sleep(900); await shot('boot');
    await open('play'); await shot('play');
    await open('sessions'); await shot('sessions');
    await open('mods'); await shot('mods');
    await open('server'); await sleep(900); await shot('server');
    await open('console');
    await pg.eval(`(() => { const i = document.querySelector('#cmdIn'); i.value = 'status'; document.querySelector('#cmdRun').click(); })()`); await sleep(900); await shot('console');
    await open('setup'); await click('#settab-game'); await shot('settings-game');
    await click('#settab-advanced'); await shot('settings-advanced');
    await open('logs'); await pg.eval(`(() => { const e = document.querySelector('#reportSheet'); if (e) { let n = e.nextElementSibling; while (n) { n.style.display = 'none'; n = n.nextElementSibling; } } })()`); await sleep(500); await shot('logs');
    console.log('gallery shots -> ' + out);
  } finally { seeded.close(); await br.close(); await st.close(); }
  process.exit(0);
}
const stack = await startStack({ launcher: true });
const browser = await launchBrowser();
let n = 0;
try {
  for (const [w, h] of SIZES) {
    const page = await browser.newPage(w, h);
    for (const v of VIEWS) {
      await page.goto('about:blank');
      await page.goto(stack.launcherUrl + '/');
      await sleep(900);
      await page.eval(`(() => { const t = document.querySelector('[role=tab][data-view="${v}"]'); if (t) t.click(); })()`);
      await sleep(500);
      const file = path.join(ROOT, 'docs', 'img', `launcher-${v}-${w}x${h}.png`);
      await page.screenshot(file);
      if (v === 'console') {
        // The command line after a command ran: coloured output, history, the examples block.
        await page.eval(`(() => { const i = document.querySelector('#cmdIn'); i.value = 'status'; document.querySelector('#cmdRun').click(); i.value = 'wrongcmd'; document.querySelector('#cmdRun').click(); })()`);
        await sleep(700);
        await page.screenshot(path.join(ROOT, 'docs', 'img', `launcher-console-cmd-${w}x${h}.png`));
      }
      if (v === 'setup') {
        // Settings > Advanced: the admin token block.
        await page.eval(`(() => { const t = document.querySelector('#settab-advanced'); if (t) t.click(); })()`);
        await sleep(600);
        await page.screenshot(path.join(ROOT, 'docs', 'img', `launcher-setup-advanced-${w}x${h}.png`));
      }
      if (audit) for (const f of await page.eval(AUDIT)) { n += 1; console.log(`${w}x${h} ${v}: ${f}`); }
    }
    page.close();
  }
} finally { await browser.close(); await stack.close(); }
console.log(audit ? (n ? n + ' finding(s)' : 'no layout finding') : 'done');
process.exit(0);
