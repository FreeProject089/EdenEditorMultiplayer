// Regression test for security/semgrep-sqf.yml.
//
// A rule set that reports nothing is indistinguishable from a broken rule set.
// This asserts BOTH directions for every rule: it must fire on the bad form
// that actually shipped as a bug, and stay silent on the corrected form that
// replaced it. The bad snippets below are the real code, quoted from the fixes
// in AGENTS.md section 4.
//
// The regexes are exercised with the same semantics semgrep uses in `generic`
// mode, which is the only mode available: SQF is not a semgrep language
// (https://semgrep.dev/docs/supported-languages/).
//
// Run: node security/semgrep-sqf.test.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const rulesFile = path.join(here, 'semgrep-sqf.yml');

let pass = 0;
let fail = 0;

function t(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
    pass++;
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${e.message}`);
    fail++;
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// ---------------------------------------------------------------------------
// Minimal YAML reader for this one file shape. A full parser is not needed and
// pulling one in would defeat the "zero dependency" rule of the project; the
// alternative would be to not test the rules at all, which is worse.
// ---------------------------------------------------------------------------

// Strip the surrounding quotes of a YAML scalar. Without this the regex keeps a
// leading apostrophe and matches nothing, which is exactly the kind of silent
// failure this test exists to catch.
function scalar(raw) {
  const s = raw.trim();
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    // In a YAML single-quoted scalar, '' is an escaped quote; everything else,
    // backslashes included, is literal.
    return s.slice(1, -1).replace(/''/g, "'");
  }
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1);
  }
  return s;
}

function loadRules(file) {
  const text = fs.readFileSync(file, 'utf-8');
  const rules = [];
  const blocks = text.split(/\n(?=\s*-\s+id:\s)/);
  for (const b of blocks) {
    if (!/^\s*-\s+id:\s/m.test(b)) continue;
    const id = scalar((b.match(/^\s*-\s+id:\s*(.+)$/m) || [])[1] || '');
    const severity = scalar((b.match(/^\s*severity:\s*(.+)$/m) || [])[1] || '');
    const patRaw = (b.match(/^\s*pattern-regex:\s*(.+)$/m) || [])[1];
    const notRaw = (b.match(/^\s*pattern-not-regex:\s*(.+)$/m) || [])[1];
    if (!id) continue;
    if (!patRaw) throw new Error(`rule ${id} has no pattern-regex`);
    // Path scope: everything between `paths:` and the next key, so that a
    // mention of addon/ inside a message cannot be mistaken for a scope.
    const pStart = b.search(/^\s*paths:\s*$/m);
    let include = [];
    if (pStart >= 0) {
      const after = b.slice(pStart);
      const end = after.slice(1).search(/^\s{4}\w/m);
      const paths = end >= 0 ? after.slice(0, end + 1) : after;
      include = [...paths.matchAll(/addon\/[A-Za-z0-9_.\/-]*/g)].map((m) => m[0]);
    }
    rules.push({
      id,
      severity,
      rawPat: patRaw,
      pat: new RegExp(scalar(patRaw)),
      not: notRaw ? new RegExp(scalar(notRaw)) : null,
      include,
    });
  }
  return rules;
}

const rules = loadRules(rulesFile);
const byId = new Map(rules.map((r) => [r.id, r]));

// Fires exactly the way semgrep generic mode does: the pattern is applied to
// the file content, and pattern-not-regex excludes the whole file.
function fires(rule, snippet) {
  if (!rule.pat.test(snippet)) return false;
  if (rule.not && rule.not.test(snippet)) return false;
  return true;
}

function hits(ruleId, snippet) {
  const r = byId.get(ruleId);
  assert(r, `rule ${ruleId} not found in semgrep-sqf.yml`);
  return fires(r, snippet);
}

console.log('sqf ruleset: each rule must fire on the real bug and stay silent on the fix\n');

// ---------------------------------------------------------------------------
console.log('1. mission attribute in a condition (AGENTS.md 4.2 / AT16b)');
t('fires on the shipped bug', () => {
  const bad = '    if ((get3DENMissionAttribute _attr) != "") then { _v = 1; };';
  assert(hits('eem-sqf-mission-attr-in-condition', bad), 'did not match the buggy form');
});
t('silent on the fixed form', () => {
  const good = '    private _v = get3DENMissionAttribute _attr;\n    if (!isNil "_v") then { _x = _v; };';
  assert(!hits('eem-sqf-mission-attr-in-condition', good), 'matched the correct form');
});

// ---------------------------------------------------------------------------
console.log('2. select used as a boolean (AGENTS.md 4.4 / the setAttrSafe bug)');
t('fires on the shipped bug', () => {
  const bad = '    if (_this select 3) then { _doRemove = true; };';
  assert(hits('eem-sqf-select-as-boolean', bad), 'did not match the buggy form');
});
t('fires with a redundant paren too', () => {
  const bad = '    if ((_this select 3)) then { _doRemove = true; };';
  assert(hits('eem-sqf-select-as-boolean', bad), 'did not match the parenthesised form');
});
t('silent on the fixed form', () => {
  const good = '    _doRemove = ((_this select 3) isEqualTo true);';
  assert(!hits('eem-sqf-select-as-boolean', good), 'matched the isEqualTo form');
});
t('blind spot, documented: a flag under another name is not matched', () => {
  // Asserted so the limitation stays visible. If someone broadens the pattern,
  // this test fails and they have to think about the false positives.
  const other = '    if (_args select 2) then { _doRemove = true; };';
  assert(!hits('eem-sqf-select-as-boolean', other), 'the blind spot is gone, update the rule comment');
});
t('a legitimate select-with-comparison is not matched', () => {
  const good = '    if ((_arr select 0) != "") then { _x = _arr select 0; };';
  assert(!hits('eem-sqf-select-as-boolean', good), 'matched a correct comparison form');
});

// ---------------------------------------------------------------------------
console.log('3. sort in Command Script form (AGENTS.md 4.1)');
t('fires on the shipped bug', () => {
  const bad = '    _array = sort _array;';
  assert(hits('eem-sqf-sort-command-form', bad), 'did not match _array = sort _array');
});
t('fires on a bare statement too', () => {
  const bad = '    sort _array;';
  assert(hits('eem-sqf-sort-command-form', bad), 'did not match a bare sort statement');
});
t('silent on the fixed form', () => {
  const good = '    _array = _array sort true;';
  assert(!hits('eem-sqf-sort-command-form', good), 'matched the operator form');
});

// ---------------------------------------------------------------------------
console.log('4. backslash escape (AGENTS.md 4.3, and the addon-wide config trap)');
t('fires on the shipped bug', () => {
  const bad = '    tooltip = "Sets a \\"quoted\\" value";';
  assert(hits('eem-sqf-backslash-escape', bad), 'did not match the backslash escape');
});
t('silent on the doubled-quote fix', () => {
  const good = '    tooltip = "Sets a ""quoted"" value";';
  assert(!hits('eem-sqf-backslash-escape', good), 'matched the doubled-quote form');
});
t('the warning comment in config.cpp does not trip it', () => {
  const c = fs.readFileSync(path.join(here, '..', 'addon', 'config.cpp'), 'utf-8');
  const rule = byId.get('eem-sqf-backslash-escape');
  assert(!rule.pat.test(c), 'config.cpp still contains a backslash-quote sequence');
});

// ---------------------------------------------------------------------------
console.log('5. set3DENMissionAttribute shape (AGENTS.md 4.6 / AT16b)');
t('fires when the array is on the left of the operator', () => {
  const bad = '    [_section, _value] set3DENMissionAttribute _key;';
  assert(hits('eem-sqf-set-mission-attr-wrong-shape', bad), 'did not match array-on-left');
});
t('fires on the unary command form', () => {
  const bad = '    set3DENMissionAttribute ["EEM_url", "ws://x"];';
  assert(hits('eem-sqf-set-mission-attr-wrong-shape', bad), 'did not match the unary form');
});
t('silent on the canonical binary form used everywhere', () => {
  const good = '    (_section) set3DENMissionAttribute [_payload get "key", _payload get "value"];';
  assert(!hits('eem-sqf-set-mission-attr-wrong-shape', good), 'matched the correct form');
});
t('silent on a literal section', () => {
  const good = '    "Scenario" set3DENMissionAttribute ["EEM_probe", "hello"];';
  assert(!hits('eem-sqf-set-mission-attr-wrong-shape', good), 'matched a correct literal call');
});

// ---------------------------------------------------------------------------
console.log('6. raw interpolation into a JSON body (docs/dev/build.md, JSON)');
t('fires on the shipped bug', () => {
  const bad = "    private _body = format [',\"name\":\"%1\"', _name];";
  assert(hits('eem-sqf-raw-interp-into-json', bad), 'did not match the unescaped form');
});
t('silent once the value is escaped', () => {
  const good = "    private _body = format [',\"name\":\"%1\"', ([_name] call EEM_fnc_jsonEscape)];";
  assert(!hits('eem-sqf-raw-interp-into-json', good), 'matched the escaped form');
});

// ---------------------------------------------------------------------------
console.log('7. sleep is scoped away from the functions that legitimately use it');
t('the sleep rule does not include addon/functions', () => {
  const r = byId.get('eem-sqf-sleep-unscheduled');
  const inc = r.include.join(' ');
  assert(!inc.includes('addon/functions'), `sleep rule would scan addon/functions (${inc})`);
  assert(inc.includes('addon/scripts'), `sleep rule lost addon/scripts (${inc})`);
});
  t('the sleeps in fn_autotest.sqf are known and out of scope', () => {
    const f = path.join(here, '..', 'addon', 'functions', 'at', 'fn_autotest.sqf');
    const body = fs.readFileSync(f, 'utf-8');
    const rule = byId.get('eem-sqf-sleep-unscheduled');
    // uiSleep counts as well as sleep, and the S is capitalised: Arma spells it
    // uiSleep, so `(?:ui)?sleep` silently matches nothing and the count drops by
    // exactly the number of waits that were converted. It is the legal one in an
    // unscheduled context, which is where a dialog's autotest runs: `sleep 0.5`
    // there gave "Error in expression <sleep 0.5;" and the engine dropped the
    // line. This assertion guards that the file is still the one the rule was
    // scoped away from, so "has unscheduled waits" is the property, not the
    // spelling.
    const n = (body.match(/^\s*(?:ui[Ss]leep|sleep)\s+[0-9]/gm) || []).length;
    assert(n >= 5, `expected the known waits to still be there, found ${n}`);
  // The point of the scoping: the rule must not be applied to this file.
  assert(!rule.include.some((i) => i.includes('functions')), 'rule would fire on fn_autotest');
});

// ---------------------------------------------------------------------------
console.log('8. no rule is dead, and every rule is scoped to addon/');
t('every rule has an id, a severity and a path scope', () => {
  for (const r of rules) {
    assert(r.id, 'a rule has no id');
    assert(r.severity, `${r.id} has no severity`);
    assert(r.include.length > 0, `${r.id} is not scoped, it would scan the whole repo`);
    for (const i of r.include) {
      assert(i.startsWith('addon/'), `${r.id} is scoped to ${i}, which is not the addon`);
    }
  }
});
t('the addon is not excluded from SAST', () => {
  // The old gap (addon/ excluded from SAST, docs/dev/security.md) is closed, so make it a
  // test: if someone excludes addon/, the gap silently reopens.
  const excluded = fs
    .readFileSync(path.join(here, '..', '.semgrepignore'), 'utf-8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  assert(excluded.length === 0, `.semgrepignore is not empty: ${excluded.join(', ')}`);
});
t('rules are unique', () => {
  assert(byId.size === rules.length, 'duplicate rule ids');
});

console.log(`\nsqf ruleset: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
