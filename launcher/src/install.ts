'use strict';
// EEM installer — everything the launcher needs to put EEM on a machine.
//
// Pure-ish: no sockets, no UI. Every function returns a plain result object so
// tests/launcher.test.ts can exercise it against a temp directory without
// touching a real Arma install.
//
// The `import type` below is load-bearing for the module boundary: without any
// import statement tsc treats this file as a GLOBAL SCRIPT and its `const fs`
// collides with every other file's.
import type { Stats } from 'fs';
//
// Scope note: a Workshop-distributed PLAYER only needs the mod (subscribe, and
// -mod=@EEM). The full install path below is for HOSTS, who also need the
// server. See docs/WORKSHOP.md.
const nodeFs: typeof import('fs') = require('fs');
const nodePath: typeof import('path') = require('path');
const nodeOs: typeof import('os') = require('os');
const { spawnSync }: {
  spawnSync(cmd: string, args: string[], o?: unknown): { status: number | null; stdout: string; stderr: string };
} = require('child_process');

// The launcher server and this module both need fs/path; alias them so the
// names do not collide when both are required into the same process.
const fs = nodeFs;
const path = nodePath;
const os = nodeOs;

/** Where Arma 3 usually lives, most specific first. */
const ARMA_CANDIDATES = [
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma 3',
  'C:\\Program Files\\Steam\\steamapps\\common\\Arma 3',
  'D:\\SteamLibrary\\steamapps\\common\\Arma 3',
  'E:\\SteamLibrary\\steamapps\\common\\Arma 3',
  'F:\\SteamLibrary\\steamapps\\common\\Arma 3'
];

type Installed = { ok: boolean; found: string | null; exe: string | null; candidates: string[] };

/** Locate an Arma 3 install by probing known paths. */
function findArma(extra?: string): Installed {
  const candidates = (extra ? [extra] : []).concat(ARMA_CANDIDATES);
  for (const c of candidates) {
    const exe = path.join(c, 'arma3_x64.exe');
    if (fs.existsSync(exe)) return { ok: true, found: c, exe, candidates };
  }
  return { ok: false, found: null, exe: null, candidates };
}

/** Resolve the Steam install path from the registry (best effort, Windows). */
function findSteamViaRegistry(): string | null {
  if (process.platform !== 'win32') return null;
  const r = spawnSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const m = /SteamPath\s+REG_SZ\s+(.+)/i.exec(r.stdout || '');
  if (!m) return null;
  const p = m[1].trim();
  return fs.existsSync(path.join(p, 'steamapps', 'common', 'Arma 3')) ? p : null;
}

/** Everything a mod folder needs, relative to the game root. */
function modFiles(gameRoot: string, modName: string): { dir: string; rel: string[] } {
  return {
    dir: path.join(gameRoot, modName),
    rel: ['mod.cpp', path.join('addons', 'eem.pbo')]
  };
}

type Step = { name: string; ok: boolean; detail: string };

/** A mod folder name: '@' then letters, digits, dot, underscore, dash. No
 *  separator, no drive, no '..' segment can be spelled with this alphabet. */
const MOD_NAME_RE = /^@[A-Za-z0-9_.-]{1,64}$/;

/** Is this an acceptable @Folder name? */
function validModName(name: unknown): boolean {
  return typeof name === 'string' && MOD_NAME_RE.test(name);
}

/**
 * The absolute directory of a mod folder, or null when the name is not a plain
 * @Folder or the result would not sit DIRECTLY under the game root.
 *
 * The regexp is the first guard and the containment check is the second, on
 * purpose: this string is handed to rmSync({recursive}).
 */
function modDirIn(gameRoot: string, name: string): string | null {
  if (!validModName(name)) return null;
  const root = path.resolve(gameRoot);
  const dir = path.resolve(root, name);
  if (path.dirname(dir) !== root) return null;
  return dir;
}

/**
 * Install (or refresh) the @EEM mod into an Arma 3 game root.
 *
 * `srcPbo` must be an already-packed eem.pbo — packing lives in
 * tools/pack_pbo.py, which needs Python, so the launcher builds the PBO only
 * when a packer is available and otherwise installs what it was given.
 */
