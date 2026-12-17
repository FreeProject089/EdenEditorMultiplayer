'use strict';
// Keeps tools/ from rotting: node tools/dev.test.cjs   (`tools\dev.bat check` runs it)
//
//  1. every file the table of tools/dev.cjs names exists;
//  2. every runnable file directly in tools/ is a command or is in NOT_A_COMMAND, with a reason, and not both;
//  3. every flag a command documents appears in its tool's source (the same rule docs_check applies to the docs),
//     so an argument list cannot outlive the option it describes;
//  4. every command has both languages and a known runner, and ids are unique;
//  5. tools/README.md and tools/README.fr.md hold exactly what `node tools/dev.cjs readme` would write;
//  6. dev itself: an unknown command exits non-zero with a suggestion, extra arguments reach the tool untouched,
//     and --help after a command shows help instead of running it.
// Point 2 is the one that matters: add a tool without documenting it and this fails, naming the file.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const dev = require('./dev.cjs');

const ROOT = path.resolve(__dirname, '..');
let n = 0;
const failures = [];
const ok = (c, m) => { n++; if (!c) failures.push(m); };

// 1. files
for (const c of dev.COMMANDS) {
  if (dev.runnerOf(c) === 'python-m') continue; // a Python module (mkdocs), not a file
  // tests/node_modules is installed by `cd tests && npm ci`, not committed.
  if (c.f.startsWith('tests/node_modules/') && !fs.existsSync(path.join(ROOT, 'tests', 'node_modules'))) continue;
  ok(fs.existsSync(path.join(ROOT, c.f)), c.id + ': ' + c.f + ' does not exist');
}

// 2. every runnable tool is accounted for
const named = new Set(dev.COMMANDS.filter((c) => c.f.startsWith('tools/') && !c.f.slice(6).includes('/')).map((c) => c.f.slice(6)));
for (const f of fs.readdirSync(__dirname)) {
  if (!dev.RUNNABLE.test(f) || !fs.statSync(path.join(__dirname, f)).isFile()) continue;
  if (f === 'dev.test.cjs') { ok(named.has(f), 'dev.test.cjs must be a command (check dev)'); continue; }
  const inTable = named.has(f), excused = Object.prototype.hasOwnProperty.call(dev.NOT_A_COMMAND, f);
  ok(inTable || excused, 'tools/' + f + ' is neither a command in tools/dev.cjs (COMMANDS) nor in NOT_A_COMMAND: add a row (and run node tools/dev.cjs readme)');
  ok(!(inTable && excused), 'tools/' + f + ' is both a command and in NOT_A_COMMAND');
}
for (const [f, why] of Object.entries(dev.NOT_A_COMMAND)) {
  ok(fs.existsSync(path.join(__dirname, f)), 'NOT_A_COMMAND names tools/' + f + ', which does not exist');
  ok(typeof why === 'string' && why.length > 10, 'NOT_A_COMMAND ' + f + ': say why it is not a command');
}

