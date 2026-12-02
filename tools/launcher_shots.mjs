// Screenshots + spacing audit of the launcher UI against a real launcher on a scratch stack.
//   node tools/launcher_shots.mjs [--audit]    -> docs/img/launcher-<view>-<W>x<H>.png
//   node tools/launcher_shots.mjs --gallery <dir> [--scale 2] [--lang en|fr]   -> website shots (tools/site_shots.py converts them)
import path from 'node:path';
import { launchBrowser } from '../tests/e2e/cdp.mjs';
import { startStack, Peer, newEntId, until, ROOT, sleep } from '../tests/e2e/harness.mjs';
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
// --gallery options: `--scale 2` captures at device pixel ratio 2 (2880x1800); `--lang en|fr` forces the launcher language.
const optArg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const SCALE = Number(optArg('--scale')) || 1;
const LANG = optArg('--lang');
// `--theme light|dark` forces the app theme (default: the system's); `--only play,sessions` limits the views.
const THEME = optArg('--theme');
const ONLY = (optArg('--only') || '').split(',').filter(Boolean);
const want = (n) => !ONLY.length || ONLY.includes(n);
// `--size 1024x768` changes the gallery viewport (default 1440x900); `--nofirst` dismisses the first-run card.
const SIZE = (optArg('--size') || '1440x900').split('x').map(Number);
const NOFIRST = process.argv.includes('--nofirst');
const gi = process.argv.indexOf('--gallery');

// Demo state for the website shots: public rooms with plausible names, hosts and branches, and the built mod copied
// into the scratch Arma folder, so no capture shows test ids or a "not installed" warning.
// tests/e2e/harness.mjs seed() stays as it is: the E2E suites click against it.
async function demoSeed(stack) {
  const ver = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).addon;
  const built = path.join(ROOT, 'build', '@EEM');
  if (fs.existsSync(built)) fs.cpSync(built, path.join(stack.arma.root, '@EEM'), { recursive: true });
  const mods = [{ name: '@CBA_A3' }, { name: '@ace' }, { name: '@RHSUSAF' }];
  const peers = [];
  const room = async (sid, title, map, max, names, branches, password) => {
    const host = new Peer(stack.serverPort, 'cli_' + names[0].toLowerCase(), sid, names[0]);
    await host.connect(); peers.push(host);
    await host.join({ password: password || '', maxPlayers: max, mods, settings: { title, visibility: password ? 'private' : 'public', map }, eemVersion: ver }, 'session.create');
    for (const n of names.slice(1)) {
      const p = new Peer(stack.serverPort, 'cli_' + n.toLowerCase(), sid, n);
      await p.connect(); await p.join({ password: password || '', mods, eemVersion: ver }); peers.push(p);
    }
    const e = [newEntId(), newEntId()];
    host.submit(e[0], 'entity.create', { kind: 'Object', class: 'B_Soldier_F', position: [3420, 13050, 0], rotation: [0, 0, 0] });
    host.submit(e[1], 'entity.create', { kind: 'Object', class: 'Land_CargoBox_V1_F', position: [3428, 13046, 0], rotation: [0, 0, 0] });
    await until('demo ops', () => host.lastRevision >= 2);
    host.send({ kind: 'snapshot.create', sessionId: sid, label: 'before the assault' });
    await host.waitFor('snapshot.saved').catch(() => null);
    for (const b of branches) { host.send({ kind: 'branch.create', sessionId: sid, name: b, label: b }); await host.waitFor('branch.created', null, 3000).catch(() => null); }
  };
  await room('harbour-light', 'Operation Harbour Light', 'Altis', 12, ['Kestrel', 'Viper', 'Moss'], ['night-variant', 'convoy-route']);
  await room('river-patrol', 'River patrol', 'Tanoa', 6, ['Rook', 'Juniper'], ['extraction']);
  await room('cqb-training', 'CQB training', 'Malden', 8, ['Sable'], []);
  await room('staff-planning', 'Staff planning', 'Stratis', 4, ['Ember'], [], 'demo-only');
  await sleep(300);
  return { close() { peers.forEach((p) => p.close()); } };
}

