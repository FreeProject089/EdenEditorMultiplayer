// Screenshots + spacing audit of the launcher UI against a real launcher on a scratch stack.
//   node tools/launcher_shots.mjs [--audit]    -> docs/img/launcher-<view>-<W>x<H>.png
import path from 'node:path';
import { launchBrowser } from '../tests/e2e/cdp.mjs';
import { startStack, ROOT, sleep } from '../tests/e2e/harness.mjs';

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
      if (audit) for (const f of await page.eval(AUDIT)) { n += 1; console.log(`${w}x${h} ${v}: ${f}`); }
    }
    page.close();
  }
} finally { await browser.close(); await stack.close(); }
console.log(audit ? (n ? n + ' finding(s)' : 'no layout finding') : 'done');
process.exit(0);
