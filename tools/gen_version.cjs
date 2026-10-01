'use strict';
// Write version.json's numbers into the four places that need them.
//
// The point is not to be tidy, it is to make a version bump a one-line diff in
// one file. Before this, `versionStr`, `EEM_VERSION`, `SERVER_VERSION` and
// `LAUNCHER_VERSION` were four literals in four languages, and a release meant
// finding all four by hand - which is why the dialog could print an addon
// version that disagreed with the server it was talking to.
//
// Every rewrite is checked: if the expected pattern is not found, this exits
// non-zero rather than writing a file it did not fully understand. A generator
// that silently no-ops on a rename is the same bug as a silent no-op in SQF.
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

// 5. the label, in the i18n source, because "addon v%1" is what the About tab
//    printed and it read like a third-party dependency's version line.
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

// 6. The generated artefacts that embed a version or the label. The panel prints
//    "EEM Addon <version>" from version.json, and fn_tr.sqf carries the label, so
//    a bump that stopped at step 5 would leave both stale until somebody noticed
//    the title reading the old number. Chained here so a bump is one command.
const { execFileSync } = require('child_process');
for (const gen of ['gen_i18n.cjs', 'gen_panel.cjs']) {
  const p = path.join(__dirname, gen);
  if (!fs.existsSync(p)) continue;
  execFileSync(process.execPath, [p], { cwd: root, stdio: 'inherit' });
}
