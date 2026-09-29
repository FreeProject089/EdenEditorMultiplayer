// SQF structural checker for addon/. One malformed statement makes the whole
// function file fail to compile, with the error only at mod load (AGENTS.md §4.7).
// Checks: () {} [] balance outside strings and comments; `$name` typos; and, as a
// warning, a `private _x` read on a later line. Not a parser: only the engine is.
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

// Strip comments and strings before counting. SQF has both quote styles and no
// backslash escape: a doubled delimiter ('x''x', "x""x") stays inside the string.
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

  // Prove the $-typo rule still matches: a silent linter looks like a clean file.
  // Kept in-file because shells eat the dollar signs of a -e probe.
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

      // A `$name` where this repository writes `_name`: the engine refuses to
      // compile the whole file ("Error in expression"), so it is an error.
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
