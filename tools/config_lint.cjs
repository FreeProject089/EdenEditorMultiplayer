// Brace, bracket and declaration checks for addon/config.cpp. The engine reports a
// nesting path, not the faulty line, and refuses the whole addon (AGENTS.md §4.10, §4.19).
// Run: node tools/config_lint.cjs from the repository root (the path is relative).
// tools/check.bat runs it. Run it by hand after tools/gen_dock.cjs rewrites config.cpp.

const fs = require('node:fs');
const path = require('node:path');

const file = path.join('addon', 'config.cpp');
const raw = fs.readFileSync(file, 'utf8');
// "the RscDisplayEEM block" is a prefix match: the web window of that name is gone, so the block
// starts at the first RscDisplayEEM* dialog and runs to the end of the file. The whole-file
// pass below covers everything before it, the dock included.
const start = raw.indexOf('class RscDisplayEEM');
if (start < 0) { console.error('RscDisplayEEM not found'); process.exit(1); }

// Braces inside a line comment or a string are not structure.
// This pass treats a backslash as a string escape, which config does not do (the whole-file
// pass below has it right). Harmless while no string in the block contains a backslash-quote,
// which is the case today; if one ever appears, align this regex with the one below first.
const body = raw.slice(start)
  .replace(/\/\/[^\n]*/g, '')
  .replace(/"(?:[^"\\]|\\.)*"/g, '""');

let depth = 0;
let bad = 0;
let minDepth = 0;
const lines = body.split('\n');

lines.forEach((line, idx) => {
  const before = depth;
  for (const ch of line) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
  }
  if (depth < minDepth) minDepth = depth;
  if (depth < 0) {
    console.error(`  config.cpp:${idx + 1}  closes more than it opens: ${line.trim().slice(0, 60)}`);
    bad += 1;
  }
  void before;
});

// The whole file too: a stray `};` outside the dialog gives "Config : some input
// after EndOfFile" (AGENTS.md §4.19). Config strings end at the first undoubled quote.
{
  const whole = raw
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '')
    .replace(/"(?:[^"\n]|"")*"/g, '""');
  let d = 0;
  whole.split('\n').forEach((line, idx) => {
    for (const ch of line) {
      if (ch === '{') d += 1;
      else if (ch === '}') d -= 1;
    }
    if (d < 0) {
      console.error(`  config.cpp:${idx + 1}  top level closes more than it opens: ${raw.split('\n')[idx].trim().slice(0, 60)}`);
      bad += 1;
      d = 0;
    }
  });
  if (d !== 0) {
    console.error(`  config.cpp ends at depth ${d}, expected 0`);
    bad += 1;
  }
}

if (depth !== 0) {
  console.error(`  RscDisplayEEM block ends at depth ${depth}, expected 0`);
  console.error('  An unbalanced brace makes the whole addon fail to load, and the');
  console.error('  engine names a nesting path instead of the offending line.');
  bad += 1;
}

// Each control class must open and close; report the ones still open so the
// message points at a class name rather than a brace count.
if (depth > 0) {
  const open = [];
  let d = 0;
  for (const line of lines) {
    for (const ch of line) {
      if (ch === '{') { d += 1; const n = line.match(/class\s+(\w+)/); if (n && d > 1) open.push(n[1]); }
      else if (ch === '}') d -= 1;
    }
  }
  console.error(`  still unclosed (innermost last): ${open.slice(-6).join(' > ')}`);
}

// A forward declaration may appear once: a second `class RscText;` gives
// ".RscText: Member already defined" and the addon does not load.
const decls = new Map();
for (const m of raw.matchAll(/^\s*class\s+(\w+)\s*;/gm)) {
  const name = m[1];
  decls.set(name, (decls.get(name) || 0) + 1);
}
for (const [name, n] of decls) {
  if (n > 1) {
    console.error(`  class ${name} is forward-declared ${n} times: the addon will NOT load`);
    bad += 1;
  }
}

// Square brackets, which the brace pass cannot see. An unbalanced "[" gives
// "Config: '[' encountered instead of '{'" with the braces still balanced.
let brackets = 0;
let bracketOpen = 0;
for (let i = 0; i < lines.length; i += 1) {
  for (const ch of lines[i]) {
    if (ch === '[') { brackets += 1; bracketOpen = i + 1; }
    else if (ch === ']') {
      brackets -= 1;
      if (brackets < 0) {
        console.error(`  config.cpp:${i + 1}  unmatched "]": the parser reports this as "'[' encountered instead of '{'"`);
        bad += 1;
        brackets = 0;
      }
    }
  }
}
if (brackets > 0) {
  console.error(`  ${brackets} unclosed "[" (first opened at line ${bracketOpen}): the addon will NOT load`);
  bad += 1;
}

// An `idc = N + something` is always a bug: a config has no variables, so a
// generator loop variable copied into it gives every class the same id.
const computedIdc = /^\s*idc\s*=\s*[^;]*[+*\/%-]\s*[A-Za-z_]\w*\s*;/m;
if (computedIdc.test(raw)) {
  const at = raw.slice(0, raw.search(computedIdc)).split('\n').length;
  console.error(
    `config.cpp:772  idc is computed from a variable around line ${at} of the block.\n` +
    '  An Arma config has no loop variable: every occurrence resolves to the\n' +
    '  same id and the other controls are never created. Emit one literal idc\n' +
    '  per class and let the generator do the looping.'
  );
  bad++;
}

console.log(`config_lint: RscDisplayEEM block, ${lines.length} lines, ${decls.size} forward declarations, brackets balanced=${brackets === 0}, min depth ${minDepth}, final depth ${depth}, ${bad} error(s)`);
process.exit(bad === 0 ? 0 : 1);
