'use strict';
// Steam first: where the game and the EEM mod come from, and how the game is started.
//
// 1. Steam itself: HKCU\Software\Valve\Steam SteamPath, else HKLM InstallPath (or the roots a test passes).
//    Every library listed in <steam>/steamapps/libraryfolders.vdf is searched.
// 2. The EEM mod, in this order of preference:
//      workshop  <library>/steamapps/workshop/content/107410/<WORKSHOP_ID>   (subscribed on the Workshop)
//      local     <Arma 3>/@EEM                                              (installed by this app or by hand)
//      bundled   the copy that ships with this app (build/@EEM, or the Workshop folder this app runs from)
//    The Workshop copy wins because Steam keeps it up to date and it is the one other players have; the local
//    copy is then NOT refreshed (two EEMs on one command line would both load). When copies differ (versionStr
//    read from the PBO, else the PBO hash) the caller is told so it can warn.
// 3. The launch: through Steam (steam.exe -applaunch 107410 -noLauncher ...) when steam.exe is found, so the
//    Steam overlay and the ownership check work; directly (arma3_x64.exe) otherwise, or when the setting says so,
//    or when the last session showed BattlEye blocking the extension. -noLauncher skips the BI launcher and, without
//    -useBE, starts the game without BattlEye (BI wiki, Arma 3 startup parameters). Not yet confirmed by a real
//    Steam launch on this build: see docs/LAUNCHER.md "Steam".
//
// WORKSHOP_ID is THE one place the published item id lives (docs/WORKSHOP.md, "The Workshop item"). The item is
// published (3848662766). tools/workshop.cjs reads it from this file for the steamcmd .vdf (publishedfileid), so a
// build UPDATES that item instead of creating a new one; the app's "get the mod" link is workshopUrl() of it.
// EEM_WORKSHOP_ID (environment) is only read when the constant is empty.
import type { Stats } from 'fs';
const fs: typeof import('fs') = require('fs');
const path: typeof import('path') = require('path');
const crypto: typeof import('crypto') = require('crypto');
const { spawnSync }: {
  spawnSync(cmd: string, args: string[], o?: unknown): { status: number | null; stdout: string; stderr: string };
} = require('child_process');

const WORKSHOP_ID = '3848662766';
const ARMA_APP_ID = '107410';

type EemCopy = {
  kind: 'workshop' | 'local' | 'bundled';
  /** Absolute mod folder (the one that holds addons/ and EEM_x64.dll). */
  dir: string;
  pbo: string;
  hasDll: boolean;
  /** versionStr from the PBO's config, '' when not readable. */
  version: string;
  /** sha256 of the PBO, first 12 hex. */
  hash: string;
  signed: boolean;
};

type EemChoice = {
  chosen: EemCopy | null;
  /** Plain sentence: which copy and why. */
  reason: string;
  copies: EemCopy[];
  /** Set when two copies differ: which ones and their versions. */
  mismatch: string;
};

/** The Workshop item id: the constant, else EEM_WORKSHOP_ID, else ''. Digits only. */
function workshopId(env?: Record<string, string | undefined>): string {
  if (/^[0-9]{3,20}$/.test(WORKSHOP_ID)) return WORKSHOP_ID;
  const e = (env || process.env).EEM_WORKSHOP_ID || '';
  return /^[0-9]{3,20}$/.test(e) ? e : '';
}

/** The Workshop page of an item id, '' for a bad id: the app's "get the mod" link. */
function workshopUrl(id: string): string {
  return /^[0-9]{3,20}$/.test(id) ? 'https://steamcommunity.com/sharedfiles/filedetails/?id=' + id : '';
}

function regValue(key: string, name: string): string | null {
  if (process.platform !== 'win32') return null;
  try {
    const r = spawnSync('reg', ['query', key, '/v', name], { encoding: 'utf8', timeout: 2000, windowsHide: true });
    const m = new RegExp(name + '\\s+REG_SZ\\s+(.+)', 'i').exec(r.stdout || '');
    return m ? m[1].trim() : null;
  } catch (_) { return null; }
}

function isDir(p: string): boolean { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } }
function isFile(p: string): boolean { try { return fs.statSync(p).isFile(); } catch (_) { return false; } }

