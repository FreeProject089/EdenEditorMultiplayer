// Write the release manifest.
//
// WHY A SCRIPT AND NOT A BATCH LINE
// ---------------------------------
// The first version of this lived in release.bat as a `for /f` over
// `node -e "..."` with nested quotes, and `git log --pretty=format:` collided
// with the cmd parser: "fatal: invalid object name 'format'". Batch quoting plus
// JavaScript quoting plus a format string is three layers that all want to own
// the same character. The fix is not more escaping, it is taking the job away
// from cmd.
//
// It also makes the manifest reproducible: same tree, same bytes out.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return '<inconnu>';
  }
};

const readIf = (p) => {
  const f = path.join(root, p);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
};

/** Pull a version out of a file, tolerating either quote style. */
function versionOf(file, name) {
  const src = readIf(file);
  const re = new RegExp(name + String.raw`\s*=\s*["']([^"']+)["']`);
  const m = re.exec(src);
  return m ? m[1] : '?';
}

const artefacts = [
  ['@EEM', 'build/@EEM/addons/eem.pbo'],
  ['@EEM-TEST', 'build/@EEM-TEST/addons/eem.pbo'],
];

const L = [];
L.push('EEM - manifeste de release');
L.push('');
L.push(`commit    : ${git('rev-parse', 'HEAD')}`);
L.push(`sujet     : ${git('log', '-1', '--pretty=%s')}`);
L.push(`date      : ${new Date().toISOString()}`);
L.push(`branche   : ${git('rev-parse', '--abbrev-ref', 'HEAD')}`);
L.push('');

// The generated files must be in the tree this manifest describes, so their
// digests belong next to the PBO digests.
// The i18n line used to say "99 keys x 99 languages", because it compared the
// key count of `en` to the key count of `fr` - both are 99, and neither is a
// language. Counting the top-level tables is what a reader wants, and a
// manifest that reports a wrong number confidently is worse than no manifest.
const i18n = JSON.parse(readIf('i18n/strings.json') || '{}');
const LANGS = Object.keys(i18n).filter(
  (k) => !k.startsWith('$') && !k.startsWith('lang.') && typeof i18n[k] === 'object'
);
const keyCount = i18n.en ? Object.keys(i18n.en).length : 0;

  L.push('versions');
  // Read from version.json, not by scraping four files. The manifest is what
  // someone reads when a build is broken and they need to know what was built,
  // and a manifest that reports whatever the regexes happened to find is a
  // report about the regexes.
  const vj = JSON.parse(readIf('version.json') || '{}');
  L.push(`  source   : version.json`);
  L.push(`  addon    : ${vj.addon ?? '?'}`);
  L.push(`  server   : ${vj.server ?? '?'}`);
  L.push(`  launcher : ${vj.launcher ?? '?'}`);
  L.push(`  protocol : v${vj.protocol ?? '?'}`);
L.push(`  theme    : v${JSON.parse(readIf('theme/tokens.json') || '{}').version ?? '?'}`);
L.push(`  i18n     : ${keyCount} keys x ${LANGS.length} language(s)${LANGS.length ? ` (${LANGS.join(', ')})` : ''}`);
L.push('');

L.push('artefacts (sha256)');
let missing = 0;
for (const [name, rel] of artefacts) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) {
    L.push(`  MANQUANT  ${name}  ${rel}`);
    missing++;
    continue;
  }
  const buf = fs.readFileSync(p);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  L.push(`  ${sha}  ${buf.length.toString().padStart(8)} o  ${name}`);
}
L.push('');

L.push('fichiers generes (doivent etre identiques a ce que la source produit)');
for (const f of [
  'addon/functions/fn_themeColor.sqf',
  'addon/functions/fn_tr.sqf',
  'launcher/src/ui/theme.css',
  'launcher/src/i18n.js',
  'server/src/palette.ts',
]) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) {
    L.push(`  MANQUANT  ${f}`);
    missing++;
    continue;
  }
  const buf = fs.readFileSync(p);
  L.push(`  ${crypto.createHash('sha256').update(buf).digest('hex')}  ${f}`);
}
L.push('');

L.push('signature : AUCUNE.');
L.push('  Arma n accepte un mod Workshop que s il est signe, et cette cle');
L.push('  n existe pas dans le depot. Voir docs/WORKSHOP.md. Ne pas en creer');
L.push('  sans demande explicite.');
L.push('');
L.push('Ce manifeste ne publie rien. La publication demande un humain,');
L.push('une cle de signature, et un remote configure.');

const out = path.join(dist, 'MANIFEST.txt');
fs.writeFileSync(out, L.join('\n') + '\n', 'utf8');
console.log(L.join('\n'));
console.log(`\n  -> ${path.relative(root, out)}`);
process.exit(missing === 0 ? 0 : 1);
