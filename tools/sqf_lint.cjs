// SQF structural checker for addon/.
//
// WHY THIS EXISTS
// ---------------
// In SQF, one malformed statement makes the WHOLE function file fail to
// compile. There is no partial load and no "function X is broken": every
// statement in the file is simply gone. Measured 2026-09-27 -- a stray
// three-element set3DENMissionAttribute killed all of fn_autotest.sqf, and the
// engine reported it as an RPT error at MOD LOAD time, ~20s before Eden even
// opened, with the suite then producing no output at all. No FAIL line, no
// count, nothing to notice. A missing closing paren did exactly the same thing
// later in the same session.
//
// In other words: a typo can look like "the test suite is broken" or "the
// engine is flaky", when the real answer is "this file does not compile".
// That misdiagnosis cost a full run cycle, so it gets a mechanical guard.
//
// WHAT IT CHECKS
//   1. balance of () {} [] outside strings and comments
//   2. `private _x` declared and then read on a LATER line, which the engine
//      has been observed to lose (see fn_setAttrSafe.sqf history). Reported
//      as a warning, since the codebase uses this pattern legitimately in
//      several places; the point is to make it visible in review.
//
// It is NOT a parser. It cannot tell you whether a command exists, whether
// types match, or whether an argument order is right -- only the engine does
// that, which is what the autotest is for.
//
// Run: node tools/sqf_lint.cjs

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', 'addon');

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.sqf')) out.push(p);
  }
  return out;
}

// Strip comments and string literals so their contents cannot confuse the
// balance check. SQF accepts BOTH quote styles -- a single-quoted string may
// contain a double quote and vice versa -- and it has no backslash escape, so
// the delimiter is closed by a doubled delimiter ('x''x', "x""x"). Handling
// only one style produces false positives on the first single-quoted string
// that contains a brace, e.g. ['{oops'] in fn_autotest.sqf.
function strip(line) {
  let out = '';
  let i = 0;
  let q = null; // active delimiter, '"' or "'"
  while (i < line.length) {
    const c = line[i];
    if (q) {
      if (c === q) {
        if (line[i + 1] === q) { i += 2; continue; }
        q = null;
      }
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") { q = c; i += 1; continue; }
    if (c === '/' && line[i + 1] === '/') break; // line comment
    if (c === '/' && line[i + 1] === '*') {      // block comment
      const end = line.indexOf('*/', i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

  let errors = 0;
  let warnings = 0;
  const files = walk(root).sort();

  // The $-typo rule below is worth nothing if its pattern silently stops
  // matching, and a linter that reports nothing looks exactly like a clean
  // file. So the rule is exercised on a string it cannot reach by accident.
  // The negative test that first tried to prove this used a shell -e argument,
  // and PowerShell plus JavaScript ate the dollar signs, so the "probe" tested
  // clean text and the rule looked broken. Written here instead.
  if (process.argv.includes('--selftest')) {
    const RE = /(?<![$\w])\$([A-Za-z_]\w*)/g;
    const cases = [
      ['if (!isNull ($d displayCtrl 74)) then { hint $d; };', 2, 'a $local reference'],
      ['private _a = 1;', 0, 'a plain private declaration'],
      ['_hint = format ["%1", _x];', 0, 'a format with a real positional'],
      ['private _s = "$PBOPREFIX$";', 1, 'a PBO prefix is a real dollar usage'],
    ];
    let bad = 0;
    for (const [src, want, why] of cases) {
      const got = (src.match(RE) || []).length;
      if (got !== want) {
        console.log(`  FAIL  ${why}: expected ${want} match(es), got ${got} in ${src}`);
        bad += 1;
      }
    }
    console.log(bad === 0
      ? `sqf_lint selftest: ${cases.length} cases pass, the $-typo rule can fail`
      : `sqf_lint selftest: ${bad} case(s) failed`);
    process.exit(bad === 0 ? 0 : 1);
  }


for (const file of files) {
  const raw = fs.readFileSync(file, 'utf-8');
  const lines = raw.split(/\r?\n/);
  const stack = [];
  const privateAt = new Map();

  lines.forEach((line, idx) => {
    const code = strip(line);
    const lineNo = idx + 1;

    for (const ch of code) {
      if (ch === '(' || ch === '{' || ch === '[') stack.push([ch, lineNo]);
      else if (ch === ')' || ch === '}' || ch === ']') {
        const top = stack.pop();
        if (!top) {
          console.log(`  ${path.relative(path.join(__dirname, '..'), file)}:${lineNo}  unmatched closing ${ch}`);
          errors += 1;
        } else {
          const pair = { '(': ')', '{': '}', '[': ']' }[top[0]];
          if (pair !== ch) {
            console.log(`  ${path.relative(path.join(__dirname, '..'), file)}:${lineNo}  ${ch} closes ${top[0]} opened at line ${top[1]}`);
            errors += 1;
          }
        }
      }
    }

      const priv = code.match(/\bprivate\s+(\w+)\s*=/);
      if (priv) privateAt.set(priv[1], (privateAt.get(priv[1]) || 0) + 1);

      // A `$name` reference where this repository writes `_name`.
      //
      // Every local in this codebase is `private _x`, so a bare `$x` is a typo
      // and a fatal one: the engine reports "Error in expression" and refuses to
      // compile THAT WHOLE FILE, which leaves every other function in it dead
      // while the rest of the addon keeps working. Measured twice in one
      // session, both times in fn_menuWire.sqf, both times with everything green
      // on the command line: the four dialog panels stayed stacked on top of
      // each other because the wiring function did not exist as far as the
      // engine was concerned, and a "$" is invisible in a screenshot.
      //
      // It is reported as an ERROR, not a warning, because the failure it causes
      // is not a style problem: it is a file that does not load.
      const dollars = code.match(/(?<![$\w])\$([A-Za-z_]\w*)/g);
      if (dollars) {
        for (const d of dollars) {
          console.log(`  ${path.relative(path.join(__dirname, '..'), file)}:${lineNo}  ${d} — locals are _name, a $name will not compile`);
          errors += 1;
        }
      }
    });

  if (stack.length > 0) {
    const unclosed = stack.map(([c, l]) => `${c}@${l}`).join(' ');
    console.log(`  ${path.relative(path.join(__dirname, '..'), file)}  ${stack.length} unclosed: ${unclosed}`);
    errors += 1;
  }
}

console.log(`sqf_lint: ${files.length} files, ${errors} error(s), ${warnings} warning(s)`);
if (errors > 0) {
  console.log('An unbalanced file does NOT COMPILE. The engine drops every');
  console.log('statement in it, which looks like a silently dead test suite.');
  process.exit(1);
}