/** Steam's install folders from the registry, existing only. */
function steamRootsFromRegistry(): string[] {
  const out: string[] = [];
  for (const [k, n] of [['HKCU\\Software\\Valve\\Steam', 'SteamPath'], ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'], ['HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath']]) {
    const v = regValue(k, n);
    if (v) {
      const p = path.normalize(v.replace(/\//g, '\\'));
      if (isDir(p) && !out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
    }
  }
  return out;
}

/** A Steam root plus every library its libraryfolders.vdf names (existing, deduplicated). */
function libraries(roots: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (p: string): void => {
    const r = path.resolve(p);
    const k = r.toLowerCase();
    if (seen.has(k) || !isDir(r)) return;
    seen.add(k);
    out.push(r);
  };
  for (const root of roots) {
    add(root);
    let text = '';
    try { text = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8').slice(0, 256 * 1024); } catch (_) { /* no vdf */ }
    const re = /"path"\s+"([^"]+)"/g;
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = re.exec(text)) && n++ < 32) add(m[1].replace(/\\\\/g, '\\'));
  }
  return out;
}

/** steam.exe in the first root that has one, else ''. */
function steamExe(roots: string[]): string {
  for (const r of roots) {
    const e = path.join(r, 'steam.exe');
    if (isFile(e)) return e;
  }
  return '';
}

/** The Arma 3 folder Steam installed, in any library, else ''. */
function steamArma(roots: string[]): string {
  for (const lib of libraries(roots)) {
    const d = path.join(lib, 'steamapps', 'common', 'Arma 3');
    if (isFile(path.join(d, 'arma3_x64.exe'))) return d;
  }
  return '';
}

/** versionStr = "x.y.z" from an (uncompressed) PBO, read in 1 MB slices. */
function pboVersion(pbo: string): string {
  try {
    const buf = fs.readFileSync(pbo);
    const m = /versionStr\s*=\s*"([0-9][0-9A-Za-z.+-]{0,31})"/.exec(buf.toString('latin1'));
    return m ? m[1] : '';
  } catch (_) { return ''; }
}
function pboHash(pbo: string): string {
  try { return crypto.createHash('sha256').update(fs.readFileSync(pbo)).digest('hex').slice(0, 12); } catch (_) { return ''; }
}

function copyAt(kind: EemCopy['kind'], dir: string): EemCopy | null {
  const pbo = path.join(dir, 'addons', 'eem.pbo');
  if (!isFile(pbo)) return null;
  let signed = false;
  try { signed = (fs.readdirSync(path.join(dir, 'addons')) as string[]).some((f) => /^eem\.pbo\..+\.bisign$/i.test(f)); } catch (_) { /* none */ }
  return { kind, dir: path.resolve(dir), pbo, hasDll: isFile(path.join(dir, 'EEM_x64.dll')), version: pboVersion(pbo), hash: pboHash(pbo), signed };
}

/** Every Workshop copy of the EEM item, one per library that has it. */
function workshopCopies(roots: string[], id: string): EemCopy[] {
  if (!id) return [];
  const out: EemCopy[] = [];
  for (const lib of libraries(roots)) {
    const c = copyAt('workshop', path.join(lib, 'steamapps', 'workshop', 'content', ARMA_APP_ID, id));
    if (c) out.push(c);
  }
  return out;
}

/**
 * Which EEM copy the game should load.
 * opts.armaDir + opts.eemFolder = the local install; opts.bundledPbo = the copy shipped with this app.
 * opts.prefer = 'auto' (Workshop first) | 'local' (never the Workshop copy, e.g. a developer build).
 */
function chooseEem(opts: { steamRoots: string[]; armaDir: string; eemFolder: string; bundledPbo: string; id?: string; prefer?: string }): EemChoice {
  const id = opts.id === undefined ? workshopId() : opts.id;
  const copies: EemCopy[] = [];
  for (const w of workshopCopies(opts.steamRoots, id)) copies.push(w);
  const local = opts.armaDir ? copyAt('local', path.join(opts.armaDir, opts.eemFolder)) : null;
  if (local) copies.push(local);
  // Through a junction (Arma 3\!Workshop\@@<name> -> steamapps\workshop\content\107410\<id>, which is how the
  // Arma launcher hands the Workshop copy to the game) the bundled folder IS the Workshop copy: resolve it first.
  const bdirRaw = opts.bundledPbo ? path.dirname(path.dirname(opts.bundledPbo)) : '';
  let bdir = bdirRaw;
  try { if (bdirRaw) bdir = fs.realpathSync(bdirRaw); } catch (_) { /* missing: copyAt reports it */ }
  // This app running from inside a Workshop item (bin/ of steamapps/workshop/content/107410/<id>): its own
  // copy IS the subscribed Workshop copy, whatever WORKSHOP_ID says, so it is used in place, never copied.
  const own = bdir && /[\\/]steamapps[\\/]workshop[\\/]content[\\/]107410[\\/][0-9]{3,20}$/i.test(path.resolve(bdir));
  const bundled = bdir ? copyAt(own ? 'workshop' : 'bundled', bdir) : null;
  if (bundled && !copies.some((c) => c.dir.toLowerCase() === bundled.dir.toLowerCase())) copies.unshift(bundled);

  const tag = (c: EemCopy): string => c.kind + ' ' + (c.version || '?') + ' (' + c.hash + ')';
  const distinct = copies.filter((c, i) => copies.findIndex((x) => x.hash === c.hash) === i);
  const mismatch = distinct.length > 1 ? 'different EEM copies on this PC: ' + distinct.map(tag).join(', ') : '';

  const ws = copies.find((c) => c.kind === 'workshop' && c.hasDll);
  if (ws && opts.prefer !== 'local') {
    return { chosen: ws, copies, mismatch, reason: 'the Steam Workshop copy (subscribed, kept up to date by Steam): ' + ws.dir };
  }
  const why = !id ? 'the Workshop item id is not set yet' : (ws ? 'the setting asks for the local copy' : 'not subscribed on the Steam Workshop (item ' + id + ')');
  if (bundled) return { chosen: Object.assign({}, bundled, { kind: 'bundled' as const }), copies, mismatch, reason: 'the copy shipped with this app, installed into ' + opts.eemFolder + ' in the game folder (' + why + ')' };
  if (local) return { chosen: local, copies, mismatch, reason: 'the copy in the game folder, ' + local.dir + ' (' + why + ')' };
  return { chosen: null, copies, mismatch, reason: 'no EEM copy found: subscribe on the Steam Workshop, or rebuild (python tools/pack_pbo.py)' };
}

/** Is steam.exe running? */
function steamRunning(): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq steam.exe', '/NH', '/FO', 'CSV'], { encoding: 'utf8', timeout: 4000, windowsHide: true });
    return String(r.stdout || '').toLowerCase().indexOf('steam.exe') >= 0;
  } catch (_) { return false; }
}

