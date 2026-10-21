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
const { discoverAll }: {
  discoverAll(o: { armaDir: string; steamRoots?: string[]; launcherDir?: string | null }): {
    key: string; name: string; source: string; origin: string; folder: string; workshopId: string; path: string; arg: string; sizeBytes: number;
  }[];
} = require('../launcher/src/modsources.ts');
const { installMod, uninstallMod, modStatus, initServerData, serverDataDir, modArg, findArma, staleRootDll }: {
  installMod(root: string, srcPbo: string, modName?: string, srcDll?: string): { ok: boolean; steps: { name: string; ok: boolean; detail: string }[] };
  uninstallMod(root: string, modName?: string): { ok: boolean; detail: string };
  modStatus(root: string, srcPbo: string, modName?: string, srcDll?: string): {
    installed: boolean; outdated: boolean; installedAt: string | null; stats: Stats | null;
    pboInstalled: boolean; extensionInstalled: boolean; extensionOutdated: boolean; staleRootDll: string | null;
  };
  staleRootDll(root: string): string | null;
  initServerData(dir?: string): { ok: boolean; dir: string; detail: string };
  serverDataDir(): string;
  modArg(root: string, modName?: string): string;
  findArma(extra?: string): { ok: boolean; found: string | null; exe: string | null; candidates: string[] };
} = require('../launcher/src/install.ts');
const { findArmaAll }: {
  findArmaAll(o?: { drives?: string[]; steamRoots?: string[]; bohemia?: string[]; deadlineMs?: number }): { path: string; drive: string; version: string | null; steamMain: boolean; source: string }[];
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
  fs.writeFileSync(path.join(b, '@EEM', 'EEM_x64.dll'), 'MZ-dll-v1');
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
    assert.ok(names.indexOf('extension') >= 0, 'install reports the extension');
    assert.strictEqual(fs.readFileSync(path.join(game, '@EEM', 'EEM_x64.dll'), 'utf8'), 'MZ-dll-v1', 'the DLL is copied INTO the mod folder');
    assert.strictEqual(fs.existsSync(path.join(game, 'EEM_x64.dll')), false, 'nothing is ever written to the Arma root');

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

    fs.utimesSync(pbo, new Date(), new Date());

    // The DLL: a missing or older/different copy is never reported as installed/current.
    const dll = path.join(game, '@EEM', 'EEM_x64.dll');
    const srcDllFile = path.join(build, '@EEM', 'EEM_x64.dll');
    assert.strictEqual(modStatus(game, src).extensionInstalled, true, 'extension reported installed');
    fs.writeFileSync(srcDllFile, 'MZ-dll-v2-bigger');
    const dllOld = modStatus(game, src);
    assert.strictEqual(dllOld.extensionOutdated, true, 'a different/newer built DLL marks the extension outdated');
    assert.strictEqual(dllOld.outdated, true, 'and the mod as a whole outdated');
    fs.rmSync(dll);
    const noDll = modStatus(game, src);
    assert.strictEqual(noDll.installed, false, 'a PBO without the DLL is NOT reported installed');
    assert.strictEqual(noDll.pboInstalled, true, 'but the PBO is seen');
    assert.strictEqual(noDll.extensionInstalled, false, 'and the missing extension is named');
    installMod(game, src);
    assert.strictEqual(fs.readFileSync(dll, 'utf8'), 'MZ-dll-v2-bigger', 'reinstall refreshes the DLL');

    // Re-install refreshes it and is idempotent.
    const again = installMod(game, src);
    assert.strictEqual(again.ok, true, 're-install succeeds');
    assert.strictEqual(modStatus(game, src).outdated, false, 're-install clears the outdated flag');

    // Uninstall is clean and idempotent.
    // A stale DLL in the root is DETECTED and REPORTED, never deleted.
    assert.strictEqual(staleRootDll(game), null, 'no stale root DLL initially');
    fs.writeFileSync(path.join(game, 'EEM_x64.dll'), 'old');
    assert.strictEqual(staleRootDll(game), path.join(game, 'EEM_x64.dll'), 'a root DLL is detected');
    assert.strictEqual(modStatus(game, src).staleRootDll, path.join(game, 'EEM_x64.dll'), 'status reports it');
    const withStale = installMod(game, src);
    assert.ok(withStale.steps.some((x) => x.name === 'root-dll' && /stale/.test(x.detail)), 'install reports the stale root DLL');
    assert.ok(fs.existsSync(path.join(game, 'EEM_x64.dll')), 'the stale root DLL is NOT deleted');
    fs.rmSync(path.join(game, 'EEM_x64.dll'));

    const un = uninstallMod(game);
    assert.strictEqual(un.ok, true, 'uninstall ok');
    assert.strictEqual(fs.existsSync(path.join(game, '@EEM')), false, '@EEM folder removed (DLL included)');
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
    // No DLL in the build: refused, and NOTHING is written.
    const bare = makeBuild('nodll');
    fs.rmSync(path.join(bare, '@EEM', 'EEM_x64.dll'));
    const r3 = installMod(game, path.join(bare, '@EEM', 'addons', 'eem.pbo'));
    assert.strictEqual(r3.ok, false, 'a build without the extension is refused');
    assert.ok(r3.steps.some((x) => x.name === 'source-dll' && !x.ok), 'the source-dll step is reported failed');
    assert.strictEqual(fs.existsSync(path.join(game, '@EEM')), false, 'a refused install writes nothing');
    fs.rmSync(bare, { recursive: true, force: true });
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

  // ---- mod sources: every place Arma reads mods from ---------------------
  {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-src-'));
    const steam = path.join(base, 'Steam');
    const lib2 = path.join(base, 'SteamLibrary2');
    const arma = path.join(steam, 'steamapps', 'common', 'Arma 3');
    const mk = (dir: string, files: Record<string, string>): void => {
      fs.mkdirSync(path.join(dir, 'addons'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'addons', 'x.pbo'), 'PBOPBOPBO');
      for (const k of Object.keys(files)) fs.writeFileSync(path.join(dir, k), files[k]);
    };
    // 1. @folder in the game dir
    mk(path.join(arma, '@CBA_A3'), { 'mod.cpp': 'name = "CBA A3 nice";\n' });
    // 3. workshop content in the main library and in a second one named by libraryfolders.vdf
    fs.mkdirSync(path.join(steam, 'steamapps'), { recursive: true });
    fs.writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'),
      '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"' + steam.replace(/\\/g, '\\\\') + '"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"' + lib2.replace(/\\/g, '\\\\') + '"\n\t}\n}\n');
    mk(path.join(steam, 'steamapps', 'workshop', 'content', '107410', '111'), { 'meta.cpp': 'publishedid = 111;\nname = "Main Library Mod";\n' });
    mk(path.join(lib2, 'steamapps', 'workshop', 'content', '107410', '222'), { 'meta.cpp': 'publishedid = 222;\nname = "Second Library Mod";\n' });
    // a workshop folder that is not an Arma mod (no addons) and a non-numeric one
    fs.mkdirSync(path.join(steam, 'steamapps', 'workshop', 'content', '107410', '333'), { recursive: true });
    fs.mkdirSync(path.join(steam, 'steamapps', 'workshop', 'content', '107410', 'junk', 'addons'), { recursive: true });
    // 2. !Workshop link to the main-library mod (a junction/symlink; a copy elsewhere is not one)
    fs.mkdirSync(path.join(arma, '!Workshop'), { recursive: true });
    let linked = true;
    try { fs.symlinkSync(path.join(steam, 'steamapps', 'workshop', 'content', '107410', '111'), path.join(arma, '!Workshop', '@Main Library Mod'), 'junction'); } catch (_) { linked = false; }
    // 4. BI launcher data: an installed Steam item known only there, a user folder, a known local mod
    const ld = path.join(base, 'Arma 3 Launcher');
    fs.mkdirSync(ld, { recursive: true });
    const elsewhere = path.join(base, 'elsewhere', 'Item');
    mk(elsewhere, { 'meta.cpp': 'name = "Elsewhere";\n' });
    fs.writeFileSync(path.join(ld, 'Steam.json'), JSON.stringify({ Extensions: [
      { Id: 'steam:111', DisplayName: 'Main Library Mod (launcher)', ExtensionPath: path.join(steam, 'steamapps', 'workshop', 'content', '107410', '111'), FileSystemSpaceRequired: 5000 },
      { Id: 'steam:444', DisplayName: 'Only the launcher knows', ExtensionPath: elsewhere, FileSystemSpaceRequired: 777 }
    ] }));
    const userDir = path.join(base, 'MyMods');
    mk(path.join(userDir, '@Mine'), {});
    const known = path.join(base, 'Loose', 'Known');
    mk(known, {});
    fs.writeFileSync(path.join(ld, 'Local.json'), JSON.stringify({ autodetectionDirectories: [], userDirectories: [{ Path: userDir }], knownLocalMods: [known] }));

    const all = discoverAll({ armaDir: arma, launcherDir: ld });
    const byName = (n: string) => all.find((m) => m.name === n);
    const local = byName('CBA A3 nice');
    assert.ok(local && local.source === 'local' && local.arg === '@CBA_A3' && local.folder === '@CBA_A3', 'game-folder @mod: local, -mod=@CBA_A3');
    const main = all.find((m) => m.workshopId === '111');
    assert.ok(main, 'workshop 111 found');
    assert.strictEqual(all.filter((m) => m.workshopId === '111').length, 1, 'the same mod reached through !Workshop, the library and the launcher is listed ONCE');
    if (main) {
      assert.strictEqual(main.source, 'workshop', 'workshop source');
      assert.strictEqual(main.name, 'Main Library Mod', 'the name comes from meta.cpp');
      assert.strictEqual(main.arg, linked ? '!Workshop\\@Main Library Mod' : main.path, 'the !Workshop link is preferred on the command line when it exists');
      assert.ok(main.sizeBytes > 0, 'size is reported');
    }
    const second = all.find((m) => m.workshopId === '222');
    assert.ok(second && second.name === 'Second Library Mod' && second.arg === second.path, 'a second Steam library (libraryfolders.vdf) is scanned; absolute path used');
    assert.ok(!all.some((m) => m.workshopId === '333' || m.name === 'junk'), 'workshop folders without addons or non-numeric are not mods');
    const only = all.find((m) => m.workshopId === '444');
    assert.ok(only && only.origin === 'BI launcher' && only.sizeBytes === 777, 'a mod only the BI launcher knows is listed, with its size');
    assert.ok(all.find((m) => m.name === 'Mine' || m.name === '@Mine'), 'a mod in a BI launcher user directory is listed');
    assert.ok(all.find((m) => m.path === known), 'a BI launcher known local mod is listed');
    for (const m of all) assert.ok(!/[;"]/.test(m.arg), 'no entry can break the -mod= list: ' + m.arg);
    // Without the launcher dir the launcher-only entries disappear, the rest stays.
    const noLauncher = discoverAll({ armaDir: arma });
    assert.ok(!noLauncher.some((m) => m.workshopId === '444'), 'no launcher dir: launcher-only entries are absent');
    assert.ok(noLauncher.some((m) => m.workshopId === '222'), 'no launcher dir: libraries still scanned');
    // Garbage in the launcher files degrades to fewer entries, never a throw.
    fs.writeFileSync(path.join(ld, 'Steam.json'), '{not json');
    fs.writeFileSync(path.join(ld, 'Local.json'), '[1,2,');
    assert.ok(discoverAll({ armaDir: arma, launcherDir: ld }).some((m) => m.name === 'CBA A3 nice'), 'corrupt launcher files do not break discovery');
    assert.deepStrictEqual(discoverAll({ armaDir: path.join(base, 'nothing-here') }), [], 'a missing game dir is an empty list');
    fs.rmSync(base, { recursive: true, force: true });
  }

  // ---- two Workshop mods that both say publishedid = 0 stay two mods -------
  {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-src0-'));
    const arma = path.join(base, 'Arma 3');
    for (const id of ['901', '902']) {
      const d = path.join(base, 'ws', id);
      fs.mkdirSync(path.join(d, 'addons'), { recursive: true });
      fs.writeFileSync(path.join(d, 'meta.cpp'), 'protocol = 1;\npublishedid = 0;\nname = "Reupload ' + id + '";\n');
      fs.mkdirSync(path.join(arma, '!Workshop'), { recursive: true });
      try { fs.symlinkSync(d, path.join(arma, '!Workshop', '@Reupload ' + id), 'junction'); } catch (_) { /* no link right: skip below */ }
    }
    const all0 = discoverAll({ armaDir: arma });
    if (fs.existsSync(path.join(arma, '!Workshop', '@Reupload 901'))) {
      assert.deepStrictEqual(all0.map((m) => m.workshopId).sort(), ['901', '902'], 'publishedid = 0 is not an id: the folder name is, and both mods are listed');
    }
    fs.rmSync(base, { recursive: true, force: true });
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

  // ---- several installs: every one is found, Steam main first, no duplicates -------
  {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-multi-'));
    const mk = (p: string): string => { fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'arma3_x64.exe'), ''); return p; };
    const steam = path.join(base, 'Steam');
    const main = mk(path.join(steam, 'steamapps', 'common', 'Arma 3'));
    const lib2 = path.join(base, 'lib2');
    const viaLib = mk(path.join(lib2, 'steamapps', 'common', 'Arma 3'));
    const vdf = ['"libraryfolders"', '{', '\t"1"', '\t{', '\t\t"path"\t\t"' + lib2.split('\\').join('\\\\') + '"', '\t}', '}', ''].join('\n');
    fs.writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), vdf);
    fs.writeFileSync(path.join(steam, 'steamapps', 'appmanifest_107410.acf'), ['"AppState"', '{', '\t"buildid"\t\t"12345"', '}', ''].join('\n'));
    const drive = path.join(base, 'X');
    const scanned = mk(path.join(drive, 'SteamLibrary', 'steamapps', 'common', 'Arma 3'));
    const games = mk(path.join(drive, 'Games', 'Arma 3'));
    const boh = mk(path.join(base, 'Bohemia', 'Arma 3'));
    fs.mkdirSync(path.join(drive, 'Steam', 'steamapps', 'common', 'Arma 3'), { recursive: true }); // folder without the exe: not an install
    const all = findArmaAll({ drives: [drive], steamRoots: [steam], bohemia: [boh, boh] });
    const paths = all.map((x) => x.path.toLowerCase());
    for (const want of [main, viaLib, scanned, games, boh]) assert.ok(paths.includes(path.normalize(want).toLowerCase()), 'found ' + want);
    assert.strictEqual(all.length, 5, 'exactly the five real installs, the exe-less folder and the duplicate are not listed');
    assert.strictEqual(all[0].path.toLowerCase(), path.normalize(main).toLowerCase(), 'the Steam main install comes first');
    assert.strictEqual(all[0].steamMain, true, 'and is flagged as the Steam main install');
    assert.strictEqual(all[0].version, 'build 12345', 'the Steam build id is the version when readable');
    assert.strictEqual(all.filter((x) => x.steamMain).length, 1, 'only one is the Steam main install');
    assert.strictEqual(all.find((x) => x.path === path.normalize(games))?.source, 'drive-scan', 'drive scan results say so');
    assert.deepStrictEqual(findArmaAll({ drives: [], steamRoots: [], bohemia: [] }), [], 'nothing found is an empty list');
    assert.deepStrictEqual(findArmaAll({ drives: [drive], steamRoots: [], bohemia: [], deadlineMs: -1 }), [], 'a spent time budget stops the drive scan');
    fs.rmSync(base, { recursive: true, force: true });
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
