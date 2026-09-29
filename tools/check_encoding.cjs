// Encoding and line-ending check.
//
// WHY
// ---
// Two defects in this repository were invisible to every other check:
//
//   * A stray full-width character in a config or SQF file. The file parses, the
//     label renders as a box or nothing, and no linter says anything, because
//     the bytes are legal UTF-8 and the brackets still balance.
//   * CRLF introduced by a PowerShell rewrite, on a file .gitattributes pins to
//     LF. Git normalises it on commit, so the file looks right in the repository
//     and wrong in the working tree, and `git status` is dirty for no reason
//     anyone can see.
//
// Both are the kind of thing that arrives with an edit, and both cost a
// "mysterious" debugging round.
//
// WHAT IS REJECTED, AND WHY NOT MORE
// ---------------------------------
// Only two classes, both measured in this repository:
//
//   * CJK ideographs and the replacement character, anywhere. There is no
//     French or English text that needs one, and each was a typo that a
//     keyboard layout produced.
//   * CRLF, on the file types .gitattributes pins to LF.
//
// Accented Latin characters are FINE and are used throughout the French strings,
// so this does not touch encoding: it looks for a script that cannot be meant.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'data']);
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
      if (SKIP_DIRS.has(e.name)) continue;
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
  const cjk = text.match(/[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g);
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
