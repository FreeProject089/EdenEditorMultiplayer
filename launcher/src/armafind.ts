'use strict';
// Find EVERY Arma 3 install on this PC (not just the first), so the launcher/installers can offer a choice.
//
// Sources, in this order: the Bohemia registry keys, the Steam registry (HKCU/HKLM) with every library listed in
// libraryfolders.vdf, then a BOUNDED probe of the usual folders on each FIXED drive:
//   X:\SteamLibrary\steamapps\common\Arma 3   X:\Steam\...   X:\Program Files (x86)\Steam\...   X:\Games\Arma 3
// Fixed drives only (never network or removable), a time limit, never a recursive scan.
// The Steam main install (under the registry's Steam root) is listed first. Options exist so tests can use fake folders.
import type { Stats } from 'fs';
const fs: typeof import('fs') = require('fs');
const path: typeof import('path') = require('path');
const { spawnSync }: {
  spawnSync(cmd: string, args: string[], o?: unknown): { status: number | null; stdout: string; stderr: string };
} = require('child_process');

type ArmaInstall = { path: string; drive: string; version: string | null; steamMain: boolean; source: string };
type FindAllOpts = { drives?: string[]; steamRoots?: string[]; bohemia?: string[]; deadlineMs?: number };

/** Fixed drives only, e.g. ['C:', 'D:']. Asking Windows is limited to 3 s. */
function fixedDrives(): string[] {
  if (process.platform !== 'win32') return [];
  const ps = "[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' } | ForEach-Object { $_.Name }";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 3000 });
  return (r.stdout || '').split(/\r?\n/).map((x: string) => x.trim().slice(0, 2)).filter((x: string) => /^[A-Za-z]:$/.test(x));
}

function regValue(key: string, name: string): string | null {
  if (process.platform !== 'win32') return null;
  const r = spawnSync('reg', ['query', key, '/v', name], { encoding: 'utf8', timeout: 2000 });
  const m = new RegExp(name + '\\s+REG_SZ\\s+(.+)', 'i').exec(r.stdout || '');
  return m ? m[1].trim() : null;
}

/** The Steam root itself plus every library in <steam>/steamapps/libraryfolders.vdf. */
function steamLibraries(steam: string): string[] {
  const out = [steam];
  try {
    const text = fs.readFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8');
    for (const m of text.matchAll(/"path"\s+"([^"]+)"/g)) out.push(m[1].replace(/\\\\/g, '\\'));
  } catch (_) { /* no vdf */ }
  return out;
}

/** "build N" from Steam's appmanifest_107410.acf for a Steam install; null for any other (the exe version is not read). */
function version(dir: string): string | null {
  try {
    const acf = path.join(path.dirname(path.dirname(dir)), 'appmanifest_107410.acf');
    const m = /"buildid"\s+"(\d+)"/.exec(fs.readFileSync(acf, 'utf8'));
    return m ? 'build ' + m[1] : null;
  } catch (_) { return null; }
}

function findArmaAll(o?: FindAllOpts): ArmaInstall[] {
  const opt = o || {};
  const t0 = Date.now();
  const limit = opt.deadlineMs === undefined ? 4000 : opt.deadlineMs;
  const seen = new Set<string>();
  const list: ArmaInstall[] = [];
  let steamRoots: string[] = [];
  if (opt.steamRoots) steamRoots = opt.steamRoots.slice();
  else {
    for (const [k, n] of [['HKCU\\Software\\Valve\\Steam', 'SteamPath'], ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath']]) {
      const v = regValue(k, n);
      if (v) steamRoots.push(v.replace(/\//g, '\\'));
    }
  }
  const mainCommon = steamRoots.length ? path.join(path.normalize(steamRoots[0]), 'steamapps', 'common').toLowerCase() : '';
  const add = (dir: string | null, source: string): void => {
    if (!dir) return;
    const d = path.normalize(dir).replace(/[\\/]+$/, '');
    const key = d.toLowerCase();
    if (seen.has(key) || !fs.existsSync(path.join(d, 'arma3_x64.exe'))) return;
    seen.add(key);
    const m = /^[A-Za-z]:/.exec(d);
    list.push({ path: d, drive: m ? m[0].toUpperCase() : '', version: version(d), steamMain: !!mainCommon && key.startsWith(mainCommon), source });
  };
  const boh = opt.bohemia || [regValue('HKLM\\SOFTWARE\\WOW6432Node\\Bohemia Interactive\\Arma 3', 'main'), regValue('HKLM\\SOFTWARE\\Bohemia Interactive\\Arma 3', 'main')].filter(Boolean) as string[];
  for (const b of boh) add(b, 'bohemia-registry');
  for (const r of steamRoots) for (const lib of steamLibraries(r)) add(path.join(lib, 'steamapps', 'common', 'Arma 3'), 'steam');
  const sub = [['SteamLibrary', 'steamapps', 'common', 'Arma 3'], ['Steam', 'steamapps', 'common', 'Arma 3'],
    ['Program Files (x86)', 'Steam', 'steamapps', 'common', 'Arma 3'], ['Program Files', 'Steam', 'steamapps', 'common', 'Arma 3'],
    ['Games', 'Arma 3'], ['Arma 3']];
  for (const dr of (opt.drives || fixedDrives())) {
    for (const sd of sub) {
      if (Date.now() - t0 > limit) break;
      add(path.join(dr.length === 2 ? dr + '\\' : dr, ...sd), 'drive-scan');
    }
  }
  list.sort((a, b) => Number(b.steamMain) - Number(a.steamMain));
  return list;
}

exports.findArmaAll = findArmaAll;
exports.fixedDrives = fixedDrives;
