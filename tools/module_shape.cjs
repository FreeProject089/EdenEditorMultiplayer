// Module shape check for the executable TypeScript sources.
//
// THE TRAP
// --------
// Node >= 22.18 strips types instead of transpiling. In a module that Node
// executes directly that has two consequences that `tsc --noEmit` does NOT
// catch, because tsc is happy with all of them:
//
//   1. `import x from 'y'` makes Node treat the file as ESM. A `require()` of
//      it from a CJS module then throws
//      "Cannot use import statement outside a module".
//      -> values must be `require`. Only `import type` is allowed.
//   2. `export const/function/class` throws "Unexpected token 'export'": a
//      module containing a runtime export is not stripped at all.
//      -> values must be `module.exports`. `export type` / `export interface`
//         are fine, because they erase to nothing.
//
// Both were hit three times in a single session (logging.ts, discover.ts,
// armamods.ts), each time costing a confusing failure. A rule broken three
// times in one afternoon is a rule that needs a check, not a paragraph.
//
// NOT flagged: `launcher/src/ui/*` is not a module, `tests/*` may use either
// form, and `import type` / `export type` / `export interface` are correct.
//
// Run: node tools/module_shape.cjs

const fs = require('node:fs');
const path = require('node:path');

const ROOTS = ['server/src', 'launcher/src'];

function walk(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

let errors = 0;
let checked = 0;

/** A line is a comment if, after trimming, it starts with // or *. */
function isComment(line) {
  const t = line.trim();
  return t.startsWith('//') || t.startsWith('*') || t.startsWith('/*');
}

for (const root of ROOTS) {
  for (const file of walk(root)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    checked += 1;
    lines.forEach((line, i) => {
      if (isComment(line)) return;
      const at = `${file}:${i + 1}`;

      // import <binding> from  /  import * as  /  import 'x'
      // allowed: import type ...
      if (/^\s*import\s+type\b/.test(line)) return;
      if (/^\s*import\s+[A-Za-z_{*]/.test(line)) {
        console.log(`  ${at}  value import: ${line.trim()}`);
        console.log('             -> use `const x = require(...)` (only `import type` is allowed)');
        errors += 1;
        return;
      }
      if (/^\s*import\s+[A-Za-z_$][\w$]*\s*=\s*require\(/.test(line)) {
        console.log(`  ${at}  import = require: ${line.trim()}`);
        console.log('             -> type stripping does not handle `import =`; use require + import type');
        errors += 1;
        return;
      }

      // export <runtime value>
      if (/^\s*export\s+(const|let|var|function|class|async|enum|default)\b/.test(line)) {
        console.log(`  ${at}  runtime export: ${line.trim()}`);
        console.log('             -> use `module.exports = { ... }` (export type/interface are fine)');
        errors += 1;
      }
    });
  }
}

console.log(`module_shape: ${checked} files, ${errors} error(s)`);
if (errors > 0) {
  console.log('These load as ESM or fail to strip, and the first `require()` of the');
  console.log('file throws. `tsc --noEmit` accepts all of them, which is why this check exists.');
  process.exit(1);
}
