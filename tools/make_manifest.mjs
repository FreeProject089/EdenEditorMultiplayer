// Write the release manifest (same tree, same bytes out). A script rather than a
// batch line: cmd quoting broke `git log --pretty=format:`.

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

// Digests of the generated files sit next to the PBO digests. Languages are the
// top-level tables of strings.json, not a key count.
const i18n = JSON.parse(readIf('i18n/strings.json') || '{}');
const LANGS = Object.keys(i18n).filter(
  (k) => !k.startsWith('$') && !k.startsWith('lang.') && typeof i18n[k] === 'object'
);
const keyCount = i18n.en ? Object.keys(i18n.en).length : 0;

  L.push('versions');
  // Versions come from version.json, not from scraping the sources.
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
