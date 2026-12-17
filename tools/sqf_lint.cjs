// SQF structural checker for addon/ and the official addons in addons/. One malformed statement makes the whole
// function file fail to compile, with the error only at mod load (AGENTS.md §4.7).
// Checks: () {} [] balance outside strings and comments; `$name` typos; one autotest id used in
// two files under addon/functions/at; a [["text", n]] call to a function that takes a string.
// Not a parser: only the engine is.
// The `private _x` warning is not written yet: privateAt is counted and never read, so the
// warning count in the summary is always 0.
// Run: node tools/sqf_lint.cjs [--selftest]. tools/check.bat runs it.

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

// Autotest case ids ("AT12b.name" passed to EEM_fnc_atCheck): one id belongs to one file. Two files
// using the same id make the DONE line and the index in docs/dev/testing.md ambiguous (a run
// once had AT280-AT289 in two files). The same id twice in one file is an if / else pair.
function atIdClashes(texts) {
  const where = new Map();
  for (const [file, text] of Object.entries(texts)) {
    for (const m of text.matchAll(/"(AT\d+[a-z]?)\.\w+"/g)) {
      if (!where.has(m[1])) where.set(m[1], new Set());
      where.get(m[1]).add(file);
    }
  }
  return [...where].filter(([, f]) => f.size > 1).map(([id, f]) => `${id} is used in ${[...f].sort().join(' and ')}`);
}

// A whole argument list wrapped once more: [["text", 1]] call EEM_fnc_menuSay hands the function
// one array where its params wants a string. params refuses the type, the text falls back to "",
// and the message never shows, with only a type error in the RPT (init3DEN's "mission changed
// in session" warning did exactly that). Flagged when the callee's first params entry is typed [""].
function nestedStringArgs(texts) {
  const takesString = new Set();
  for (const [file, text] of Object.entries(texts)) {
    const m = /(?:^|\/)fn_(\w+)\.sqf$/.exec(file);
    if (m && /params\s*\[\s*\[\s*"_\w+"\s*,[^\]]*,\s*\[\s*""\s*\]\s*\]/.test(text)) takesString.add(m[1]);
  }
  const out = [];
  for (const [file, text] of Object.entries(texts)) {
    text.split(/\r?\n/).forEach((line, i) => {
      for (const c of line.matchAll(/\[\s*\[\s*"(?:[^"]|"")*"\s*(?:,[^\[\]]*)?\]\s*\]\s*call\s+EEM_fnc_(\w+)/g)) {
        if (takesString.has(c[1])) out.push(`${file}:${i + 1}  [[...]] call EEM_fnc_${c[1]}: one array where it takes a string, the call shows nothing`);
      }
    });
  }
  return out;
}

  let errors = 0;
  let warnings = 0;
  const addonsRoot = path.join(__dirname, '..', 'addons');
  const files = walk(root).concat(fs.existsSync(addonsRoot) ? walk(addonsRoot) : []).sort();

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
    const idCases = [
      [{ 'fn_a.sqf': '["AT5a.one", true, ""] call EEM_fnc_atCheck;', 'fn_b.sqf': '["AT5a.two", true, ""] call EEM_fnc_atCheck;' }, 1, 'one id in two files'],
      [{ 'fn_a.sqf': 'if (x) then { ["AT5a.one", true, ""] call EEM_fnc_atCheck; } else { ["AT5a.one", false, "", "why"] call EEM_fnc_atCheck; };' }, 0, 'an if / else pair in one file'],
      [{ 'fn_a.sqf': '["AT5.one", true, ""] call EEM_fnc_atCheck;', 'fn_b.sqf': '["AT5a.two", true, ""] call EEM_fnc_atCheck;' }, 0, 'AT5 and AT5a are two ids'],
    ];
    for (const [texts, want, why] of idCases) {
      const got = atIdClashes(texts).length;
      if (got !== want) {
        console.log(`  FAIL  ${why}: expected ${want} clash(es), got ${got}`);
        bad += 1;
      }
    }
    const say = 'params [["_text", "", [""]], ["_type", 0, [0]]];';
    const nestCases = [
      [{ 'fn_menuSay.sqf': say, 'init.sqf': '[["mission changed", 1]] call EEM_fnc_menuSay;' }, 1, 'a string argument wrapped twice'],
      [{ 'fn_menuSay.sqf': say, 'init.sqf': '[(["dock.next.x"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;' }, 0, 'the fixed form'],
      [{ 'fn_take.sqf': 'params [["_rows", [], [[]]]];', 'init.sqf': '[["a", 1]] call EEM_fnc_take;' }, 0, 'a callee that takes an array'],
    ];
    for (const [texts, want, why] of nestCases) {
      const got = nestedStringArgs(texts).length;
      if (got !== want) {
        console.log(`  FAIL  ${why}: expected ${want} finding(s), got ${got}`);
        bad += 1;
      }
    }
    console.log(bad === 0
      ? `sqf_lint selftest: ${cases.length + idCases.length + nestCases.length} cases pass, the $-typo, autotest id and nested-argument rules can fail`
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

const atDir = path.join(root, 'functions', 'at');
if (fs.existsSync(atDir)) {
  const texts = {};
  for (const f of fs.readdirSync(atDir).filter((n) => n.endsWith('.sqf'))) texts[f] = fs.readFileSync(path.join(atDir, f), 'utf-8');
  for (const c of atIdClashes(texts)) {
    console.log(`  addon/functions/at  autotest case ${c}: give one of them a number in its file's range (docs/dev/testing.md)`);
    errors += 1;
  }
}

{
  const texts = {};
  for (const f of files) texts[path.relative(path.join(__dirname, '..'), f).split(path.sep).join('/')] = fs.readFileSync(f, 'utf-8');
  for (const c of nestedStringArgs(texts)) {
    console.log(`  ${c}`);
    errors += 1;
  }
}

console.log(`sqf_lint: ${files.length} files, ${errors} error(s), ${warnings} warning(s)`);
if (errors > 0) {
  console.log('An unbalanced file does NOT COMPILE. The engine drops every');
  console.log('statement in it, which looks like a silently dead test suite.');
  process.exit(1);
}