function installMod(gameRoot: string, srcPbo: string, modName?: string): { ok: boolean; steps: Step[] } {
  const name = modName || '@EEM';
  const steps: Step[] = [];
  const safeDir = modDirIn(gameRoot, name);
  if (!safeDir) {
    steps.push({ name: 'mod-name', ok: false, detail: 'invalid mod folder name: ' + String(name).slice(0, 80) });
    return { ok: false, steps };
  }
  const dir = safeDir;

  if (!fs.existsSync(gameRoot)) {
    steps.push({ name: 'game-root', ok: false, detail: 'not found: ' + gameRoot });
    return { ok: false, steps };
  }
  steps.push({ name: 'game-root', ok: true, detail: gameRoot });

  if (!fs.existsSync(srcPbo)) {
    steps.push({ name: 'source-pbo', ok: false, detail: 'missing: ' + srcPbo });
    return { ok: false, steps };
  }
  steps.push({ name: 'source-pbo', ok: true, detail: path.basename(srcPbo) + ' (' + fs.statSync(srcPbo).size + ' bytes)' });

  try {
    fs.mkdirSync(path.join(dir, 'addons'), { recursive: true });
    fs.copyFileSync(srcPbo, path.join(dir, 'addons', 'eem.pbo'));
    steps.push({ name: 'addons', ok: true, detail: path.join(name, 'addons', 'eem.pbo') });
  } catch (e) {
    steps.push({ name: 'addons', ok: false, detail: e instanceof Error ? e.message : String(e) });
    return { ok: false, steps };
  }

  // mod.cpp is required for a GAME DIR mod: it supplies the folder name/author.
  const modCpp = path.join(path.dirname(srcPbo), '..', 'mod.cpp');
  if (fs.existsSync(modCpp)) {
    try {
      fs.copyFileSync(modCpp, path.join(dir, 'mod.cpp'));
      steps.push({ name: 'mod.cpp', ok: true, detail: 'written' });
    } catch (e) {
      steps.push({ name: 'mod.cpp', ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  } else {
    steps.push({ name: 'mod.cpp', ok: false, detail: 'not found next to the pbo: ' + modCpp });
  }
  return { ok: steps.every((s) => s.ok), steps };
}

/** Remove an installed mod folder. Reports what it did, never throws. */
function uninstallMod(gameRoot: string, modName?: string): { ok: boolean; detail: string } {
  const name = modName || '@EEM';
  const dir = modDirIn(gameRoot, name);
  if (!dir) return { ok: false, detail: 'invalid-mod-name: ' + String(name).slice(0, 80) };
  if (!fs.existsSync(dir)) return { ok: true, detail: 'nothing to remove (' + name + ' absent)' };
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: true, detail: 'removed ' + dir };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Is the mod present and newer than the source PBO? Drives "needs update". */
function modStatus(gameRoot: string, srcPbo: string, modName?: string): { installed: boolean; outdated: boolean; installedAt: string | null; stats: Stats | null } {
  const name = modName || '@EEM';
  const modDir = modDirIn(gameRoot, name);
  if (!modDir) return { installed: false, outdated: false, installedAt: null, stats: null };
  const target = path.join(modDir, 'addons', 'eem.pbo');
  if (!fs.existsSync(target)) return { installed: false, outdated: false, installedAt: null, stats: null };
  let outdated = false;
  let st: Stats | null = null;
  try {
    st = fs.statSync(target);
    if (fs.existsSync(srcPbo)) outdated = fs.statSync(srcPbo).mtimeMs > st.mtimeMs;
  } catch (_) { outdated = false; }
  return { installed: true, outdated, installedAt: st ? st.mtime.toISOString() : null, stats: st };
}

/**
 * Where a host's server data lives. Separate from the mod: uninstalling the mod
 * must never touch recorded ops/snapshots.
 */
function serverDataDir(): string {
  const base = process.env.EEM_DATA || path.join(os.homedir(), 'EEM', 'data');
  return base;
}

/** Create the server data dir and a starter config. Idempotent. */
function initServerData(dir?: string): { ok: boolean; dir: string; detail: string } {
  const d = dir || serverDataDir();
  try {
    fs.mkdirSync(d, { recursive: true });
    const readme = path.join(d, 'README.txt');
    if (!fs.existsSync(readme)) {
      fs.writeFileSync(readme,
        'EEM server data.\n\n' +
        'session-*.jsonl  append-only op log (crash recovery)\n' +
        'snapshots-*.json snapshot ring\n\n' +
        'Safe to delete only if you do not care about mission history.\n', 'utf8');
    }
    return { ok: true, dir: d, detail: fs.readdirSync(d).length + ' entr(y|ies)' };
  } catch (e) {
    return { ok: false, dir: d, detail: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Build the -mod= argument list. A GAME DIR mod (@EEM) can coexist with other
 * mods, so we only ever add our own folder.
 */
function modArg(gameRoot: string, modName?: string): string {
  return '-mod=' + (modName || '@EEM');
}

module.exports = {
  ARMA_CANDIDATES, findArma, findSteamViaRegistry, installMod, uninstallMod,
  validModName, modDirIn, modStatus, serverDataDir, initServerData, modArg
};
