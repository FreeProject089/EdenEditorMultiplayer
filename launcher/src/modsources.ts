// Every place Arma 3 gets mods from, read into ONE list.
//
// The launcher used to look only at @folders in the game directory, which on a
// machine with 52 Workshop mods showed two entries (@EEM and @EEM-TEST). Arma
// itself takes mods from four places, and so does this scan:
//
//   1. @folders in the game directory                      source 'local'
//   2. <game>/!Workshop/@Name  (the links the BI launcher
//      makes to Workshop content)                          source 'workshop'
//   3. steamapps/workshop/content/107410/<id> of EVERY Steam library folder
//      (libraryfolders.vdf lists them)                     source 'workshop'
//   4. what the BI launcher itself knows, in
//      %LOCALAPPDATA%/Arma 3 Launcher/: Steam.json (installed Workshop items
//      with names and sizes), UGC.json (their install dirs), Local.json (user
//      directories and local mods added by hand)           source 'launcher'
//
// Everything is READ-ONLY and tolerant: a missing file, a truncated JSON or an
// unreadable folder yields fewer entries, never a throw.
//
// SECURITY: the `arg` of an entry (the value that goes into -mod=) is derived
// here from the disk scan and nowhere else. A request can toggle an entry by key
// but can never supply its path.
//
// Format of the BI launcher files was read from a real machine (Steam.json,
// UGC.json). Local.json was EMPTY on that machine, so the shapes accepted for
// userDirectories / knownLocalMods / autodetectionDirectories are a tolerant
// guess (strings, or objects with a Path/path/Directory field): unverified.
'use strict';

const fs = require('node:fs');
const path = require('node:path');

export interface DiscoveredMod {
  /** Same identity the toggle uses: workshopId, else folder, else name. */
  key: string;
  name: string;
  source: 'local' | 'workshop' | 'launcher';
  /** Human label of where it was found. */
  origin: string;
  /** '@Folder' when the game directory holds it, else ''. */
  folder: string;
  workshopId: string;
  /** Absolute directory. */
  path: string;
  /** The value for -mod= (relative to the game dir when it can be). */
  arg: string;
  sizeBytes: number;
}

export interface SourceOpts {
  armaDir: string;
  /** Extra Steam library roots (the folder that contains steamapps). */
  steamRoots?: string[];
  /** The BI launcher data directory, or null/'' to skip it. */
  launcherDir?: string | null;
}

const WORKSHOP_APP = '107410';
const MAX_MODS = 512;
const MAX_FILES_PER_MOD = 4000;

function readText(file: string, max: number): string {
  let fd = -1;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(max);
    const n = fs.readSync(fd, buf, 0, max, 0);
    return buf.toString('utf8', 0, n);
  } catch (_) {
    return '';
  } finally {
    if (fd >= 0) { try { fs.closeSync(fd); } catch (_) { /* nothing */ } }
  }
}

function readJson(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch (_) { return null; }
}

function isDir(p: string): boolean {
  try { return fs.statSync(p).isDirectory(); } catch (_) { return false; }
}

/** An Arma mod folder holds an addons directory (or at least a .pbo). */
function looksLikeMod(dir: string): boolean {
  return isDir(path.join(dir, 'addons')) || isDir(path.join(dir, 'Addons'));
}

/** A value that is safe to put on a command line inside -mod=a;b. */
function argSafe(s: string): boolean {
  return typeof s === 'string' && s.length > 0 && s.length < 400 && !/[;"\r\n\x00<>|&`$]/.test(s);
}

/** name = "..." out of meta.cpp / mod.cpp text. */
function cppField(text: string, field: string): string {
  const m = new RegExp('(?:^|[\\s;])' + field + '\\s*=\\s*"([^"]*)"', 'i').exec(text);
  return m ? m[1].trim() : '';
}

const sizeCache = new Map<string, { at: number; size: number }>();

/** Total bytes under a directory, bounded. Cached on the directory's mtime so a
 *  list of 50 mods is not re-walked on every request. */
function dirSize(dir: string): number {
  let key = dir;
  try { key = dir + '|' + fs.statSync(dir).mtimeMs; } catch (_) { return 0; }
  const hit = sizeCache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.size;
  let total = 0;
  let files = 0;
  const stack: string[] = [dir];
  while (stack.length && files < MAX_FILES_PER_MOD) {
    const d = stack.pop() as string;
    let ents: import('fs').Dirent[] = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { continue; }
    for (const e of ents) {
      if (files >= MAX_FILES_PER_MOD) break;
      const full = path.join(d, e.name);
      try {
        if (e.isDirectory()) stack.push(full);
        else { total += fs.statSync(full).size; files += 1; }
      } catch (_) { /* vanished */ }
    }
  }
  sizeCache.set(key, { at: Date.now(), size: total });
  return total;
}

/** The folder names of every Steam library, from libraryfolders.vdf. */
function libraryRoots(steamRoot: string): string[] {
  const out: string[] = [];
  const text = readText(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), 256 * 1024);
  const re = /"path"\s+"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && out.length < 32) out.push(m[1].replace(/\\\\/g, '\\'));
  return out;
}

