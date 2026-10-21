'use strict';
// Turns docs/legal/*.md and LICENSE into what the installers show on their licence page.
// NSIS shows plain text (CRLF), WiX shows RTF. No dependency: the Markdown in docs/legal is
// simple (headings, paragraphs, bullets, one table) and is flattened, not rendered.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const legalDir = path.join(root, 'docs', 'legal');

/** Markdown -> readable plain text. Keeps the words, drops the markup. */
function plain(md) {
  const out = [];
  for (let line of md.replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*\|?\s*-{3,}[\s|:-]*$/.test(line)) continue;           // table separator
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { out.push(''); out.push(h[2].toUpperCase()); out.push(''); continue; }
    line = line.replace(/^>\s?/, '');
    if (/^\s*\|/.test(line)) line = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim()).join('  -  ');
    line = line.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/^\s*-\s+/, '  * ');
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function read(name) { return fs.readFileSync(path.join(legalDir, name), 'utf8'); }

/** The text of one language: terms, then privacy. */
function licenseText(lang) {
  const sfx = lang === 'fr' ? '_FR' : '';
  return plain(read('TERMS' + sfx + '.md')) + '\n' + '='.repeat(70) + '\n\n' + plain(read('PRIVACY' + sfx + '.md'));
}

/** RTF-safe: escapes \ { } and writes every non-ASCII char as \uN?. */
function rtfEscape(s) {
  let r = '';
  for (const ch of s) {
    const c = ch.codePointAt(0);
    if (ch === '\\' || ch === '{' || ch === '}') r += '\\' + ch;
    else if (c > 126) r += '\\u' + (c > 32767 ? c - 65536 : c) + '?';
    else r += ch;
  }
  return r;
}
function rtf(text) {
  const body = text.replace(/\r\n/g, '\n').split('\n').map((l) => rtfEscape(l)).join('\\par\n');
  return '{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss Segoe UI;}}\\fs18\n' + body + '\\par\n}';
}

module.exports = { plain, licenseText, rtf, legalDir, root };
