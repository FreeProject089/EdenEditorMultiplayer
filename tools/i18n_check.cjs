'use strict';
// The state of each translation: node tools/i18n_check.cjs [code] [--all]
//
// Per language: percent translated, whether the build ships it (complete, partial, or not shipped
// under MIN_COMPLETE), missing keys, keys English does not have, placeholder mismatches, and dock
// labels too long for their control (tools/dock_geometry.cjs). --all lists every missing key.
// Exit 1 on an error (unknown key, placeholder mismatch, undeclared language, dock label too long);
// missing keys alone are not an error: English is shown for them.
const I18N = require('./lib/langs.cjs');

const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith('--'));
const all = args.includes('--all');
const r = I18N.load({ draft: true });
const asBuilt = I18N.load({ draft: false });
const shipped = asBuilt.langs;
const codes = Object.keys(r.info).filter((c) => c !== 'en' && (!only || c === only));
if (only && !codes.length) {
  console.error(`i18n_check: no translation for "${only}" (i18n/${only}.json or a table of i18n/strings.json)` + (r.registry.has(only) ? '; start one: node tools/i18n_new.cjs ' + only : '; declare it in i18n/languages.json first'));
  process.exit(1);
}
let errors = 0;
const enProblems = r.problems.filter((p) => p.code === 'en');
for (const p of enProblems) { console.log('  ERROR ' + p.msg); errors++; }
const geo = codes.length ? require('./dock_geometry.cjs').languageProblems(r.src, codes.filter((c) => r.src[c])) : [];
for (const c of codes) {
  const i = r.info[c];
  const state = !shipped.includes(c) ? `NOT SHIPPED (under ${I18N.MIN_COMPLETE}%)` : i.partial ? 'shipped, partial' : 'shipped, complete';
  console.log(`${c}  ${i.native} / ${i.english}  ${i.file}  ${i.complete}%  ${state}`);
  console.log(`    Arma stringtable column ${i.arma}${i.game ? '' : ' (the game cannot run in it: Eden menus stay in the game language)'}; plural rule ${i.plural}; script ${i.script}` +
    (I18N.BASIC_SCRIPTS.includes(i.script) ? '' : ' (the native app needs a system font for it)'));
  const mine = r.problems.filter((p) => p.code === c);
  for (const p of mine) { console.log('    ERROR ' + p.msg); errors++; }
  const long = geo.filter((g) => new RegExp(`(: |header: |confirm: )${c} `).test(g) || g.includes(` ${c} text`));
  for (const g of long) { console.log('    ERROR dock: ' + g); errors++; }
  if (i.missing.length) {
    const list = all ? i.missing : i.missing.slice(0, 10);
    console.log(`    ${i.missing.length} key(s) to translate${all ? '' : ' (first 10; --all for every one)'}:`);
    for (const k of list) console.log('      ' + k);
  }
}
for (const p of r.problems.filter((x) => !r.info[x.code] && (!only || x.code === only))) { console.log('  ERROR ' + p.msg); errors++; }
console.log(`i18n_check: ${codes.length} language(s), ${errors} error(s)` + (asBuilt.skipped.length ? `; not shipped: ${asBuilt.skipped.map((s) => s.code + ' ' + s.complete + '%').join(', ')}` : ''));
if (errors) process.exit(1);
