// Encoding and line-ending check. Rejects CJK ideographs and the replacement
// character anywhere (both were keyboard-layout typos that render as boxes and no
// linter sees), and CRLF on file types .gitattributes pins to LF. Accented Latin is fine.
//
//   node tools/check_encoding.cjs      walks the whole repository; tools/check.bat runs it
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'dist', 'data']);
// Build output: cargo keeps a lock file open in target/ while it builds (EBUSY killed the walk),
// and target-test, target-x86 and friends are the same thing under another name.
// site/docs is MkDocs output (git-ignored); its search plugin ships Japanese and Chinese tables.
const SKIP_PATHS = new Set([path.join('site', 'docs')]);
const isSkipped = (name, rel) => SKIP_DIRS.has(name) || SKIP_PATHS.has(rel) || /^target(?:[-_.].*)?$/.test(name);
// The one file that must hold CJK: each language is named in its own script, which is how a
// Japanese player finds Japanese in the list.
const CJK_OK = new Set([path.join('i18n', 'languages.json')]);
const BINARY = new Set(['.pbo', '.png', '.jpg', '.jpeg', '.ico', '.exe', '.dll', '.bikey', '.pdf', '.zip']);
const TEXT = new Set([
  '.sqf', '.cpp', '.h', '.css', '.js', '.mjs', '.cjs', '.ts', '.html', '.json',
  '.md', '.yml', '.yaml', '.txt', '.conf', '.ps1', '.py', '.bat', '.key', '.http', ''
]);

// .gitattributes pins these to LF; a CRLF there is a working-tree lie.
const LF_ONLY = new Set(['.sqf', '.cpp', '.h', '.ps1', '.cjs', '.mjs', '.sh', '.yml', '.yaml']);

let bad = 0;
let checked = 0;

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (isSkipped(e.name, path.relative(ROOT, path.join(dir, e.name)))) continue;
      walk(path.join(dir, e.name), out);
    } else if (e.isFile()) {
      out.push(path.join(dir, e.name));
    }
  }
  return out;
}

for (const file of walk(ROOT, [])) {
  const ext = path.extname(file).toLowerCase();
  if (BINARY.has(ext)) continue;
  if (!TEXT.has(ext)) continue;

  const buf = fs.readFileSync(file);
  if (buf.includes(0)) continue; // binary wearing a text extension

  const text = buf.toString('utf8');
  checked++;

  // A lone surrogate or a replacement char means the file is not valid UTF-8.
  if (text.includes('\uFFFD')) {
    console.error(`${path.relative(ROOT, file)}: contains U+FFFD, the file is not valid UTF-8`);
    bad++;
  }

  // CJK: no French or English string in this repository needs one.
  const cjk = CJK_OK.has(path.relative(ROOT, file)) ? null : text.match(/[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g);
  if (cjk) {
    const uniq = [...new Set(cjk)].join(' ');
    console.error(
      `${path.relative(ROOT, file)}: contains ${cjk.length} CJK character(s): ${uniq}\n` +
      '    There is no text in this project that needs one, and each was a\n' +
      '    stray keystroke that a reader sees as a box.'
    );
    bad++;
  }

  if (LF_ONLY.has(ext) && text.includes('\r\n')) {
    const n = (text.match(/\r\n/g) || []).length;
    console.error(
      `${path.relative(ROOT, file)}: ${n} CRLF line ending(s), and .gitattributes pins\n` +
      '    this type to LF. Git normalises on commit, so the file is wrong in the\n' +
      '    working tree and right in the repository, which is the worst order.'
    );
    bad++;
  }
}

console.log(`check_encoding: ${checked} text files, ${bad} problem(s)`);
process.exit(bad === 0 ? 0 : 1);
