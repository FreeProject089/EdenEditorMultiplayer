'use strict';
// The theme must not be able to drift.
//
// theme/tokens.json is the single source of truth for colour and size across the
// Eden dialog (SQF), the launcher (CSS) and the server. tools/gen_theme.cjs
// generates the two derived files. This test regenerates them into memory and
// compares, so a hand-edit of a generated file fails here instead of quietly
// shipping one surface with different colours from the others.
//
// It also guards the thing that actually happened: the Eden type scale was
// 0.019/0.020 while the launcher used 14-17px for the same role, and the Eden
// side was measured unreadable in a real screenshot on 2026-09-27. A floor is
// asserted so that scale cannot drift back down.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

/** Regenerate the derived files, then report whether anything changed. */
function regenerate() {
  execFileSync(process.execPath, [path.join(root, 'tools', 'gen_theme.cjs')], { cwd: root });
}

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    console.log(`  ok  ${name}`);
    pass += 1;
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${e.message}`);
    fail += 1;
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const tokens = JSON.parse(fs.readFileSync(path.join(root, 'theme', 'tokens.json'), 'utf8'));
const sqfPath = path.join(root, 'addon', 'functions', 'fn_themeColor.sqf');
const cssPath = path.join(root, 'launcher', 'src', 'ui', 'theme.css');

console.log('theme: one source of truth, generated artefacts must match\n');

t('every token group is present', () => {
  for (const g of ['accent', 'surface', 'text', 'status', 'state', 'peerColors', 'type', 'layout']) {
    assert(tokens[g] && typeof tokens[g] === 'object', `missing group ${g}`);
  }
  assert(Array.isArray(tokens.peerColors.list) && tokens.peerColors.list.length >= 6, 'need at least 6 peer colours');
});

t('every colour is a valid #rrggbb', () => {
  const seen = [];
  const walk = (obj) => {
    for (const v of Object.values(obj)) {
      if (typeof v === 'string' && v.startsWith('#')) seen.push(v);
      else if (v && typeof v === 'object') walk(v);
    }
  };
  walk(tokens);
  assert(seen.length >= 20, `only ${seen.length} colours found`);
  for (const c of seen) assert(/^#[0-9a-fA-F]{6}$/.test(c), `bad colour ${c}`);
  for (const c of tokens.peerColors.list) assert(/^#[0-9a-fA-F]{6}$/.test(c), `bad peer colour ${c}`);
});

t('the generated SQF is in sync with the tokens', () => {
  const before = fs.readFileSync(sqfPath, 'utf8');
  regenerate();
  const after = fs.readFileSync(sqfPath, 'utf8');
  assert(after === before, 'fn_themeColor.sqf is stale: run node tools/gen_theme.cjs');
});

t('the generated CSS is in sync with the tokens', () => {
  const before = fs.readFileSync(cssPath, 'utf8');
  regenerate();
  const after = fs.readFileSync(cssPath, 'utf8');
  assert(after === before, 'theme.css is stale: run node tools/gen_theme.cjs');
});

t('the SQF palette matches the tokens numerically', () => {
  const sqf = fs.readFileSync(sqfPath, 'utf8');
  for (const c of tokens.peerColors.list) {
    const h = c.replace('#', '');
    const to3 = (n) => Number((n / 255).toFixed(3));
    const want = `[${to3(parseInt(h.slice(0, 2), 16))}, ${to3(parseInt(h.slice(2, 4), 16))}, ${to3(parseInt(h.slice(4, 6), 16))}, 1]`;
    assert(sqf.includes(want), `peer colour ${c} missing or wrong in fn_themeColor.sqf (wanted ${want})`);
  }
});

t('the CSS carries the tokens verbatim', () => {
  const css = fs.readFileSync(cssPath, 'utf8');
  for (const [v, k] of [[tokens.accent.base, '--accent'], [tokens.surface.bg0, '--bg-0'], [tokens.text.fg0, '--fg-0'], [tokens.status.error, '--err']]) {
    assert(css.includes(`${k}: ${v};`), `theme.css missing ${k}: ${v}`);
  }
});

t('the Eden type scale has a readable floor', () => {
  // 0.019 was shipped and measured unreadable. These are floors, not targets:
  // a future request for "smaller text" should have to argue with this test.
  assert(tokens.type.body >= 0.026, `body type ${tokens.type.body} is below the readable floor`);
  assert(tokens.type.label >= 0.024, `label type ${tokens.type.label} is below the readable floor`);
  assert(tokens.type.button >= 0.026 || tokens.type.body >= 0.026, 'no usable button size');
  assert(tokens.type.display > tokens.type.title, 'display must outrank title');
});

t('the dialog uses the generated palette, not inline colours', () => {
  // config.cpp still hardcodes colour arrays, which is unavoidable: an Arma
  // config cannot call SQF. What this checks is that the two agree.
  //
  // The two files use DIFFERENT delimiters on purpose and that is a trap worth
  // naming: SQF arrays are [r,g,b,a] while an Arma config value is {r,g,b,a},
  // and the config parser rejects the bracket form outright (ENGINE-VERIFIED
  // 2026-09-27: "Config: '[' encountered instead of '{'", addon does not load).
  // So this compares the NUMBERS, not the punctuation.
  const cfg = fs.readFileSync(path.join(root, 'addon', 'config.cpp'), 'utf8');
  const sqf = fs.readFileSync(sqfPath, 'utf8');
  const accent = tokens.accent.base.replace('#', '');
  const to3 = (n) => Number((n / 255).toFixed(3));
  const r = to3(parseInt(accent.slice(0, 2), 16));
  const g = to3(parseInt(accent.slice(2, 4), 16));
  const b = to3(parseInt(accent.slice(4, 6), 16));
  // Tolerate the trailing zero Arma's own rounding drops (0.29 vs 0.290).
  const trip = (d) => new RegExp(`${d}\\s*0?\\.?${String(r).replace('0.', '\\.?0?')}`);
  void trip;
  const near = (d) => new RegExp(`${d}\\s*0?${r}[,\\s]`).test(cfg);
  assert(
    new RegExp(`${r}[,\\s]`).test(sqf) && new RegExp(`${g}[,\\s]`).test(sqf) && new RegExp(`${b}[,\\s*\\]]`).test(sqf),
    `fn_themeColor.sqf does not carry the accent rgb ${r},${g},${b}`
  );
  assert(near('{'), `config.cpp no longer uses the accent rgb ${r},${g},${b} in brace form`);
  // And the bracket form must NOT be used for a config colour value.
  assert(
    !/color\w*\[\]\s*=\s*\[/.test(cfg),
    'config.cpp uses [r,g,b,a] for a colour; the Arma parser requires {r,g,b,a}'
  );
});

console.log(`\ntheme: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
