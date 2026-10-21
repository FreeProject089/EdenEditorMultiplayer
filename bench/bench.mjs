// Benchmarks that run without Arma 3.
//
// WHY THESE EXIST, AND WHAT THEY ARE NOT
// --------------------------------------
// The engine is the only thing that can tell you whether SQF is fast, and it
// needs the game, which needs two minutes of loading and a human who can get
// past the world-composition screen. That makes "is this change expensive?"
// unanswerable at the moment you make the change, which is exactly when you
// want to know.
//
// So these measure what IS measurable without the game, and they are two
// different kinds of thing:
//
//   1. REAL timings, in node: the generators, the palette derivation, the
//      protocol. If gen_theme.cjs goes from 4 ms to 400 ms, that is a fact.
//   2. BUDGETS, not timings: counts of things that happen per frame or per
//      dialog open, read out of the source. These are the numbers that actually
//      regressed twice in this project, and no profiler was running at the time.
//
// The distinction matters and the report says so per line. A budget that fails
// is a CI failure; a timing is printed and compared by a human, because a
// threshold on wall-clock is machine-dependent and would fail on someone else's
// laptop for no reason.
//
// Usage:
//   node bench/bench.mjs            everything
//   node bench/bench.mjs budget     only the CI-enforced budgets
//   node bench/bench.mjs timing     only the real timings
//   node bench/bench.mjs load       repeated load scenarios (bench/load.mjs)
//   node bench/bench.mjs scenarios  the four room shapes (bench/scenarios.mjs)
//   node bench/bench.mjs compare    diff two result sets (bench/compare.mjs)
//   node bench/bench.mjs session    1000-entity replay, ops/s and latency vs bench/perf-budget.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const fn = (p) => fs.readdirSync(path.join(root, 'addon', 'functions')).filter((f) => f.endsWith('.sqf'));
const readAllSqf = () => fn('').map((f) => read(path.join('addon', 'functions', f))).join('\n');

// Modes that live in their own files. `load` was documented here and did not
// exist: `node bench/bench.mjs load` printed an empty budget section and exited
// 0, so a user who followed the instructions believed the bench had passed.
// The delegated scripts end the process themselves (process.exit), so the
// promise below never resolves.
const DELEGATED = { load: './load.mjs', scenarios: './scenarios.mjs', compare: './compare.mjs', session: './session.mjs' };
const KNOWN = ['all', 'budget', 'timing', ...Object.keys(DELEGATED)];
const requested = process.argv[2] || 'all';
if (!KNOWN.includes(requested)) {
  console.error(`bench: unknown mode "${requested}" (known: ${KNOWN.join(', ')})`);
  process.exit(2);
}
if (DELEGATED[requested]) {
  process.argv.splice(2, 1); // the delegated script sees only its own flags
  await import(DELEGATED[requested]);
  await new Promise(() => {});
}

let failed = 0;
const budgetFail = [];

console.log('\nBENCH — no Arma required\n');
console.log('='.repeat(72));
console.log('  TIMINGS   real, machine-dependent, printed for a human to compare');
console.log('  BUDGETS   counts of per-frame / per-open work, enforced');
console.log('='.repeat(72) + '\n');

const mode = process.argv[2] || 'all';
const want = (m) => mode === 'all' || mode === m;

function timeIt(label, fn2, n) {
  if (!want('timing')) return null;
  // Warm once: a JIT run that includes compilation is not the steady state, and
  // comparing the two would make every change look like an improvement.
  fn2();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < n; i++) fn2();
  const t1 = process.hrtime.bigint();
  const ms = Number(t1 - t0) / 1e6;
  const per = ms / n;
  console.log(`  ${label.padEnd(46)} ${per.toFixed(3).padStart(9)} ms  x${n}`);
  return per;
}

function budget(label, value, max, unit) {
  if (!want('budget')) return true;
  const ok = value <= max;
  if (!ok) {
    budgetFail.push(`${label}: ${value}${unit} > ${max}${unit}`);
  }
  console.log(
    `  ${ok ? 'ok  ' : 'OVER'} ${label.padEnd(46)} ${String(value).padStart(9)}${unit}  (max ${max})`
  );
  return ok;
}

// ---------------------------------------------------------------- timings
if (want('timing')) {
  console.log('  TIMINGS');
  timeIt('gen_theme.cjs (3 generated files)', () => {
    execFileSync(process.execPath, [path.join(root, 'tools', 'gen_theme.cjs')], { cwd: root, stdio: 'pipe' });
  }, 20);

  timeIt('gen_i18n.cjs (2 generated files)', () => {
    execFileSync(process.execPath, [path.join(root, 'tools', 'gen_i18n.cjs')], { cwd: root, stdio: 'pipe' });
  }, 20);

  const tokens = JSON.parse(read('theme/tokens.json'));
  timeIt('picker derivation (40 colours)', () => {
    const hsv = (h, s, v) => {
      const c = v * s;
      const hp = ((((h % 360) + 360) % 360) / 60);
      const x = c * (1 - Math.abs((hp % 2) - 1));
      const i = Math.floor(hp) % 6;
      const t = [c, x, 0, 0, x, c];
      return [c, x, 0, 0, x, c].map((v2) => v2 + (v - c));
    };
    let n = 0;
    for (const h of tokens.picker.hues) for (const tone of tokens.picker.tones) { hsv(h, tokens.picker.saturation, tone); n++; }
    return n;
  }, 2000);

  // How long the protocol test suite takes end to end, which is the cheapest
  // proxy for "did I make the server slower".
  timeIt('tests/run.ts (whole protocol suite)', () => {
    execFileSync(process.execPath, [path.join(root, 'tests', 'run.ts')], { cwd: root, stdio: 'pipe' });
  }, 3);
  console.log('');
}