/** <root>/steamapps/common/Arma 3 -> <root>, when the game sits in a library. */
function steamRootOfGame(armaDir: string): string | null {
  const parts = path.resolve(armaDir).split(/[\\/]/);
  const i = parts.map((p: string) => p.toLowerCase()).lastIndexOf('steamapps');
  if (i <= 0) return null;
  return parts.slice(0, i).join(path.sep) || null;
}

/** Every Steam root worth probing, deduplicated, existing only. */
function steamRoots(o: SourceOpts): string[] {
  const seeds: string[] = [];
  const own = steamRootOfGame(o.armaDir);
  if (own) seeds.push(own);
  for (const r of o.steamRoots || []) if (typeof r === 'string' && r) seeds.push(r);
  const all: string[] = [];
  const seen = new Set<string>();
  const add = (r: string): void => {
    const k = path.resolve(r).toLowerCase();
    if (seen.has(k) || !isDir(r)) return;
    seen.add(k);
    all.push(path.resolve(r));
  };
  for (const s of seeds) {
    add(s);
    for (const l of libraryRoots(s)) add(l);
  }
  return all;
}

function str(v: unknown): string { return typeof v === 'string' ? v : ''; }

function pathField(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return str(o.Path) || str(o.path) || str(o.Directory) || str(o.directory) || str(o.FullPath) || str(o.ExtensionPath);
  }
  return '';
}

/** Scan a directory whose children are @mods. */
function childMods(dir: string): string[] {
  let ents: string[] = [];
  try { ents = fs.readdirSync(dir); } catch (_) { return []; }
  const out: string[] = [];
  for (const e of ents.sort()) {
    if (!e.startsWith('@')) continue;
    const full = path.join(dir, e);
    if (isDir(full) && looksLikeMod(full)) out.push(full);
  }
  return out;
}

