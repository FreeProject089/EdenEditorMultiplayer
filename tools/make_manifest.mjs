// Write the release manifest, dist/MANIFEST.txt: versions, SHA-256 of both PBOs and of the
// generated files. Exit 1 when one is missing.
//   node tools/make_manifest.mjs        (the last step of tools/release.bat)
// A script rather than a batch line: cmd quoting broke `git log --pretty=format:`.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });

const git = (...args) => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return '<unknown>';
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
L.push('EEM - release manifest');
L.push('');
L.push(`commit    : ${git('rev-parse', 'HEAD')}`);
L.push(`subject   : ${git('log', '-1', '--pretty=%s')}`);
L.push(`date      : ${new Date().toISOString()}`);
L.push(`branch    : ${git('rev-parse', '--abbrev-ref', 'HEAD')}`);
L.push('');

// Digests of the generated files sit next to the PBO digests. Languages are the
// tables of i18n/ (strings.json and <code>.json, tools/lib/langs.cjs), not a key count.
const shipped = createRequire(import.meta.url)('./lib/langs.cjs').load({ root, draft: false });
const i18n = shipped.src;
const LANGS = shipped.langs;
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
    L.push(`  MISSING   ${name}  ${rel}`);
    missing++;
    continue;
  }
  const buf = fs.readFileSync(p);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  L.push(`  ${sha}  ${buf.length.toString().padStart(8)} B  ${name}`);
}
L.push('');

L.push('generated files (must equal what their source produces)');
for (const f of [
  'addon/functions/fn_themeColor.sqf',
  'addon/functions/fn_tr.sqf',
  'app-native/src/gen/theme.rs',
  'app-native/src/gen/i18n.rs',
  'console/theme.css',
  'console/i18n.js',
]) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) {
    L.push(`  MISSING   ${f}`);
    missing++;
    continue;
  }
  const buf = fs.readFileSync(p);
  L.push(`  ${crypto.createHash('sha256').update(buf).digest('hex')}  ${f}`);
}
L.push('');

L.push('signature: NONE.');
L.push('  Arma accepts a Workshop mod only when it is signed, and that key');
L.push('  is not in the repository. See docs/dev/release.md. Do not create one');
L.push('  unless explicitly asked.');
L.push('');
L.push('This manifest publishes nothing. Publishing takes a human,');
L.push('a signing key and a configured remote.');

const out = path.join(dist, 'MANIFEST.txt');
fs.writeFileSync(out, L.join('\n') + '\n', 'utf8');
console.log(L.join('\n'));
console.log(`\n  -> ${path.relative(root, out)}`);
process.exit(missing === 0 ? 0 : 1);
