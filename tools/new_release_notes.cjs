'use strict';
// Scaffolds docs/releases/v<version>.md and .fr.md from the git log since the previous release.
//
//   node tools/new_release_notes.cjs <version> [--since <ref>] [--date YYYY-MM-DD] [--force]
//   node tools/new_release_notes.cjs --index        regenerate CHANGELOG.md from docs/releases
//
// Commits are grouped by keyword (Fixed, Security, New, Improved). It is a starting point: a human
// edits the result, rewrites each line for a user, fills Highlights, Known issues and Upgrade notes,
// and translates the French file. Nothing is committed. Refuses to overwrite unless --force.
// "Since": --since, else the tag v<previous version> (previous = highest version already in
// docs/releases), else the last tag, else the last 200 commits.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'docs', 'releases');
const args = process.argv.slice(2);
const argOf = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const version = args.find((a) => /^\d+\.\d+\.\d+$/.test(a));

function git(a) {
  const r = spawnSync('git', a, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
const cmpV = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
// @name in a note makes GitHub credit a user of that name: code-quote it.
const mdSafe = (s) => s.split('`').map((p, i) => (i % 2 ? p : p.replace(/(^|[^\w`])@([\w-]+)/g, '$1`@$2`'))).join('`');

function existingVersions() {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).map((f) => /^v(\d+\.\d+\.\d+)\.md$/.exec(f)).filter(Boolean).map((m) => m[1]).sort(cmpV);
}

// Pure, so tools/release_notes.test.cjs can call it.
function classify(subject) {
  const s = subject.toLowerCase();
  if (/^(site|docs?|ci|test|tests|chore)\b[:\s]/.test(s)) return 'skip';
  if (/\b(secur|harden|csrf|inject|redact|vulnerab|sanitiz|authenticat|permission|escape)/.test(s)) return 'Security';
  if (/\b(fix|fixes|fixed|bug|broken|crash|no-op|regression|stop|refuse|repair|wrong|never|lost|dead)\b/.test(s)) return 'Fixed';
  if (/^(add|new|introduce|support|create|build|let|allow|open|show|put|ship|release|document)\b/.test(s)) return 'New';
  return 'Improved';
}

function scaffold(v, since, date, commits) {
  const groups = { New: [], Improved: [], Fixed: [], Security: [] };
  const skipped = [];
  for (const c of commits) {
    const g = classify(c.subject);
    if (g === 'skip') { skipped.push(c); continue; }
    groups[g].push('- ' + mdSafe(c.subject.replace(/\.$/, '')) + ' (`' + c.hash + '`)');
  }
  const list = (g, none) => (groups[g].length ? groups[g].join('\n') : '- ' + none);
  return { groups, skipped, list };
}

function render(lang, v, since, date, commits) {
  const { list, skipped } = scaffold(v, since, date, commits);
  const fr = lang === 'fr';
  const tplFile = path.join(dir, fr ? '_TEMPLATE.fr.md' : '_TEMPLATE.md');
  let t = fs.readFileSync(tplFile, 'utf8');
  t = t.replace(/X\.Y\.Z/g, v).replace(/YYYY-MM-DD/g, date);
  const todo = fr ? '<!-- A TRADUIRE / REECRIRE : sujets de commit bruts, a reformuler pour un utilisateur. -->' : '<!-- REWRITE: raw commit subjects, reword each for a user. -->';
  const heads = fr
    ? { New: '## Nouveautés', Improved: '## Améliorations', Fixed: '## Corrections', Security: '## Sécurité' }
    : { New: '## New', Improved: '## Improved', Fixed: '## Fixed', Security: '## Security' };
  const none = fr ? 'Rien pour le moment.' : 'Nothing yet.';
  for (const g of Object.keys(heads)) {
    const re = new RegExp('(' + heads[g].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\n\\n)([\\s\\S]*?)(\\n## )');
    t = t.replace(re, (m, a, b, c) => a + todo + '\n' + list(g, none) + '\n' + c);
  }
  if (skipped.length) t += '\n<!-- ' + (fr ? 'Commits non listes (site, docs, CI, tests) : ' : 'Commits not listed (site, docs, CI, tests): ') + skipped.map((c) => c.hash).join(' ') + ' -->\n';
  return t;
}

function main() {
  if (args.includes('--index')) { writeIndex(); console.log('wrote CHANGELOG.md'); return; }
  if (!version) { console.error('usage: node tools/new_release_notes.cjs <x.y.z> [--since <ref>] [--date YYYY-MM-DD] [--force]'); process.exit(2); }
  const date = argOf('--date') || new Date().toISOString().slice(0, 10);
  const prev = existingVersions().filter((v) => cmpV(v, version) < 0).pop();
  let since = argOf('--since');
  if (!since && prev && git(['rev-parse', '--verify', '--quiet', 'refs/tags/v' + prev]) !== null) since = 'v' + prev;
  if (!since) since = git(['describe', '--tags', '--abbrev=0']) || '';
  const range = since ? [since + '..HEAD'] : ['-n', '200'];
  const log = git(['log', '--no-merges', '--pretty=format:%h\t%s', ...range]);
  if (log === null) { console.error('git log failed (not a git checkout?)'); process.exit(1); }
  const commits = log.split('\n').filter(Boolean).map((l) => { const [hash, ...s] = l.split('\t'); return { hash, subject: s.join('\t') }; });
  fs.mkdirSync(dir, { recursive: true });
  const out = [['v' + version + '.md', 'en'], ['v' + version + '.fr.md', 'fr']];
  for (const [f] of out) {
    if (fs.existsSync(path.join(dir, f)) && !args.includes('--force')) { console.error('refusing to overwrite docs/releases/' + f + ' (use --force)'); process.exit(1); }
  }
  for (const [f, lang] of out) fs.writeFileSync(path.join(dir, f), render(lang, version, since, date, commits));
  console.log('wrote docs/releases/v' + version + '.md and .fr.md from ' + commits.length + ' commit(s) ' + (since ? 'since ' + since : '(last 200, no tag)'));
  writeIndex();
  console.log('Now edit them: Highlights, Known issues, Upgrade notes, checksums, and translate the French file.');
}

// CHANGELOG.md is an index of docs/releases, regenerated here (also: node tools/new_release_notes.cjs --index).
function meta(v) {
  const t = fs.readFileSync(path.join(dir, 'v' + v + '.md'), 'utf8');
  const m = /<!-- eem-release:([^>]*)-->/.exec(t) || [];
  const date = (/date=(\S+)/.exec(m[1] || '') || [])[1] || '';
  const status = (/status=(\S+)/.exec(m[1] || '') || [])[1] || '';
  const sum = (/^> (.+)$/m.exec(t) || [])[1] || '';
  return { date, status, sum };
}
function writeIndex() {
  const vs = existingVersions().reverse();
  const rows = vs.map((v) => {
    const x = meta(v);
    const fr = fs.existsSync(path.join(dir, 'v' + v + '.fr.md'));
    return '| [' + v + '](docs/releases/v' + v + '.md) | ' + (fr ? '[FR](docs/releases/v' + v + '.fr.md)' : '-') + ' | ' + x.date + (x.status === 'draft' ? ' (draft)' : '') + ' | ' + x.sum.replace(/\|/g, '/') + ' |';
  });
  const head = [
    '# Changelog', '',
    'One page per version, in English and French, under [`docs/releases/`](docs/releases/). This table is generated by `node tools/new_release_notes.cjs --index`; do not edit it by hand.',
    'New release: `node tools/new_release_notes.cjs <version>`, edit the two files, bump `version.json` ([template](docs/releases/_TEMPLATE.md)).', '',
    '| Version | Français | Date | Summary |', '|---|---|---|---|'];
  fs.writeFileSync(path.join(root, 'CHANGELOG.md'), head.concat(rows).join('\n') + '\n');
}

if (require.main === module) main();
exports.classify = classify;
exports.writeIndex = writeIndex;