function discoverAll(o: SourceOpts): DiscoveredMod[] {
  const armaDir = path.resolve(o.armaDir);
  const out: DiscoveredMod[] = [];
  const byId = new Map<string, DiscoveredMod>();
  const byPath = new Map<string, DiscoveredMod>();

  const pathKey = (p: string): string => {
    let r = p;
    try { r = fs.realpathSync(p); } catch (_) { /* keep as given */ }
    return path.resolve(r).toLowerCase();
  };

  function add(m: Omit<DiscoveredMod, 'key' | 'sizeBytes'> & { sizeBytes?: number }): DiscoveredMod | null {
    if (out.length >= MAX_MODS) return null;
    const pk = pathKey(m.path);
    const existing = (m.workshopId && byId.get(m.workshopId)) || byPath.get(pk);
    if (existing) {
      // The same mod reached through a second door: keep the first entry, fill gaps.
      if (!existing.workshopId && m.workshopId) { existing.workshopId = m.workshopId; existing.key = m.workshopId; byId.set(m.workshopId, existing); }
      if (!existing.sizeBytes && m.sizeBytes) existing.sizeBytes = m.sizeBytes;
      if (m.name && existing.name === path.basename(existing.path)) existing.name = m.name;
      byPath.set(pk, existing);
      return existing;
    }
    const e: DiscoveredMod = {
      key: m.workshopId || m.folder || m.name,
      name: m.name, source: m.source, origin: m.origin, folder: m.folder,
      workshopId: m.workshopId, path: m.path, arg: m.arg,
      sizeBytes: m.sizeBytes || 0
    };
    out.push(e);
    byPath.set(pk, e);
    if (m.workshopId) byId.set(m.workshopId, e);
    return e;
  }

  function nameOf(dir: string, fallback: string): { name: string; id: string } {
    const meta = readText(path.join(dir, 'meta.cpp'), 8192);
    const cpp = readText(path.join(dir, 'mod.cpp'), 8192);
    // publishedid = 0 appears in real meta.cpp files (locally re-uploaded mods): not an id.
    const raw = (/publishedid\s*=\s*(\d{1,20})/i.exec(meta) || [])[1] || '';
    const id = /^0+$/.test(raw) ? '' : raw;
    const name = cppField(meta, 'name') || cppField(cpp, 'name') || fallback;
    return { name, id };
  }

  // 1. @folders in the game directory.
  for (const full of childMods(armaDir)) {
    const folder = path.basename(full);
    if (!argSafe(folder)) continue;
    const n = nameOf(full, folder);
    add({ name: n.name, source: 'local', origin: 'game folder', folder, workshopId: '', path: full, arg: folder });
  }

  // 2. !Workshop links (junctions/symlinks to the Workshop content).
  const wsLinks = path.join(armaDir, '!Workshop');
  for (const full of childMods(wsLinks)) {
    const folder = path.basename(full);
    let real = full;
    try { real = fs.realpathSync(full); } catch (_) { /* keep */ }
    const n = nameOf(real, folder);
    const idFromDir = /^\d{1,20}$/.test(path.basename(real)) ? path.basename(real) : '';
    const arg = '!Workshop\\' + folder;
    if (!argSafe(arg)) continue;
    add({ name: n.name, source: 'workshop', origin: '!Workshop', folder: '', workshopId: idFromDir || n.id, path: real, arg });
  }

  // 3. Workshop content of every Steam library.
  const roots = steamRoots(o);
  for (const r of roots) {
    const content = path.join(r, 'steamapps', 'workshop', 'content', WORKSHOP_APP);
    let ids: string[] = [];
    try { ids = fs.readdirSync(content); } catch (_) { continue; }
    for (const id of ids.sort()) {
      if (!/^\d{1,20}$/.test(id)) continue;
      const full = path.join(content, id);
      if (!isDir(full) || !looksLikeMod(full)) continue;
      const n = nameOf(full, id);
      add({ name: n.name, source: 'workshop', origin: 'Steam library', folder: '', workshopId: id, path: full, arg: full });
    }
  }

  // 4. What the BI launcher knows.
  const ld = o.launcherDir;
  if (ld && isDir(ld)) {
    const steam = readJson(path.join(ld, 'Steam.json')) as { Extensions?: unknown } | null;
    const exts = steam && Array.isArray(steam.Extensions) ? steam.Extensions : [];
    for (const x of exts.slice(0, MAX_MODS)) {
      if (!x || typeof x !== 'object') continue;
      const r = x as Record<string, unknown>;
      const id = (/^steam:(\d{1,20})$/.exec(str(r.Id)) || [])[1] || '';
      const p = str(r.ExtensionPath);
      const dn = str(r.DisplayName) || str(r.ModMetadataName);
      const sz = Number(r.FileSystemSpaceRequired) || 0;
      const known = id ? byId.get(id) : undefined;
      if (known) {
        if (!known.sizeBytes && sz) known.sizeBytes = sz;
        if (dn && known.name === known.workshopId) known.name = dn;
        continue;
      }
      if (!p || !isDir(p) || !looksLikeMod(p)) continue;
      const rel = path.dirname(p).toLowerCase() === wsLinks.toLowerCase() ? '!Workshop\\' + path.basename(p) : p;
      add({ name: dn || path.basename(p), source: 'workshop', origin: 'BI launcher', folder: '', workshopId: id, path: p, arg: rel, sizeBytes: sz });
    }
    const ugc = readJson(path.join(ld, 'UGC.json')) as { Items?: unknown } | null;
    const items = ugc && Array.isArray(ugc.Items) ? ugc.Items : [];
    for (const it of items.slice(0, MAX_MODS)) {
      if (!it || typeof it !== 'object') continue;
      const r = it as Record<string, unknown>;
      const dir = str(r.InstallDir);
      const id = String(r.PublishedId || '');
      if (!dir || !/^\d{1,20}$/.test(id) || byId.has(id) || !isDir(dir) || !looksLikeMod(dir)) continue;
      const n = nameOf(dir, id);
      add({ name: n.name, source: 'workshop', origin: 'BI launcher', folder: '', workshopId: id, path: dir, arg: dir });
    }
    const local = readJson(path.join(ld, 'Local.json')) as Record<string, unknown> | null;
    if (local && typeof local === 'object') {
      for (const f of ['autodetectionDirectories', 'userDirectories']) {
        const arr = Array.isArray(local[f]) ? (local[f] as unknown[]) : [];
        for (const d of arr.slice(0, 32)) {
          const dir = pathField(d);
          if (!dir || !isDir(dir)) continue;
          const dirs = looksLikeMod(dir) ? [dir] : childMods(dir);
          for (const m of dirs) {
            const n = nameOf(m, path.basename(m));
            if (!argSafe(m)) continue;
            add({ name: n.name, source: 'launcher', origin: 'BI launcher folder', folder: '', workshopId: '', path: m, arg: m });
          }
        }
      }
      const known = Array.isArray(local.knownLocalMods) ? (local.knownLocalMods as unknown[]) : [];
      for (const d of known.slice(0, MAX_MODS)) {
        const dir = pathField(d);
        if (!dir || !isDir(dir) || !looksLikeMod(dir) || !argSafe(dir)) continue;
        const n = nameOf(dir, path.basename(dir));
        add({ name: n.name, source: 'launcher', origin: 'BI launcher local mod', folder: '', workshopId: '', path: dir, arg: dir });
      }
    }
  }

  for (const m of out) {
    if (!m.sizeBytes) m.sizeBytes = dirSize(m.path);
    if (!m.key) m.key = m.name;
  }
  return out;
}

module.exports = { discoverAll, libraryRoots, steamRootOfGame, dirSize, looksLikeMod };
