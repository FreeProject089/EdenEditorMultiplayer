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

// A yes/no rule. budget(label, flag ? 1 : 0, 1) reads "0 (max 1)" as fine, so for years a
// throttle that had gone printed "ok" next to a 0.
function need(label, holds) {
  if (!want('budget')) return true;
  if (!holds) budgetFail.push(`${label}: no longer true`);
  console.log(`  ${holds ? 'ok  ' : 'GONE'} ${label.padEnd(46)} ${(holds ? 'yes' : 'no').padStart(9)}`);
  return holds;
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
  // into SQF notifications. 680 measured on 2026-12-09: the native dock says every
  // label, note and confirmation through tr since the web panel left Eden. Every
  // call is a hash hit (EEM_trTable), so the limit only trips on a runaway
  // refactor; raise it in the same change that legitimately needs more.
  budget('tr: call sites (all cache hits)', trCalls, 1000, '');

  // 2. The extension poll must not run per frame. 60 round-trips a second to
  //    carry a 2 Hz presence frame.
  const poll = read('addon/functions/fn_netPollTick.sqf');
  const throttled = /EEM_lastPoll/.test(poll) && /0\.1/.test(poll);
  need('netPollTick: has a per-frame throttle', throttled);
  const pollsInFrame = (poll.match(/callExtension/g) || []).length;
  budget('netPollTick: extension calls per invocation', pollsInFrame, 1, '');

  // 3. Presence drawing is O(peers x selection). Cap the fan-out so a busy
  //    session cannot spend a frame on it. It is no longer throttled to 2 Hz, on
  //    purpose: a Draw3D primitive lasts one frame, so a skipped frame flickers
  //    (fn_drawPresence.sqf). The cost is held by the box cap below and by
  //    fn_presenceBuild resolving positions off the draw path.
  const draw = read('addon/functions/fn_drawPresence.sqf');
  // The fan-out is capped by a per-frame box budget (EEM_peerMaxBoxes, default
  // in the getVariable), not by a per-peer selection count any more: one total
  // across all peers is the stricter bound.
  const selCap = /EEM_peerMaxBoxes",\s*(\d+)/.exec(draw);
  budget('drawPresence: boxes drawn per frame (cap)', selCap ? Number(selCap[1]) : 999, 32, '');

  // 4. Per-frame work goes through one pump. Since 0.7 the EachFrame handler is
  //    bound in init3DEN.sqf (generation-checked wrapper) and calls fn_pump only;
  //    the old count looked in addon/functions alone and read 0 for years.
  const init = read('addon/scripts/init3DEN.sqf');
  const frameSrc = [init, ...fn('').map((f) => read(path.join('addon', 'functions', f)))].join('\n').replace(/^\s*\/\/.*$/gm, '');
  const frameBinds = (frameSrc.match(/\[\s*"EachFrame"\s*,/g) || []).length + (frameSrc.match(/\bonEachFrame\b/g) || []).length;
  budget('handlers bound to EachFrame', frameBinds, 1, '');
  const pumpBody = /\["EachFrame",\s*"EEM_h_pump",\s*\{([\s\S]*?)\}\]\s*call/.exec(init);
  need('the EachFrame handler runs fn_pump and nothing else', !!pumpBody && (pumpBody[1].match(/call\s+EEM_fnc_\w+/g) || []).filter((c) => !/EEM_fnc_ehOnce/.test(c)).join() === 'call EEM_fnc_pump');
  const pump = read('addon/functions/fn_pump.sqf').replace(/\/\/.*$/gm, '');
  budget('fn_pump building a HashMap per frame', (pump.match(/createHashMap/g) || []).length, 0, '');

  // 5. The generated table size, which is what the cache above is protecting.
  //    One entry per (language, key), whatever the language.
  const entries = (read('addon/functions/fn_tr.sqf').match(/^\s+\["[a-z]{2}(?:-[a-z]+)?\./gm) || []).length;
  // The game reads every dock label through tr, so the table holds the keys SQF names (about 1540, in en and
  // fr: 3074 entries at 0.7.0). gen_i18n keeps launcher.*, app.*, console.* and any panel.* key no SQF names out
  // of SQF. strings.json holds about 3400 keys, so a regression that emits all of them (6800 entries, built at
  // load and again after every preview) trips the 3600 limit, which still leaves room for about 260 more SQF keys.
  budget('tr: generated entries', entries, 3600, '');

  // 6. The dock's per-open cost: fn_uiLabels sets every text and tooltip of
  //    display 313 from fn_uiStrings (generated) on each non-auto layout: open,
  //    width, collapse, language. Each row is a cached tr hit and a ctrlSetText.
  //    175 rows measured on 2026-12-09. The old fn_menuLocalize budget read a
  //    file that no longer exists.
  const uiStr = read('addon/functions/fn_uiStrings.sqf');
  const dockAt = uiStr.indexOf('_w isEqualTo 313)');
  const dockEnd = uiStr.indexOf('if (_w isEqualTo', dockAt + 10);
  const dockRows = dockAt < 0 ? 0 : (uiStr.slice(dockAt, dockEnd < 0 ? undefined : dockEnd).match(/^\s+\[\d{6},/gm) || []).length;
  need('fn_uiStrings has the dock (display 313) rows', dockRows > 0);
  budget('dock: labels set per open', dockRows, 250, '');
  // The RscButton dialog and the 8 x 5 colour picker left with the old panels;
  // their counts read 0 against any limit, so they are gone from here.
  const literalIdc = (cfg.match(/idc\s*=\s*\d+\s*[+]/g) || []).length;
  budget('config: idc computed from a variable', literalIdc, 0, '');

  // 7. Frame-time safety of the Eden-side pipeline (read out of the source, not
  //    measured: the engine is the only thing that can time SQF; the timing
  //    lines it writes are "[EEM-PERF]", see fn_perfNote.sqf and docs/dev/testing.md).
  //    - inbound apply must be time-budgeted and leave the rest for the next frame
  //    - the capture timing must be reported
  //    - the capture debounce must widen with the measured diff cost
  const drain = read('addon/functions/fn_drainInbox.sqf').replace(/\/\/.*$/gm, '');
  need('drainInbox: time-budgeted apply loop', /EEM_drainBudgetSec/.test(drain) && /diag_tickTime - _t0/.test(drain));
  need('drainInbox: reports [EEM-PERF] apply', /perfNote/.test(drain));
  const capt = read('addon/functions/fn_captureTick.sqf').replace(/\/\/.*$/gm, '');
  need('captureTick: reports [EEM-PERF] capture', /perfNote/.test(capt));
  need('captureTick: adaptive debounce', /EEM_perfDiffLast/.test(capt));
  const budgetMs = /EEM_drainBudgetSec", ([0-9.]+)/.exec(drain);
  budget('drainInbox: default apply budget (ms/frame)', budgetMs ? Number(budgetMs[1]) * 1000 : 999, 16, ' ms');
  // The Tools-menu budget (no entry bypassing fn_menuOpen) matched a menu that is
  // gone: the EEM menu dispatches through fn_dockAct, and tools/check_dialog.cjs
  // fails on any entry that does not.
  console.log('');
}

console.log('='.repeat(72));
if (budgetFail.length) {
  failed = 1;
  console.log(`  ${budgetFail.length} BUDGET(S) EXCEEDED:`);
  for (const b of budgetFail) console.log('    ' + b);
  console.log('='.repeat(72) + '\n');
  process.exit(1);
}
console.log('  all budgets within their limit');
console.log('='.repeat(72) + '\n');