// 3. documented flags exist in the tool
for (const c of dev.COMMANDS) {
  if (dev.runnerOf(c) === 'python-m' || !fs.existsSync(path.join(ROOT, c.f))) continue;
  const src = fs.readFileSync(path.join(ROOT, c.f), 'utf8');
  for (const [arg] of c.args || []) {
    for (const flag of arg.match(/(^|[\s/])-{1,2}[A-Za-z][\w-]*/g) || []) {
      const f = flag.trim().replace(/^\//, '');
      if (f.startsWith('--skip-') && c.f.endsWith('build_release.cjs')) continue; // parsed by a --skip-<step> pattern
      const want = /\.ps1$/.test(c.f) && /^-[A-Z]/.test(f) ? '$' + f.slice(1) : f; // PowerShell parameters are $Name
      ok(src.includes(want), c.id + ': documents ' + f + ', which ' + c.f + ' does not contain');
    }
  }
  // A variable counts when the tool, or a file it requires or starts (followed transitively), reads it.
  const reach = reachable(c.f);
  for (const [v] of c.env || []) {
    if (v === 'LOCALAPPDATA') continue;
    ok(reach.some((t) => t.includes(v)), c.id + ': documents the variable ' + v + ', which neither ' + c.f + ' nor any file it requires or runs reads');
  }
}

/** Texts of a tool and of every tools/ file it requires, imports or starts, transitively. */
function reachable(rel) {
  const seen = new Set(), out = [];
  (function visit(file) {
    if (seen.has(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return;
    seen.add(file);
    const text = fs.readFileSync(file, 'utf8');
    out.push(text);
    const dir = path.dirname(file);
    for (const m of text.matchAll(/require\(['"](\.{1,2}\/[^'"]+)['"]\)|from ['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const p = path.resolve(dir, m[1] || m[2]);
      visit(fs.existsSync(p) ? p : p + '.cjs');
    }
    for (const m of text.matchAll(/^\s*import ([\w, ]+)$/gm)) for (const name of m[1].split(',')) visit(path.join(dir, name.trim() + '.py'));
    // Started, not required: path.join(..., 'tools', 'x.cjs') in JS and Python, tools\x.cjs in a batch file.
    for (const m of text.matchAll(/join\([^)\n]*?['"]([\w-]+\.(?:cjs|mjs|py))['"]/g)) visit(path.join(__dirname, m[1]));
    if (/\.bat$/i.test(file)) for (const m of text.matchAll(/^\s*(?:call )?(?:node|python) tools\\([\w-]+\.(?:cjs|mjs|py))/gim)) visit(path.join(__dirname, m[1]));
  })(path.join(ROOT, rel));
  return out;
}

// 4. shape
const ids = new Set();
const groups = new Set(dev.GROUPS.map((g) => g[0]));
for (const c of dev.COMMANDS) {
  ok(!ids.has(c.id), 'duplicate command ' + c.id); ids.add(c.id);
  ok(groups.has(c.id.split(' ')[0]) && c.id.split(' ').length === 2, c.id + ': must be "<group> <name>" with a known group');
  ok(Array.isArray(c.s) && c.s.length === 2 && c.s.every(Boolean), c.id + ': s needs [en, fr]');
  ok(Array.isArray(c.d) && c.d.length === 2 && c.d.every(Boolean), c.id + ': d needs [en, fr]');
  for (const a of (c.args || []).concat(c.env || [])) ok(a.length === 3 && a.every(Boolean), c.id + ': argument/variable ' + a[0] + ' needs [name, en, fr]');
  for (const k of c.needs || []) ok(dev.NEEDS[k], c.id + ': unknown need ' + k);
  ok(['node', 'node-test', 'python', 'python-m', 'cmd', 'powershell'].includes(dev.runnerOf(c)), c.id + ': unknown runner');
}

// 5. READMEs
for (const s of dev.readmeState()) ok(s.ok, path.relative(ROOT, s.file) + ' is ' + s.why + ': run node tools/dev.cjs readme');

// 6. behaviour
const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, 'dev.cjs')].concat(a), { cwd: ROOT, encoding: 'utf8' });
const bad = run('chek');
ok(bad.status !== 0, 'an unknown command must exit non-zero (got ' + bad.status + ')');
ok(/Did you mean: check/.test(bad.stderr), 'an unknown command must suggest the closest one (got ' + JSON.stringify(bad.stderr) + ')');
ok(run('gen', 'nope').status !== 0, 'an unknown command inside a known group must exit non-zero');
const pass = run('--print', 'gen', 'dock', '--check', '--odd value');
ok(pass.status === 0 && pass.stdout.includes('> node tools/gen_dock.cjs --check "--odd value"'), 'arguments must reach the tool untouched (got ' + JSON.stringify(pass.stdout) + ')');
const help = run('check', 'encoding', '--help');
ok(help.status === 0 && help.stdout.includes('tools/check_encoding.cjs') && !help.stdout.includes('check_encoding:'), '--help after a command must print its help and run nothing');
const all = run('--print', 'check');
ok(all.status === 0 && dev.COMMANDS.filter((c) => c.check && !c.slow).every((c) => all.stdout.includes(': ' + c.id + '\n')), '`check` must run every non-slow check');

if (failures.length) {
  for (const f of failures) console.error('FAIL  ' + f);
  console.error('dev.test: ' + failures.length + ' of ' + n + ' checks failed');
  process.exit(1);
}
assert.ok(n > 100);
console.log('dev.test: ' + n + ' checks passed (' + dev.COMMANDS.length + ' commands)');
