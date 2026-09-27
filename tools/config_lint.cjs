// Brace balance check for addon/config.cpp.
//
// WHY THIS EXISTS
// An unbalanced brace in the Arma config does not produce a useful message. The
// real run on 2026-09-27 reported:
//
//   ErrorMessage: File eem\config.cpp, line 828:
//   /RscDisplayEEM/Controls/EEM_Pass/EEM_HostTopic/EEM_VisPublic/EEM_MaxPlayers/:
//   Missing '}'
//
// which names a nesting path rather than the line that is actually wrong, and
// the stray brace was twenty lines earlier. The whole addon then fails to load,
// so there is no dialog, no SQF, and no autotest: the failure looks like a
// broken mod, not a typo.
//
// The same failure killed a run a second time when a control was replaced and
// its old closing brace left behind. Two real occurrences, so it gets a check.
//
// It counts braces in the RscDisplayEEM block only, with comments stripped, and
// refuses to guess: a non-zero final depth is an error, and so is going
// negative.
//
// Run: node tools/config_lint.cjs

const fs = require('node:fs');
const path = require('node:path');

const file = path.join('addon', 'config.cpp');
const raw = fs.readFileSync(file, 'utf8');
const start = raw.indexOf('class RscDisplayEEM');
if (start < 0) { console.error('RscDisplayEEM not found'); process.exit(1); }

// Braces inside a line comment or a string are not structure.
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

// A forward declaration may appear ONCE. `class RscText;` declared twice makes
// the parser fail with ".RscText: Member already defined" and the whole addon
// stops loading, with the error only visible in the RPT. It happened twice
// here (once by hand, once by regenerating the dialog), so it is checked.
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

// Square brackets, which the brace pass above cannot see. An unbalanced "[" in
// config.cpp produces
//     Config: '[' encountered instead of '{'
// which is how the parser says it lost track of a class body. The brace check
// stayed at 0 while this was wrong, so counting brackets is not optional.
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

console.log(`config_lint: RscDisplayEEM block, ${lines.length} lines, ${decls.size} forward declarations, brackets balanced=${brackets === 0}, min depth ${minDepth}, final depth ${depth}, ${bad} error(s)`);
process.exit(bad === 0 ? 0 : 1);
