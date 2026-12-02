'use strict';
// Write version.json's numbers into the four places that need them.
//
// A version bump is a one-line diff in version.json. Every rewrite is checked:
// if the expected pattern is missing, this exits non-zero instead of silently
// doing nothing.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const v = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));

function patch(rel, re, replacement, why) {
  const p = path.join(root, rel);
  const before = fs.readFileSync(p, 'utf8');
  if (!re.test(before)) {
    console.error(`gen_version: ${rel} does not contain the ${why}. Refusing to guess.`);
    process.exit(1);
  }
  const after = before.replace(re, replacement);
  if (after === before) {
    console.log(`  ${rel}: already ${v.addon}, nothing to do`);
    return;
  }
  fs.writeFileSync(p, after);
  console.log(`  ${rel}: -> ${v.addon}`);
}

// 1. the addon, which is also what the dialog reads back at runtime through
//    getText (CfgPatches >> EEM >> versionStr)
patch(
  'addon/config.cpp',
  /versionStr = "[^"]*";/,
  `versionStr = "${v.addon}";`,
  'versionStr'
);

// 2. the shared addon version the server answers /v1/version with
patch(
  'server/src/protocol.ts',
  /const EEM_VERSION = '[^']*';/,
  `const EEM_VERSION = '${v.addon}';`,
  'EEM_VERSION'
);

// 3. the server build, which versions independently of the addon
patch(
  'server/src/server.ts',
  /const SERVER_VERSION = '[^']*';/,
  `const SERVER_VERSION = '${v.server}';`,
  'SERVER_VERSION'
);

// 4. the launcher, third independent version
patch(
  'launcher/src/index.ts',
  /const LAUNCHER_VERSION = '[^']*';/,
  `const LAUNCHER_VERSION = '${v.launcher}';`,
  'LAUNCHER_VERSION'
);

// 4b. the desktop shell (app/, Tauri): it versions WITH the launcher it runs (its sidecar), and compares the two
//     at start (app/src/main.rs: a same or newer EEM is reused, an older one replaced). Cargo.lock carries the
//     package version too, or `cargo check --locked` refuses the bump.
function patchV(rel, re, replacement, why, want) {
  const p = path.join(root, rel);
  const before = fs.readFileSync(p, 'utf8');
  if (!re.test(before)) {
    console.error(`gen_version: ${rel} does not contain the ${why}. Refusing to guess.`);
    process.exit(1);
  }
  const after = before.replace(re, replacement);
  if (after !== before) { fs.writeFileSync(p, after); console.log(`  ${rel}: -> ${want}`); }
}
patchV('app/Cargo.toml', /^version = "[^"]*"/m, `version = "${v.launcher}"`, 'package version', v.launcher);
patchV('app/Cargo.lock', /(name = "eem-app"\r?\nversion = )"[^"]*"/, `$1"${v.launcher}"`, 'eem-app package entry', v.launcher);
patchV('app/tauri.conf.json', /("version":\s*)"[^"]*"/, `$1"${v.launcher}"`, '"version" field', v.launcher);

// 5. the label, in the i18n source
const stringsPath = path.join(root, 'i18n', 'strings.json');
const s = JSON.parse(fs.readFileSync(stringsPath, 'utf8'));
for (const lang of ['en', 'fr']) {
  if (s[lang]['tools.addon'] !== `${v.label.addon} %1`) {
    s[lang]['tools.addon'] = `${v.label.addon} %1`;
    console.log(`  i18n/strings.json: tools.addon (${lang}) -> "${v.label.addon} %1"`);
  }
}
fs.writeFileSync(stringsPath, JSON.stringify(s, null, 2) + '\n');

console.log(`gen_version: addon ${v.addon} | server ${v.server} | launcher ${v.launcher} | protocol v${v.protocol}`);

// 6. the generated artefacts that embed a version or the label (the panel and
//    fn_tr.sqf), so a bump is one command.
const { execFileSync } = require('child_process');
for (const gen of ['gen_i18n.cjs', 'gen_panel.cjs']) {
  const p = path.join(__dirname, gen);
  if (!fs.existsSync(p)) continue;
  execFileSync(process.execPath, [p], { cwd: root, stdio: 'inherit' });
}
