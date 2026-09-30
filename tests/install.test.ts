'use strict';
// Installer tests: the install/uninstall/status logic runs against a real
// temporary "game root" on disk, so the file operations are genuinely
// exercised (not mocked). Also asserts the two Workshop-readiness facts that
// the launcher depends on: mod.cpp presence and a packed PBO in build/.
const assert = require('assert');
// Load-bearing module boundary: without an import statement tsc treats the file
// as a global script and `const fs` collides across test files.
import type { Stats } from 'fs';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { installMod, uninstallMod, modStatus, initServerData, serverDataDir, modArg, findArma }: {
  installMod(root: string, srcPbo: string, modName?: string): { ok: boolean; steps: { name: string; ok: boolean; detail: string }[] };
  uninstallMod(root: string, modName?: string): { ok: boolean; detail: string };
  modStatus(root: string, srcPbo: string, modName?: string): { installed: boolean; outdated: boolean; installedAt: string | null; stats: Stats | null };
  initServerData(dir?: string): { ok: boolean; dir: string; detail: string };
  serverDataDir(): string;
  modArg(root: string, modName?: string): string;
  findArma(extra?: string): { ok: boolean; found: string | null; exe: string | null; candidates: string[] };
} = require('../launcher/src/install.ts');

/** Fake game root: an arma3_x64.exe so findArma can accept it, plus build/. */
function makeRoot(tag: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-' + tag + '-'));
  fs.mkdirSync(path.join(root, 'Arma 3'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Arma 3', 'arma3_x64.exe'), 'MZ');
  return path.join(root, 'Arma 3');
}

/** A build tree shaped like the repo's build/@EEM. */
function makeBuild(tag: string): string {
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-build-' + tag + '-'));
  const addons = path.join(b, '@EEM', 'addons');
  fs.mkdirSync(addons, { recursive: true });
  fs.writeFileSync(path.join(addons, 'eem.pbo'), 'PBOv1');
  fs.writeFileSync(path.join(b, '@EEM', 'mod.cpp'), 'name = "x";\n');
  return b;
}

async function test(): Promise<string> {
  const repoRoot = path.resolve(__dirname, '..');

  // ---- install / status / uninstall round trip -------------------------
  {
    const game = makeRoot('inst');
    const build = makeBuild('inst');
    const src = path.join(build, '@EEM', 'addons', 'eem.pbo');

    const before = modStatus(game, src);
    assert.strictEqual(before.installed, false, 'nothing installed initially');
    assert.strictEqual(before.outdated, false, 'not installed means not outdated');

    const r = installMod(game, src);
    assert.strictEqual(r.ok, true, 'install succeeds: ' + JSON.stringify(r.steps.filter((s) => !s.ok)));
    const names = r.steps.map((s) => s.name);
    assert.ok(names.indexOf('game-root') >= 0, 'install reports game-root');
    assert.ok(names.indexOf('addons') >= 0, 'install reports addons');
    assert.ok(names.indexOf('mod.cpp') >= 0, 'install reports mod.cpp (required for a GAME DIR mod)');

    // Files really landed.
    const pbo = path.join(game, '@EEM', 'addons', 'eem.pbo');
    assert.ok(fs.existsSync(pbo), 'eem.pbo exists in the game root');
    assert.strictEqual(fs.readFileSync(pbo, 'utf8'), 'PBOv1', 'pbo content copied verbatim');
    assert.ok(fs.existsSync(path.join(game, '@EEM', 'mod.cpp')), 'mod.cpp exists (name/author for the mod folder)');

    const after = modStatus(game, src);
    assert.strictEqual(after.installed, true, 'status now reports installed');
    assert.strictEqual(after.outdated, false, 'a fresh install is not outdated');
    assert.ok(after.installedAt, 'installedAt is set');

    // An older installed copy IS reported as outdated.
    const old = new Date(Date.now() - 120000);
    fs.utimesSync(pbo, old, old);
    const stale = modStatus(game, src);
    assert.strictEqual(stale.outdated, true, 'a stale installed pbo is reported outdated');

    // Re-install refreshes it and is idempotent.
    const again = installMod(game, src);
    assert.strictEqual(again.ok, true, 're-install succeeds');
    assert.strictEqual(modStatus(game, src).outdated, false, 're-install clears the outdated flag');

    // Uninstall is clean and idempotent.
    const un = uninstallMod(game);
    assert.strictEqual(un.ok, true, 'uninstall ok');
    assert.strictEqual(fs.existsSync(path.join(game, '@EEM')), false, '@EEM folder removed');
    const un2 = uninstallMod(game);
    assert.strictEqual(un2.ok, true, 'uninstall is idempotent when absent');

    // A custom mod name is honoured (coexists with other mods).
    const r2 = installMod(game, src, '@EEM-test');
    assert.ok(fs.existsSync(path.join(game, '@EEM-test', 'addons', 'eem.pbo')), 'custom mod name honoured');
    assert.ok(fs.existsSync(path.join(game, '@EEM-test', 'mod.cpp')), 'custom mod name gets mod.cpp');
    uninstallMod(game, '@EEM-test');

    fs.rmSync(path.dirname(game), { recursive: true, force: true });
    fs.rmSync(build, { recursive: true, force: true });
  }

  // ---- failure paths are reported, never thrown ------------------------
  {
    const r = installMod(path.join(os.tmpdir(), 'eem-does-not-exist-xyz'), 'C:\\nope\\eem.pbo');
    assert.strictEqual(r.ok, false, 'a missing game root fails');
    assert.strictEqual(r.steps[0].name, 'game-root', 'the failing step is named');

    const game = makeRoot('fail');
    const r2 = installMod(game, path.join(os.tmpdir(), 'eem-missing-src.pbo'));
    assert.strictEqual(r2.ok, false, 'a missing source pbo fails');
    assert.ok(r2.steps.some((s) => s.name === 'source-pbo' && !s.ok), 'the source-pbo step is reported failed');
    fs.rmSync(path.dirname(game), { recursive: true, force: true });
  }

  // ---- mod names are confined to a plain @Folder under the game root ----
  {
    const game = makeRoot('conf');
    const build = makeBuild('conf');
    const src = path.join(build, '@EEM', 'addons', 'eem.pbo');
    const victim = path.join(path.dirname(game), 'victim');
    fs.mkdirSync(victim, { recursive: true });
    fs.writeFileSync(path.join(victim, 'keep.txt'), 'keep');
    for (const evil of ['..', '../victim', '..\victim', '@../../victim', '@..\..\victim', '.', '', '@', 'EEM', '@a/b', 'C:\Windows', '@' + 'x'.repeat(70)]) {
      if (evil === '') continue;
      const u = uninstallMod(game, evil);
      assert.strictEqual(u.ok, false, 'uninstall refuses "' + evil.slice(0, 16) + '": ' + u.detail);
      const i = installMod(game, src, evil);
      assert.strictEqual(i.ok, false, 'install refuses "' + evil.slice(0, 16) + '"');
      assert.strictEqual(i.steps[0].name, 'mod-name', 'the refusal is reported as the mod-name step');
      assert.strictEqual(modStatus(game, src, evil).installed, false, 'status never looks outside the game root');
    }
    assert.ok(fs.existsSync(path.join(victim, 'keep.txt')), 'nothing outside the game root was touched');
    assert.ok(fs.existsSync(path.join(game, 'arma3_x64.exe')), 'the game folder itself was not touched');
    const okInstall = installMod(game, src, '@EEM-alt_1.2');
    assert.strictEqual(okInstall.ok, true, 'a plain @Folder with . _ - is accepted');
    assert.strictEqual(uninstallMod(game, '@EEM-alt_1.2').ok, true, 'and removed');
    fs.rmSync(path.dirname(game), { recursive: true, force: true });
    fs.rmSync(build, { recursive: true, force: true });
  }

  // ---- server data dir is idempotent and separate from the mod ---------
  {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-data-'));
    const a = initServerData(d);
    assert.strictEqual(a.ok, true, 'init data ok');
    assert.ok(fs.existsSync(path.join(d, 'README.txt')), 'data dir gets a README');
    fs.writeFileSync(path.join(d, 'session-x.jsonl'), '{"op":1}');
    const b = initServerData(d);
    assert.strictEqual(b.ok, true, 'init data is idempotent');
    assert.ok(fs.existsSync(path.join(d, 'session-x.jsonl')), 'existing data is NOT clobbered');
    assert.ok(fs.existsSync(path.join(d, 'README.txt')), 'README not rewritten');
    fs.rmSync(d, { recursive: true, force: true });
    assert.strictEqual(typeof serverDataDir(), 'string', 'serverDataDir returns a path');
  }

  // ---- mod argument ----------------------------------------------------
  {
    assert.strictEqual(modArg('C:\\x'), '-mod=@EEM', 'default mod arg');
    assert.strictEqual(modArg('C:\\x', '@EEM-alt'), '-mod=@EEM-alt', 'custom mod arg');
  }

  // ---- detection -------------------------------------------------------
  {
    const game = makeRoot('find');
    const f = findArma(game);
    assert.strictEqual(f.ok, true, 'findArma accepts an explicit path');
    assert.strictEqual(f.found, game, 'findArma reports the root it found');
    assert.ok(f.exe && f.exe.endsWith('arma3_x64.exe'), 'findArma reports the exe');
    assert.ok(Array.isArray(f.candidates) && f.candidates.length > 0, 'findArma lists what it probed');
    fs.rmSync(path.dirname(game), { recursive: true, force: true });
    const none = findArma(path.join(os.tmpdir(), 'eem-nope-here'));
    assert.ok(Array.isArray(none.candidates), 'a failed detection still returns candidates');
  }

  // ---- Workshop readiness of the repo itself ---------------------------
  {
    // A game-dir mod is unusable without mod.cpp, and the launcher copies it
    // from next to the pbo. Fail loudly here rather than at install time.
    assert.ok(fs.existsSync(path.join(repoRoot, 'tools', 'mod.cpp')), 'tools/mod.cpp exists (copied as @EEM/mod.cpp)');
    // versionStr must exist and match the server EEM_VERSION, or every client
    // fails the major-version gate once the addon actually reports a version.
    const cfg = fs.readFileSync(path.join(repoRoot, 'addon', 'config.cpp'), 'utf8');
    const proto = fs.readFileSync(path.join(repoRoot, 'server', 'src', 'protocol.ts'), 'utf8');
    // assert.ok() is not typed as an assertion function here, so narrow by hand.
    const vm = /versionStr\s*=\s*"([^"]+)"/.exec(cfg);
    const sm = /EEM_VERSION\s*=\s*'([^']+)'/.exec(proto);
    const vAdd = vm ? vm[1] : null;
    const vSrv = sm ? sm[1] : null;
    assert.ok(vAdd, 'addon config.cpp declares versionStr');
    assert.ok(vSrv, 'server declares EEM_VERSION');
    assert.strictEqual(vAdd, vSrv,
      'addon versionStr (' + vAdd + ') must equal server EEM_VERSION (' + vSrv + ')');
    // The mod prefix/author file is what Steam shows.
    const modcpp = fs.readFileSync(path.join(repoRoot, 'tools', 'mod.cpp'), 'utf8');
    assert.ok(/name\s*=/.test(modcpp), 'mod.cpp has a name');
    assert.ok(/author\s*=/.test(modcpp), 'mod.cpp has an author');
  }

  return 'installer: detect, install, outdated detection, re-install, uninstall, failure paths, data dir, versionStr==EEM_VERSION OK';
}

module.exports = { test };