// Paths in the capture: the scratch Arma folder reads as an ordinary install path, and the user name is hidden.
const MASK = `(() => {
  const B = String.fromCharCode(92);
  const tmp = new RegExp('[A-Z]:' + B + B + '[^\\n]*?eem-e2e-[A-Za-z0-9]+' + B + B + 'Arma 3', 'gi');
  const user = new RegExp('C:' + B + B + 'Users' + B + B + '[^' + B + B + ']+' + B + B, 'gi');
  const home = new RegExp('[A-Z]:' + B + B + '[^\\n]*?eem-e2e-[A-Za-z0-9]+' + B + B + 'eem-home', 'gi');
  const fix = (v) => v.replace(tmp, 'D:' + B + 'Games' + B + 'Arma 3').replace(home, 'C:' + B + 'Users' + B + 'you' + B + 'AppData' + B + 'Local' + B + 'EEM').replace(user, 'C:' + B + 'Users' + B + 'you' + B);
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let t;
  while ((t = w.nextNode())) t.nodeValue = fix(t.nodeValue);
  document.querySelectorAll('input').forEach((i) => { i.value = fix(i.value); });
})()`;

if (gi > 0) {
  // `--gallery <outDir>` -> <outDir>/<name>.png at 1440x900, plus <outDir>/rects.json (the session card, for the hero crop).
  const out = path.resolve(process.argv[gi + 1] || 'gallery-shots');
  fs.mkdirSync(out, { recursive: true });
  const st = await startStack({ launcher: true });
  const seeded = await demoSeed(st);
  const br = await launchBrowser();
  const rects = {};
  try {
    const pg = await br.newPage(SIZE[0] || 1440, SIZE[1] || 900, SCALE);
    if (LANG || THEME || NOFIRST) {
      await pg.goto(st.launcherUrl + '/'); await sleep(600);
      if (LANG) await pg.eval(`localStorage.setItem('eem.lang', ${JSON.stringify(LANG)})`);
      if (THEME) await pg.eval(`localStorage.setItem('eem.theme', ${JSON.stringify(THEME)})`);
      if (NOFIRST) await pg.eval(`localStorage.setItem('eem.first', '1')`);
    }
    const open = async (v) => { await pg.goto('about:blank'); await pg.goto(st.launcherUrl + '/'); await sleep(1400); await pg.eval(`(() => { const t = document.querySelector('[role=tab][data-view="${v}"]'); if (t) t.click(); })()`); await sleep(900); };
    const click = async (sel) => { await pg.eval(`(() => { const t = document.querySelector(${JSON.stringify(sel)}); if (t) t.click(); })()`); await sleep(700); };
    const shot = async (n) => { await pg.eval(MASK); return pg.screenshot(path.join(out, n + '.png')); };
    const sfx = (THEME ? '-' + THEME : '') + (optArg('--size') ? '-' + optArg('--size') : '');
    if (want('play')) { await open('play'); await sleep(600); await shot('play' + sfx); }
    if (want('sessions')) {
      await open('sessions'); await sleep(800);
      rects.card = await pg.eval(`(() => { const c = document.querySelector('#lobbyList > *'); if (!c) return null; const r = c.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; })()`);
      await shot('sessions' + sfx);
    }
    if (want('mods')) { await open('mods'); await shot('mods' + sfx); }
    if (want('server')) { await open('server'); await sleep(900); await shot('server' + sfx); }
    if (want('console')) {
      await open('console');
      await pg.eval(`(() => { const i = document.querySelector('#cmdIn'); i.value = 'status'; document.querySelector('#cmdRun').click(); })()`); await sleep(900); await shot('console' + sfx);
    }
    if (want('settings')) { await open('setup'); await click('#settab-game'); await shot('settings-game' + sfx); await click('#settab-advanced'); await shot('settings-advanced' + sfx); }
    if (want('logs')) {
    await open('logs'); await pg.eval(`(() => { const e = document.querySelector('#reportSheet'); if (e) { let n = e.nextElementSibling; while (n) { n.style.display = 'none'; n = n.nextElementSibling; } } })()`); await sleep(500); await shot('logs' + sfx);
    }
    fs.writeFileSync(path.join(out, 'rects.json'), JSON.stringify(rects, null, 1));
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