// --------------------------------------------------------------- budgets
// Each of these is a number that regressed for real in this project, and none
// of them was visible in a log at the time.
if (want('budget')) {
  console.log('  BUDGETS');
  const cfg = read('addon/config.cpp');
  const sqf = readAllSqf();

  // 1. The translation table must be built ONCE, not per lookup. It was
  //    createHashMapFromArray inside fn_tr, so 200 entries x 46 calls in
  //    menuLocalize = 9200 hash insertions per dialog open.
  //
  //    Comments are stripped first: the explanatory comment in fn_tr NAMES
  //    createHashMapFromArray, and the first version of this budget counted the
  //    comment and reported 2 for a file that builds the table once. A budget
  //    that counts prose is worse than no budget, because it cries wolf.
  const trRaw = read('addon/functions/fn_tr.sqf');
  const trCode = trRaw.replace(/\/\/.*$/gm, '');
  const trBuilds = (trCode.match(/createHashMapFromArray/g) || []).length;
  budget('tr: table constructions in the file', trBuilds, 1, '');
  // Call sites are NOT the cost once the table is cached - each is a hash hit.
  // What matters is that the construction count stays at 1, checked above. The
  // call-site count is kept only as a tripwire for a runaway refactor.
  const trCalls = (sqf.match(/call EEM_fnc_tr\b/g) || []).length;
  // 140 after the panel, history, saves and lock notices moved user-visible text
  // into SQF notifications; every call is a hash hit (EEM_trTable), so the cost
  // is per call, not per entry.
  budget('tr: call sites (all cache hits)', trCalls, 160, '');

  // 2. The extension poll must not run per frame. 60 round-trips a second to
  //    carry a 2 Hz presence frame.
  const poll = read('addon/functions/fn_netPollTick.sqf');
  const throttled = /EEM_lastPoll/.test(poll) && /0\.1/.test(poll);
  budget('netPollTick: has a per-frame throttle', throttled ? 1 : 0, 1, '');
  const pollsInFrame = (poll.match(/callExtension/g) || []).length;
  budget('netPollTick: extension calls per invocation', pollsInFrame, 1, '');

  // 3. Presence drawing is O(peers x selection). Cap the fan-out so a busy
  //    session cannot spend a frame on it.
  const draw = read('addon/functions/fn_drawPresence.sqf');
  const drawThrottled = /EEM_lastDraw/.test(draw) && /0\.5/.test(draw);
  budget('drawPresence: throttled to 2 Hz', drawThrottled ? 1 : 0, 1, '');
  // The fan-out is capped by a per-frame box budget (EEM_peerMaxBoxes, default
  // in the getVariable), not by a per-peer selection count any more: one total
  // across all peers is the stricter bound.
  const selCap = /EEM_peerMaxBoxes",\s*(\d+)/.exec(draw);
  budget('drawPresence: boxes drawn per frame (cap)', selCap ? Number(selCap[1]) : 999, 32, '');

  // 4. Per-frame handlers must not do string-heavy work.
  const frameFns = fn('').filter((f) => /eachFrame|onEachFrame/.test(read(path.join('addon', 'functions', f))));
  budget('functions bound to EachFrame', frameFns.length, 3, '');
  const perFrameMaps = frameFns.reduce((n, f) => {
    const t = read(path.join('addon', 'functions', f));
    return n + (t.match(/createHashMapFromArray/g) || []).length;
  }, 0);
  budget('EachFrame functions building a HashMap', perFrameMaps, 0, '');

  // 5. The generated table size, which is what the cache above is protecting.
  const entries = (read('addon/functions/fn_tr.sqf').match(/^\s+\["(en|fr)\./gm) || []).length;
  // The regex counts one entry per (language, key). Since the in-Eden panel
  // took over the page text, the SQF table carries only the keys SQF asks for
  // (launcher.* and page-only panel.* stay in the JS table, tools/gen_i18n.cjs):
  // 126 entries = 63 keys x 2 languages when this was last set. The limit is
  // 250, about 2x: enough for ~60 more SQF-side keys, small enough that a
  // regression which re-emits the whole 536-key table into SQF (about 1070
  // entries, built at load) is caught. It was 1200 for a while; that number was
  // a fit to the pre-panel table and would have hidden exactly that regression.
  budget('tr: generated entries', entries, 250, '');

  // 6. The dialog's per-open cost: localize + wire + tab, all of which run
  //    synchronously when the menu opens. The entries are [idc, "key"], so the
  //    key is the SECOND field - a regex that looked for ["key" read 0 and
  //    reported an empty dialog as costing nothing.
  const locCalls = (read('addon/functions/fn_menuLocalize.sqf').match(/\[\d+,\s*"[a-z]+\.[A-Za-z0-9_.]+"/g) || []).length;
  budget('menuLocalize: labels set per open', locCalls, 60, '');
  const buttons = (cfg.match(/class\s+EEM_\w+\s*:\s*RscButton/g) || []).length;
  budget('dialog: total buttons', buttons, 80, '');

  // 7. The picker is 8 x 5, generated from tokens. A hand-listed palette would
  //    not show up here, but a regenerated config with the wrong shape would.
  const cells = (cfg.match(/class EEM_Cell\d+/g) || []).length;
  budget('picker: cells in config', cells, 40, '');
  const literalIdc = (cfg.match(/idc\s*=\s*\d+\s*[+]/g) || []).length;
  budget('config: idc computed from a variable', literalIdc, 0, '');

  // 8. The web panel is one generated file, loaded and parsed by CT_WEBBROWSER
  //    on every open of the panel, and shipped inside the PBO. 140717 bytes when
  //    this budget was set (gen_panel output, i18n tables inlined); the limit is
  //    200 KB, about +40 %. It exists to catch an accidental inline of a font, an
  //    image or a second copy of the string table, not to police normal growth:
  //    if a feature legitimately needs more, raise it in the same change and say
  //    why here.
  const panelPath = path.join(root, 'addon', 'ui', 'panel.html');
  const panelBytes = fs.existsSync(panelPath) ? fs.statSync(panelPath).size : 0;
  // The page inlines the docs, the colour picker, the logo and the contour
  // texture: 330 KB measured on 2026-10-06. It is loaded once per open from the
  // PBO, never sent over the network.
  // 2026-10-14: 465 KB measured (363 KB at 0039a75, before the versions view,
  // the quick actions and the command console landed). Mostly inlined data and
  // the shared markdown renderer, not a font or an image. The limit is 500 KB: it
  // still trips on an accidental inline of a font or a second string table, and
  // it is a size budget, not a CI-runner timing, so it is the same on every machine.
  budget('panel.html: generated size (bytes)', panelBytes, 500000, ' B');
  // A file that is missing or empty must not pass as "0 bytes, within budget".
  budget('panel.html: exists and is not empty', panelBytes > 1000 ? 1 : 0, 1, '');
  // 9. Frame-time safety of the Eden-side pipeline (read out of the source, not
  //    measured: the engine is the only thing that can time SQF; the timing
  //    lines it writes are "[EEM-PERF]", see fn_perfNote.sqf and docs/TESTING.md).
  //    - inbound apply must be time-budgeted and leave the rest for the next frame
  //    - the capture timing must be reported
  //    - the capture debounce must widen with the measured diff cost
  const drain = read('addon/functions/fn_drainInbox.sqf').replace(/\/\/.*$/gm, '');
  budget('drainInbox: time-budgeted apply loop', /EEM_drainBudgetSec/.test(drain) && /diag_tickTime - _t0/.test(drain) ? 1 : 0, 1, '');
  budget('drainInbox: reports [EEM-PERF] apply', /perfNote/.test(drain) ? 1 : 0, 1, '');
  const capt = read('addon/functions/fn_captureTick.sqf').replace(/\/\/.*$/gm, '');
  budget('captureTick: reports [EEM-PERF] capture', /perfNote/.test(capt) ? 1 : 0, 1, '');
  budget('captureTick: adaptive debounce', /EEM_perfDiffLast/.test(capt) ? 1 : 0, 1, '');
  const budgetMs = /EEM_drainBudgetSec", ([0-9.]+)/.exec(drain);
  budget('drainInbox: default apply budget (ms/frame)', budgetMs ? Number(budgetMs[1]) * 1000 : 999, 16, ' ms');
  // Every Tools-menu entry goes through ONE helper (fn_menuOpen), or a wrapper
  // that reports a visible result; none may call systemChat-only functions.
  const menuDirect = (cfg.match(/action = "\[\] call EEM_fnc_(menu(?:Status|Connect|Disconnect|SaveSnapshot|Snapshots|Restore|Branches|BranchCreate|BranchSwitch|BranchMerge))/g) || []).length;
  budget('config menu: entries bypassing fn_menuOpen', menuDirect, 0, '');
  console.log('');
}

console.log('='.repeat(72));
if (budgetFail.length) {
  failed = 1;
  console.log(`  ${budgetFail.length} BUDGET(S) DEPASSES :`);
  for (const b of budgetFail) console.log('    ' + b);
  console.log('='.repeat(72) + '\n');
  process.exit(1);
}
console.log('  all budgets within their limit');
console.log('='.repeat(72) + '\n');
