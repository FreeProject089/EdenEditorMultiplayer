'use strict';
// Launch Arma 3 in test mode, tail the newest RPT until the autotest reports
// `DONE pass=`, print the verdict, exit 0 or non-zero. Used by tools\test_game.bat.
//
//   node tools/rpt_wait.cjs --exe "<arma3_x64.exe>" [options]
//
//   --exe <path>          Arma executable to launch (omit with --no-launch)
//   --mod <name>          mod folder passed as -mod= (default @EEM-TEST)
//   --arg <flag>          extra launch argument, repeatable
//   --rpt-dir <dir>       where RPTs are written (default %LOCALAPPDATA%\Arma 3,
//                         or the --profiles dir when given)
//   --profiles <dir>      isolate the run: -profiles=<dir> and read the RPT there
//   --timeout <seconds>   give up after this long (default 900)
//   --no-launch           do not start Arma: wait for a run YOU started
//   --keep-open           leave the game running afterwards
//   --dry-run             print the command line and exit 0, launch nothing
//   --allow-errors        do not fail on script errors found in the RPT
//   --verbose             echo [EEM-AT] lines while waiting
//
// EXIT CODES
//   0  DONE line found, fail=0, and no script error in the RPT
//   1  DONE line found with fail>0, or with engine script errors
//   2  timeout: no DONE line (the world never opened, or the autotest did not arm)
//   3  Arma exited before printing DONE (crash, or a compile error killed the file)
//   4  usage / environment error
//
// WHY THE RPT AND NOT THE WINDOW
// The autotest writes its verdict with diag_log; the RPT is the only channel that
// survives a focus steal (Discord, a browser) and a headless session. AGENTS.md
// 6c: "DONE pass=... n'apparait que sur un run complet"; without it the only
// thing proven is that the addon loads.
//
// WHY ERRORS FAIL THE RUN
// AGENTS.md: a DONE line WITHOUT an engine error is the only valid "it works".
// A run can print DONE pass=31 fail=0 while an XML/expression error scrolls past
// (that is exactly how a stale PBO passed once), so the RPT is scanned too.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

function parseArgs(argv) {
  const o = { args: [], timeout: 900, mod: '@EEM-TEST' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--exe') o.exe = next();
    else if (a === '--mod') o.mod = next();
    else if (a === '--arg') o.args.push(next());
    else if (a === '--rpt-dir') o.rptDir = next();
    else if (a === '--profiles') o.profiles = next();
    else if (a === '--timeout') o.timeout = Number(next());
    else if (a === '--no-launch') o.noLaunch = true;
    else if (a === '--keep-open') o.keepOpen = true;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--allow-errors') o.allowErrors = true;
    else if (a === '--verbose') o.verbose = true;
    else { console.error('rpt_wait: unknown option ' + a); process.exit(4); }
  }
  return o;
}

/** Launch flags. -editor goes straight into 3DEN (no menu, island or world
 *  composition screens: nothing to click). -world=empty makes that load fast.
 *  -noLogs is deliberately NOT here: without it there is no RPT to read. */
function launchArgs(o) {
  const a = [`-mod=${o.mod}`, '-noSplash', '-skipIntro', '-world=empty', '-editor', '-noPause', '-noPauseAudio', '-window', '-showScriptErrors'];
  if (o.profiles) a.push(`-profiles=${o.profiles}`, '-name=eemtest');
  return a.concat(o.args);
}

function defaultRptDir(o) {
  if (o.rptDir) return o.rptDir;
  if (o.profiles) return o.profiles;
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'Arma 3');
}

/** Newest .rpt in dir whose mtime is at or after `since`. */
function newestRpt(dir, since) {
  let best = null;
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return null; }
  for (const n of names) {
    if (!/\.rpt$/i.test(n)) continue;
    const p = path.join(dir, n);
    let st; try { st = fs.statSync(p); } catch (_) { continue; }
    if (st.mtimeMs < since) continue;
    if (!best || st.mtimeMs > best.mtimeMs) best = { path: p, mtimeMs: st.mtimeMs };
  }
  return best;
}

const DONE_RE = /DONE\s+pass=(\d+)\s+fail=(\d+)\s+skip=(\d+)(?:\s+failed=(\[[^\]]*\]))?/;
// Engine-side script failures. "Error in expression" and "Undefined variable" are
// the two that AGENTS.md 4.15 / 4.7 say mean a file did not load or did not run.
const ERR_RE = /(Error in expression|Error Undefined variable|Error Type |Error Zero divisor|Error Missing|XML parsing error|Error position:|Error Generic error|Error Foreign error)/;

