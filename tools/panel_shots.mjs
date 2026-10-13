// Screenshots of the in-game panel from its built-in mock (no Arma, no server).
//
//   node tools/panel_shots.mjs                 every view at the three doc sizes -> docs/img/panel-*.png
//   node tools/panel_shots.mjs versions        only the names containing "versions"
//   node tools/panel_shots.mjs --audit         also print layout problems found in the DOM
//
// Sizes: 1411x590, 1728x972, 2304x1296 (the sizes docs/img uses).
// The audit looks for what a screenshot makes obvious: text clipped by its box, content wider than
// the scroll area, and anything touching the edge of the panel.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchBrowser } from '../tests/e2e/cdp.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const URL_BASE = pathToFileURL(path.join(ROOT, 'addon', 'ui', 'panel.html')).href;
const SIZES = [[1411, 590], [1728, 972], [2304, 1296]];
const SHOTS = [
  ['now', '#status'], ['now-alone', '#status!empty'], ['now-fr', '#status!fr'], ['sessions', '#sessions!nosession'], ['sessions-in', '#sessions'],
  ['versions', '#git'], ['versions-branches', '#git!branches'], ['versions-merge', '#git!merge'], ['versions-dialog', '#git!dlg'],
  ['versions-diff', '#git!diff'], ['commands', '#git!cli'], ['now-commands', '#status!cli'], ['versions-empty', '#git!empty'], ['content', '#content'], ['you', '#you'], ['docs', '#docs'], ['about', '#about'], ['offline', '#status!offline']
];
const args = process.argv.slice(2);
const audit = args.includes('--audit');
const filter = args.find((a) => !a.startsWith('--'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const AUDIT_JS = `(() => {
  const out = [];
  const c = document.querySelector('#content');
  const root = document.querySelector('.app') || document.body;
  const vw = window.innerWidth, vh = window.innerHeight;
  const cr = c ? c.getBoundingClientRect() : null;
  if (c && c.scrollWidth > c.clientWidth + 1) out.push('content scrolls sideways: ' + c.scrollWidth + ' > ' + c.clientWidth);
  document.querySelectorAll('button, .tag, h1, h2, h3, .btn, .task, label, .sline, .subline, td, th, li .what').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    if (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow !== 'visible' && getComputedStyle(el).display !== 'inline') out.push('clipped: ' + (el.textContent || '').trim().slice(0, 40) + ' [' + el.className + ']');
    if (r.right > vw + 1 || r.left < -1) out.push('outside the window: ' + (el.textContent || '').trim().slice(0, 40));
    if (cr && c.contains(el) && r.right > cr.right + 1) out.push('past the content edge: ' + (el.textContent || '').trim().slice(0, 40));
  });
  if (c) {
    const kids = c.querySelectorAll('.page > *');
    kids.forEach((k) => { const r = k.getBoundingClientRect(); if (r.width && r.left - cr.left < 8) out.push('touches the left edge: ' + k.className); if (r.width && cr.right - r.right < 8 && r.right > cr.right - 8 && k.getBoundingClientRect().width > cr.width - 16) out.push('fills to the right edge: ' + k.className); });
  }
  return Array.from(new Set(out)).slice(0, 12);
})()`;

const browser = await launchBrowser();
let problems = 0;
try {
  for (const [w, h] of SIZES) {
    const page = await browser.newPage(w, h);
    for (const [name, hash] of SHOTS) {
      if (filter && !name.includes(filter)) continue;
      await page.goto('about:blank');
      await page.goto(URL_BASE + hash);
      await sleep(700);
      if (hash.includes('!dlg')) await sleep(300);
      const file = path.join(ROOT, 'docs', 'img', `panel-${name}-${w}x${h}.png`);
      await page.screenshot(file);
      if (audit) {
        const found = await page.eval(AUDIT_JS);
        for (const f of found) { problems += 1; console.log(`${w}x${h} ${name}: ${f}`); }
      }
      console.log(file);
    }
    page.close();
  }
} finally {
  await browser.close();
}
if (audit) console.log(problems ? `${problems} layout finding(s)` : 'no layout finding');
