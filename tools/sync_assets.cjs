// Copy brand files from assets/ (the one source) to the places a consumer reads them from.
//
//   node tools/sync_assets.cjs           copy every source over its copy when the bytes differ
//   node tools/sync_assets.cjs --check   write nothing; exit 1 when a copy is missing or differs
//   node tools/sync_assets.cjs --list    print the pairs
// tools/check.bat runs --check.
//
// Only plain copies live here. Files that a generator derives (the PAA files in addon/data, the
// installer art, the site favicons, the hashed site font) are listed in assets/README.md with
// the command that rebuilds them. Edit the file under assets/, never the copy.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** [source under assets/, copy] pairs, both relative to the repository root. */
function pairs() {
  const out = [];
  out.push(
    // The website is served from site/ as is: its tab icon and its social image.
    ['assets/logo/eem-mark-site.svg', 'site/img/eem-mark.svg'],
    ['assets/banner/eem-poster-og.png', 'site/img/og-eem.png']
  );
  return out;
}

function same(a, b) {
  return fs.existsSync(b) && fs.readFileSync(a).equals(fs.readFileSync(b));
}

module.exports = { pairs };
if (require.main !== module) return;

const list = pairs();
for (const [src] of list) {
  if (!fs.existsSync(path.join(ROOT, src))) { console.error('sync_assets: source missing: ' + src); process.exit(1); }
}
if (process.argv.includes('--list')) {
  for (const [src, dst] of list) console.log(src + '  ->  ' + dst);
  process.exit(0);
}
const stale = list.filter(([src, dst]) => !same(path.join(ROOT, src), path.join(ROOT, dst)));
if (process.argv.includes('--check')) {
  if (stale.length) {
    console.error('sync_assets: ' + stale.length + ' copy(ies) differ from assets/, run node tools/sync_assets.cjs:\n  ' +
      stale.map(([s, d]) => d + '  (source ' + s + ')').join('\n  '));
    process.exit(1);
  }
  console.log('sync_assets: ' + list.length + ' copies match assets/');
  process.exit(0);
}
for (const [src, dst] of stale) {
  fs.mkdirSync(path.dirname(path.join(ROOT, dst)), { recursive: true });
  fs.copyFileSync(path.join(ROOT, src), path.join(ROOT, dst));
  console.log('sync_assets: ' + src + ' -> ' + dst);
}
console.log('sync_assets: ' + stale.length + ' copied, ' + (list.length - stale.length) + ' already up to date');