/** Pure: judge an RPT text. Exported for the self-test. */
function judge(text) {
  const done = DONE_RE.exec(text);
  const errors = [];
  for (const line of text.split(/\r?\n/)) if (ERR_RE.test(line)) errors.push(line.trim());
  return {
    done: done ? { pass: Number(done[1]), fail: Number(done[2]), skip: Number(done[3]), failed: done[4] || '[]', line: done[0] } : null,
    errors
  };
}

function killGame(pid) {
  if (!pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else { try { process.kill(pid); } catch (_) { /* already gone */ } }
}

const alive = (pid) => { if (!pid) return true; try { process.kill(pid, 0); return true; } catch (_) { return false; } };

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const args = launchArgs(o);
  if (o.dryRun) {
    console.log('would run: ' + (o.exe ? `"${o.exe}"` : '<no --exe>') + ' ' + args.join(' '));
    console.log('would read RPT from: ' + defaultRptDir(o));
    return 0;
  }
  if (!o.noLaunch && (!o.exe || !fs.existsSync(o.exe))) { console.error('rpt_wait: --exe missing or not found: ' + o.exe); return 4; }
  if (o.profiles) fs.mkdirSync(o.profiles, { recursive: true });

  const dir = defaultRptDir(o);
  const since = Date.now() - 1000;
  let pid = 0;
  if (!o.noLaunch) {
    console.log('launching: ' + path.basename(o.exe) + ' ' + args.join(' '));
    const child = spawn(o.exe, args, { cwd: path.dirname(o.exe), detached: true, stdio: 'ignore' });
    child.on('error', (e) => { console.error('rpt_wait: could not start Arma: ' + e.message); });
    child.unref();
    pid = child.pid || 0;
  } else {
    console.log('waiting for a run you started (no launch); RPT dir: ' + dir);
  }

  const deadline = Date.now() + o.timeout * 1000;
  let file = null; let offset = 0; let text = '';
  let printed = 0;
  let exitedAt = 0;
  for (;;) {
    const rpt = newestRpt(dir, since);
    if (rpt && (!file || rpt.path !== file)) { file = rpt.path; offset = 0; text = ''; console.log('reading: ' + file); }
    if (file) {
      let buf = Buffer.alloc(0);
      try { const fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size; if (size > offset) { buf = Buffer.alloc(size - offset); fs.readSync(fd, buf, 0, buf.length, offset); offset = size; } fs.closeSync(fd); } catch (_) { /* being written */ }
      if (buf.length) {
        text += buf.toString('utf8');
        if (o.verbose) { const lines = text.split(/\r?\n/).filter((l) => l.includes('[EEM-AT]')); for (; printed < lines.length; printed += 1) console.log('  ' + lines[printed]); }
      }
      const v = judge(text);
      if (v.done) {
        console.log('\n' + v.done.line);
        if (v.errors.length) { console.log(`\n${v.errors.length} engine script error line(s) in the RPT (first 8):`); for (const e of v.errors.slice(0, 8)) console.log('  ' + e); }
        if (!o.keepOpen && pid) killGame(pid);
        if (v.done.fail > 0) { console.log(`\nFAIL: ${v.done.fail} autotest check(s) failed ${v.done.failed}`); return 1; }
        if (v.errors.length && !o.allowErrors) { console.log('\nFAIL: DONE was printed but the RPT contains engine errors (a DONE line without errors is the only valid "works")'); return 1; }
        console.log(`\nOK: pass=${v.done.pass} fail=0 skip=${v.done.skip}, ${v.errors.length} engine error(s)`);
        return 0;
      }
    }
    if (pid && !alive(pid)) {
      // The process is gone. Give the RPT one more read cycle (flush) before judging.
      if (!exitedAt) exitedAt = Date.now();
      else if (Date.now() - exitedAt > 3000) {
        console.log('\nArma exited before the autotest printed DONE.');
        if (file) console.log('last RPT lines:\n  ' + text.split(/\r?\n/).slice(-8).join('\n  '));
        else console.log('no RPT was written under ' + dir);
        return 3;
      }
    }
    if (Date.now() > deadline) {
      console.log(`\nTIMEOUT after ${o.timeout}s: no "DONE pass=" line. ${file ? 'RPT: ' + file : 'No RPT appeared under ' + dir + '.'}`);
      console.log('The world probably never opened (Eden did not start) or the autotest did not arm: only the @EEM-TEST build arms it (tools\\build.bat --test).');
      if (!o.keepOpen && pid) killGame(pid);
      return 2;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

if (require.main === module) main().then((c) => process.exit(c), (e) => { console.error(e); process.exit(4); });

module.exports = { judge, launchArgs, newestRpt, parseArgs };