/**
 * How to start the game. mode: 'auto' (Steam when steam.exe exists) | 'steam' | 'direct'.
 * second = a second instance (-name=...): Steam starts one instance only, so it is always direct.
 * blocked = the last RPT showed BattlEye blocking the extension: direct, which is certain to be BattlEye-free.
 */
function launchPlan(o: { mode: string; steamExe: string; second: boolean; blocked: boolean; foreign?: boolean }): { via: 'steam' | 'direct'; why: string } {
  // -applaunch starts the Arma that Steam installed: another Arma folder chosen in the app is started directly.
  if (o.foreign && o.steamExe && o.mode !== 'direct') return { via: 'direct', why: 'the Arma folder in use is not the one Steam installed, so it is started directly' };
  if (o.second) return { via: 'direct', why: 'a second instance is started directly (Steam runs one copy of the game)' };
  if (o.mode === 'direct') return { via: 'direct', why: 'the setting asks for a direct start' };
  if (!o.steamExe) return { via: 'direct', why: 'Steam was not found on this PC' };
  if (o.blocked && o.mode !== 'steam') return { via: 'direct', why: 'the last session showed BattlEye blocking the extension, so this start bypasses Steam' };
  return { via: 'steam', why: 'through Steam (overlay and ownership check), BattlEye off (-noLauncher without -useBE)' };
}

/** steam.exe arguments for a launch: -applaunch 107410 -noLauncher <game args>. -useBE / -beservice never pass. */
function steamArgs(gameArgv: string[]): string[] {
  const clean = gameArgv.filter((a) => !/^-(usebe|beservice)$/i.test(a) && a.toLowerCase() !== '-nolauncher');
  return ['-applaunch', ARMA_APP_ID, '-noLauncher'].concat(clean);
}

exports.WORKSHOP_ID = WORKSHOP_ID;
exports.ARMA_APP_ID = ARMA_APP_ID;
exports.workshopId = workshopId;
exports.workshopUrl = workshopUrl;
exports.steamRootsFromRegistry = steamRootsFromRegistry;
exports.libraries = libraries;
exports.steamExe = steamExe;
exports.steamArma = steamArma;
exports.pboVersion = pboVersion;
exports.workshopCopies = workshopCopies;
exports.chooseEem = chooseEem;
exports.steamRunning = steamRunning;
exports.launchPlan = launchPlan;
exports.steamArgs = steamArgs;
