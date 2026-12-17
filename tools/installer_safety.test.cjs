'use strict';
// What the installers and release packagers must never do, checked on the real functions (no installer,
// uninstaller or verify_dist main is ever run here: they touch Program Files, HKLM and the Arma folder).
//   node tools/installer_safety.test.cjs
//  1. tools/lib/ship_filter.cjs: keys, certificates and debug symbols stay out of every release, the rest ships
//  2. tools/verify_dist.cjs registryArmaDir: a reg query that failed is never read as "no install here"
//  3. tools/nsis_filelist.cjs: the NSIS uninstaller deletes files by name, folders only when empty, never /r,
//     and checks every folder for a link before deleting through it
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

// 1. ship filter, both directions
const ship = require('./lib/ship_filter.cjs');
for (const bad of ['eem.biprivatekey', 'EEM.BIPRIVATEKEY', 'sign.pfx', 'cert.p12', 'key.pem', 'EEM.pdb', 'cli\\eem.pdb', 'bin/eem_server.PDB']) ok(!ship.ok(bad), 'ship_filter lets ' + bad + ' through');
for (const good of ['EEM.exe', 'eem-server.exe', 'eem.bikey', 'eem.pbo', 'eem.pbo.eem.bisign', 'mod.cpp', 'cloudflared.json', 'pdb.txt', 'notes.pem.md', 'EEM_x64.dll']) ok(ship.ok(good), 'ship_filter refuses ' + good);

// 2. registry read: fail closed
const { registryArmaDir } = require('./verify_dist.cjs');
ok(typeof registryArmaDir === 'function', 'verify_dist.cjs exports registryArmaDir (and does not run its main when required)');
const stub = (r) => () => r;
const notRun = registryArmaDir(stub({ error: new Error('spawnSync reg ENOENT'), status: null, stdout: undefined }));
ok(notRun.ok === false, 'reg that did not start must not read as "no install" (it did: empty stdout -> NSIS test ran)');
ok(registryArmaDir(stub({ status: null, signal: 'SIGTERM', stdout: '' })).ok === false, 'a reg query killed by its timeout must fail closed');
ok(registryArmaDir(stub({ status: 5, stdout: '' })).ok === false, 'an unexpected exit code must fail closed');
ok(registryArmaDir(stub({ status: 0, stdout: 'garbage' })).ok === false, 'exit 0 without a readable ArmaDir line must fail closed');
ok(registryArmaDir(() => { throw new Error('boom'); }).ok === false, 'a throwing runner must fail closed');
const found = registryArmaDir(stub({ status: 0, stdout: '\r\nHKEY_LOCAL_MACHINE\\Software\\EEM\r\n    ArmaDir    REG_SZ    D:\\Steam\\steamapps\\common\\Arma 3\r\n' }));
ok(found.ok && found.value === 'D:\\Steam\\steamapps\\common\\Arma 3', 'a present ArmaDir is read (got ' + JSON.stringify(found) + ')');
const absent = registryArmaDir(stub({ status: 1, stdout: '', stderr: 'ERROR: The system was unable to find the specified registry key or value.' }));
ok(absent.ok && absent.value === '', 'reg\'s own "not found" reads as absent');
let seen = null;
registryArmaDir((cmd, a, o) => { seen = { cmd, a, o }; return { status: 1, stdout: '' }; });
ok(seen.a.includes('/reg:64') && seen.o.timeout > 0, 'the query reads the 64-bit view, with a timeout');

// 3. the uninstaller's list, generated from a real temp tree
const { listTree, uninstallNsh } = require('./nsis_filelist.cjs');
const t = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-nsh-'));
try {
  const mk = (rel, body) => { const p = path.join(t, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body || 'x'); };
  mk('EEM.exe'); mk('cli/eem.exe'); mk('docs/user/first-session.md'); mk('build/@EEM/addons/eem.pbo'); mk('legal/TERMS$1.md');
  const files = listTree(t);
  ok(files.includes('docs\\user\\first-session.md') && files.length === 5, 'listTree walks the staged tree (' + files.join(', ') + ')');
  const nsh = uninstallNsh(files);
  ok(!/RMDir\s+\/r/i.test(nsh), 'the generated uninstall list never deletes a folder recursively');
  ok(/Delete "\$INSTDIR\\docs\\user\\first-session\.md"/.test(nsh), 'each installed file is deleted by name');
  ok(/Delete "\$INSTDIR\\tools\\cloudflared\.exe"/.test(nsh), 'the cloudflared the setup downloads later is in the list');
  ok(/Delete "\$INSTDIR\\legal\\TERMS\$\$1\.md"/.test(nsh), '$ in a name is escaped for NSIS ($$)');
  ok(!/Delete "\$INSTDIR\\(docs|tools|setup|build)"\r?\n/.test(nsh), 'no folder is passed to Delete');
  // every folder: link-checked (itself and every parent) before anything is deleted in it, then RMDir without /r
  const lines = nsh.split(/\r\n/);
  const del = lines.findIndex((l) => l.includes('Delete "$INSTDIR\\docs\\user\\first-session.md"'));
  const before = lines.slice(0, del).join('\n');
  const lastBlock = before.slice(before.lastIndexOf('StrCpy $R2 0'));
  ok(/EEM_UN_LINKCHECK "docs"/.test(lastBlock) && /EEM_UN_LINKCHECK "docs\\user"/.test(lastBlock) && /\$\{If\} \$R2 == 0/.test(lastBlock), 'docs and docs\\user are both checked for links before docs\\user\\* is deleted');
  const rm = lines.filter((l) => /^\s*RMDir "/.test(l)).map((l) => l.trim());
  ok(rm.indexOf('RMDir "$INSTDIR\\docs\\user"') >= 0 && rm.indexOf('RMDir "$INSTDIR\\docs\\user"') < rm.indexOf('RMDir "$INSTDIR\\docs"'), 'folders are removed deepest first, without /r');
  ok(rm.indexOf('RMDir "$INSTDIR\\build\\@EEM\\addons"') < rm.indexOf('RMDir "$INSTDIR\\build"'), 'build\\@EEM\\addons before build');
  assert.throws(() => uninstallNsh(['docs\\..\\..\\Windows\\x.dll']), /bad path/, 'a ".." path must be refused');
  assert.throws(() => uninstallNsh(['a"b.txt']), /unsupported character/, 'a quote in a name must be refused'); n += 2;
} finally { fs.rmSync(t, { recursive: true, force: true }); }

console.log('installer_safety: ' + n + ' checks passed');
