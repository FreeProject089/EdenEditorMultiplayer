// Launcher-side mod management: what is available, what is enabled, and how to
// hand that set to Arma 3.
//
// Three sources feed one enabled-set, because a user can legitimately want any
// combination:
//   - @mod folders sitting in the Arma 3 directory (scanLocalMods)
//   - a preset exported by the Arma launcher (readModPreset on uploaded text)
//   - our own persisted choice (this file)
//
// PERSISTENCE: one JSON file, written atomically, and treated as untrusted on
// read. A truncated or hand-edited file must degrade to "no mods selected"
// rather than crash the launcher at boot.
'use strict';

import type { PresetMod, LocalMod } from '../../server/src/armamods.ts';
const fs = require('node:fs');
const path = require('node:path');
import type { DiscoveredMod, SourceOpts } from './modsources.ts';
const modsources: {
  discoverAll(o: SourceOpts): DiscoveredMod[];
} = require('./modsources.ts');
const armamods: {
  scanLocalMods(dir: string): LocalMod[];
  readModPreset(content: string): { mods: PresetMod[]; meta: { isPreset: boolean; modCount: number; reject?: string } };
  inspectModPreset(content: string): { isPreset: boolean; modCount: number; reject?: string };
  writeModPreset(mods: PresetMod[], opts?: { title?: string }): string;
  buildModArgument(mods: { folder?: string; name?: string }[], opts?: { includeEem?: boolean; eemFolder?: string }): string;
  toModEntries(mods: PresetMod[]): { name: string; version: string; workshopId: string }[];
  looksLikeArmaRoot(dir: string): boolean;
} = require('../../server/src/armamods.ts');

/** One entry of the enabled set, as stored. */
interface EnabledMod {
  /** @folder when known, else '' (Workshop-only mods have no local folder). */
  folder: string;
  name: string;
  /** Steam Workshop id, '' when unknown. */
  workshopId: string;
  source: 'steam' | 'local';
  enabled: boolean;
}

interface ModState {
  v: 1;
  updatedAt: number;
  mods: EnabledMod[];
  /** Arguments appended to the Arma command line (profiles, debug flags). */
  extraArgs: string[];
  /**
   * Named activation sets: a name and a list of enabled mod keys. Not Arma
   * launcher presets (those are imported into `mods`).
   *
   * Optional: older state files have no such field.
   */
  activationSets?: ActivationSet[];
}

interface ActivationSet {
  name: string;
  /** Mod keys, same identity as the toggle: workshopId, else folder, else name. */
  keys: string[];
  updatedAt: number;
}

const MAX_SETS = 32;
const MAX_SET_KEYS = 512;
const MAX_SET_NAME = 40;

const MAX_ITEMS = 512;

function stateFile(dataDir: string): string {
  return path.join(dataDir, 'launcher-mods.json');
}

function sanitiseEntry(raw: unknown): EnabledMod | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const name = typeof o.name === 'string' ? o.name.trim().slice(0, 160) : '';
  if (!name) return null;
  const folderRaw = typeof o.folder === 'string' ? o.folder.trim() : '';
  // A folder becomes part of a command line, so it is validated, not trusted.
  // Leading @, no path separator, no shell characters (a space is allowed: the
  // Workshop folders carry their title).
  const folder = /^@[A-Za-z0-9_. -]+$/.test(folderRaw) ? folderRaw : '';
  const idRaw = typeof o.workshopId === 'string' ? o.workshopId : '';
  const workshopId = /^[0-9]{1,20}$/.test(idRaw) ? idRaw : '';
  return {
    folder,
    name,
    workshopId,
    source: o.source === 'steam' ? 'steam' : 'local',
    enabled: o.enabled !== false
  };
}

/** Read the persisted state. Never throws: a bad file means "nothing enabled". */
/**
 * Read activation sets out of untrusted JSON (the file is user-writable and
 * feeds a command line). Names are displayed, so they are length-capped and
 * stripped of control characters; keys are capped and filtered. A missing
 * `activationSets` yields an empty list.
 */
function readSets(raw: unknown): ActivationSet[] {
  if (!Array.isArray(raw)) return [];
  const out: ActivationSet[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_SETS)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string'
      ? rec.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, MAX_SET_NAME)
      : '';
    if (!name) continue;
    // Two sets with the same name would make "apply by name" ambiguous.
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const keys = Array.isArray(rec.keys)
      ? rec.keys
          .filter((k: unknown): k is string => typeof k === 'string')
          .map((k: string) => k.trim().slice(0, 200))
          .filter((k: string) => k.length > 0 && !/[;&|`$><]/.test(k))
          .slice(0, MAX_SET_KEYS)
      : [];
    out.push({ name, keys, updatedAt: Number(rec.updatedAt) || 0 });
  }
  return out;
}

/** Persist an activation set, replacing one of the same name. */
function saveSet(state: ModState, name: unknown, keys: unknown): { ok: true; sets: ActivationSet[] } | { ok: false; error: string } {
  const clean = typeof name === 'string'
    ? name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, MAX_SET_NAME)
    : '';
  if (!clean) return { ok: false, error: 'set name is empty' };
  const list = Array.isArray(keys)
    ? keys
        .filter((k: unknown): k is string => typeof k === 'string')
        .map((k: string) => k.trim().slice(0, 200))
        .filter((k: string) => k.length > 0 && !/[;&|`$><]/.test(k))
        .slice(0, MAX_SET_KEYS)
    : [];
  const sets = (state.activationSets || []).filter(
    (s) => s.name.toLowerCase() !== clean.toLowerCase()
  );
  sets.unshift({ name: clean, keys: list, updatedAt: Date.now() });
  state.activationSets = sets.slice(0, MAX_SETS);
  return { ok: true, sets: state.activationSets };
}

/** Remove an activation set by name. The other sets and every mod flag stay as they are. */
function deleteSet(state: ModState, name: unknown): { ok: true; sets: ActivationSet[] } | { ok: false; error: string } {
  if (typeof name !== 'string' || !name.trim()) return { ok: false, error: 'set name is required' };
  const want = name.trim().toLowerCase();
  const before = state.activationSets || [];
  const after = before.filter((s) => s.name.toLowerCase() !== want);
  if (after.length === before.length) return { ok: false, error: `no such activation set: ${name}` };
  state.activationSets = after;
  return { ok: true, sets: after };
}

/** Turn an activation set into the enabled-flag list the toggle path uses. */
function applySet(state: ModState, name: unknown): { ok: true; enabled: string[] } | { ok: false; error: string } {
  if (typeof name !== 'string' || !name.trim()) return { ok: false, error: 'set name is required' };
  const set = (state.activationSets || []).find((s) => s.name.toLowerCase() === name.trim().toLowerCase());
  if (!set) return { ok: false, error: `no such activation set: ${name}` };
  const want = new Set(set.keys);
  const enabled: string[] = [];
  for (const m of state.mods) {
    const k = m.workshopId || m.folder || m.name;
    const on = want.has(k);
    m.enabled = on;
    if (on) enabled.push(k);
  }
  return { ok: true, enabled };
}

function readState(dataDir: string): ModState {
  const empty: ModState = { v: 1, updatedAt: 0, mods: [], extraArgs: [], activationSets: [] };
  let raw = '';
  try {
    raw = fs.readFileSync(stateFile(dataDir), 'utf8');
  } catch (_) {
    return empty;
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) return empty;
    const mods = Array.isArray(parsed.mods)
      ? parsed.mods.slice(0, MAX_ITEMS).map(sanitiseEntry).filter((m: EnabledMod | null): m is EnabledMod => !!m)
      : [];
    const extraArgs = Array.isArray(parsed.extraArgs)
      ? parsed.extraArgs
          .filter((a: unknown): a is string => typeof a === 'string')
          .map((a: string) => a.trim().slice(0, 64))
          .filter((a: string) => a.length > 0 && !/[;&|`$><]/.test(a))
          .slice(0, 16)
      : [];
    return { v: 1, updatedAt: Number(parsed.updatedAt) || 0, mods, extraArgs, activationSets: readSets(parsed.activationSets) };
  } catch (_) {
    return empty;
  }
}

/** Write atomically: temp file then rename, so a crash cannot truncate it. */
function writeState(dataDir: string, st: ModState): { ok: boolean; error?: string } {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const target = stateFile(dataDir);
    const tmp = target + '.tmp';
      // The persisted fields are listed by name (st also carries runtime fields
      // from mergeDiscovered). A field added to ModState must be added here too,
      // or it is silently dropped on save.
      fs.writeFileSync(tmp, JSON.stringify({
        v: 1,
        updatedAt: Date.now(),
        mods: st.mods,
        extraArgs: st.extraArgs,
        activationSets: readSets(st.activationSets)
      }, null, 2));
    fs.renameSync(tmp, target);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Merge newly discovered mods into the stored set, preserving the user's
 * enabled/disabled choices. Discovery is additive: it never silently enables a
 * mod the user turned off, and never deletes one that vanished from the scan
 * (it keeps showing as "not found", which is more useful than it disappearing).
 */
function mergeDiscovered(state: ModState, discovered: { folder: string; name: string; workshopId: string; source: 'steam' | 'local' }[]): ModState {
  const byKey = new Map<string, EnabledMod>();
  const keyOf = (m: { folder: string; name: string; workshopId: string }): string =>
    m.workshopId ? 'w:' + m.workshopId : (m.folder ? 'f:' + m.folder.toLowerCase() : 'n:' + m.name.toLowerCase());
  for (const m of state.mods) byKey.set(keyOf(m), m);
  for (const d of discovered.slice(0, MAX_ITEMS)) {
    const key = keyOf(d);
    const existing = byKey.get(key);
    if (existing) {
      // Refresh the label, keep the choice.
      existing.name = d.name || existing.name;
      continue;
    }
    const entry: EnabledMod = {
      folder: d.folder,
      name: d.name,
      workshopId: d.workshopId,
      source: d.source,
      // New discoveries are off by default: never enable mods behind the user's back.
      enabled: false
    };
    byKey.set(key, entry);
  }
  return { ...state, mods: Array.from(byKey.values()).slice(0, MAX_ITEMS) };
}

/** What the state needs to know about a discovered mod. */
function asEntry(d: DiscoveredMod): { folder: string; name: string; workshopId: string; source: 'steam' | 'local' } {
  return {
    folder: d.folder && /^@[A-Za-z0-9_. -]+$/.test(d.folder) ? d.folder : '',
    name: d.name || d.folder || d.workshopId,
    workshopId: d.workshopId,
    source: d.workshopId ? 'steam' : 'local'
  };
}

/** Find the disk entry for a stored mod: workshop id, then folder, then name. */
function findDiscovered(list: DiscoveredMod[], m: { folder: string; name: string; workshopId: string }): DiscoveredMod | null {
  if (m.workshopId) {
    const w = list.find((d) => d.workshopId === m.workshopId);
    if (w) return w;
  }
  if (m.folder) {
    const f = list.find((d) => d.folder && d.folder.toLowerCase() === m.folder.toLowerCase());
    if (f) return f;
  }
  return list.find((d) => !d.workshopId && !d.folder && d.name === m.name) || null;
}

/** Name part of the duplicate test (case, spaces and punctuation ignored). '' = never merged by name (a name with
 *  no Latin letter or digit, e.g. Cyrillic, must not collapse with every other such mod). */
function dupName(m: { name: string; folder: string }): string {
  return String(m.name || m.folder || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9]+/g, '');
}
/** Two rows are copies of one mod when they have the same name and at most one Workshop id between them (a Workshop
 *  CBA and a local @CBA_A3). Two different Workshop items with the same title stay two mods. */
function sameMod(a: { workshopId: string; name: string; folder: string }, b: { workshopId: string; name: string; folder: string }): boolean {
  const n = dupName(a);
  if (!n || n !== dupName(b)) return false;
  return !a.workshopId || !b.workshopId || a.workshopId === b.workshopId;
}

/** Where the launcher reads mods from besides the game folder. */
interface MoreSources { steamRoots?: string[]; launcherDir?: string | null }

/** Everything the mods page needs in one payload. */
function describe(dataDir: string, armaDir: string, eemFolder: string, more?: MoreSources) {
  const local = armamods.scanLocalMods(armaDir);
  const discovered = modsources.discoverAll({ armaDir, steamRoots: more && more.steamRoots, launcherDir: more && more.launcherDir });
  const state = mergeDiscovered(readState(dataDir), discovered.map(asEntry));
  const enabled = state.mods.filter((m: { enabled: boolean }) => m.enabled);

  // -mod= comes from the DISK scan only (d.arg), never from stored text. An
  // enabled mod that is not on disk (typically one imported from a preset) has
  // no path to hand Arma and is counted as needing the preset.
  // EEM is the first entry, once: the copy the caller chose (Steam first). Every other copy of EEM found on
  // disk (a local @EEM, the !Workshop link, the Steam library folder, an @EEM-TEST) is skipped even if it
  // is ticked, and a second copy of the same mod (same Workshop id, or same name) is skipped too.
  const args: string[] = [eemFolder];
  const seen = new Set<string>([eemFolder.toLowerCase()]);
  const onLine: DiscoveredMod[] = [];
  const TEST_VARIANT = new Set(['@eem-test', '@eem_test', '@eemtest']);
  let onCli = 0;
  let needsPreset = 0;
  for (const m of enabled) {
    const d = findDiscovered(discovered, m);
    if (!d || !d.arg) { needsPreset += 1; continue; }
    const k = d.arg.toLowerCase();
    if (d.isEem || TEST_VARIANT.has(k) || seen.has(k)) continue;
    if (onLine.some((x) => sameMod(x, d))) continue;
    seen.add(k);
    onLine.push(d);
    args.push(d.arg);
    onCli += 1;
  }

  // Display: EEM copies are not mod rows (the page shows one fixed "EEM (required)" row), and duplicates
  // collapse into the first row, which carries `copies`.
  const rows = state.mods.map((m) => {
    const d = findDiscovered(discovered, m);
    return Object.assign({}, m, {
      origin: d ? d.origin : 'preset',
      sizeBytes: d ? d.sizeBytes : 0,
      path: d ? d.path : '',
      onDisk: !!d,
      isEem: !!(d && d.isEem) || /^@eem(?:[-_ ]?test)?$/i.test(m.folder || ''),
      copies: 1,
      dupOf: ''
    });
  });
  type RowT = (typeof rows)[number];
  const groups: RowT[][] = [];
  for (const r of rows) {
    if (r.isEem) continue;
    const g = groups.find((x) => x.every((y) => sameMod(y, r)));
    if (g) g.push(r); else groups.push([r]);
  }
  const keyOfRow = (r: RowT): string => r.workshopId || r.folder || r.name;
  for (const g of groups) {
    if (g.length < 2) continue;
    // The row shown is an enabled one when there is one: its checkbox then tells the truth. The others point at it
    // (dupOf); the page toggles the whole group together.
    const shown = g.find((r) => r.enabled) || g[0];
    for (const r of g) { if (r === shown) r.copies = g.length; else r.dupOf = keyOfRow(shown); }
  }
  const eemCopies = discovered.filter((d) => d.isEem).map((d) => ({ origin: d.origin, path: d.path, workshopId: d.workshopId }));

  return {
    armaDir,
    eemFolder,
    eemCopies,
    localMods: local,
    discovered: discovered.map((d) => ({
      key: d.key, name: d.name, source: d.source, origin: d.origin, folder: d.folder,
      workshopId: d.workshopId, path: d.path, sizeBytes: d.sizeBytes, isEem: !!d.isEem
    })),
    mods: rows,
    enabledCount: enabled.length,
    modArg: args.join(';'),
    // An enabled mod with no path on this machine cannot be on the -mod= line.
    onCommandLine: onCli,
    needsPreset,
    extraArgs: state.extraArgs,
    activationSets: (state.activationSets || []).map((s) => ({
      name: s.name,
      updatedAt: s.updatedAt,
      size: s.keys.length,
      // How many mods the set would enable now (uninstalled ones are skipped).
      applicable: s.keys.filter((k) => state.mods.some((m) => (m.workshopId || m.folder || m.name) === k)).length
    })),
    persistNote: state.updatedAt ? new Date(state.updatedAt).toISOString() : null
  };
}

/** Turn a preset into a set of (disabled) entries ready to be merged. */
function entriesFromPreset(mods: PresetMod[]): { folder: string; name: string; workshopId: string; source: 'steam' | 'local' }[] {
  return mods.slice(0, MAX_ITEMS).map((m) => ({
    folder: '',
    name: String(m.name).slice(0, 160),
    workshopId: /^[0-9]{1,20}$/.test(m.workshopId || '') ? m.workshopId : '',
    source: (m.source === 'steam' ? 'steam' : 'local') as 'steam' | 'local'
  }));
}

/** Build the preset file the Arma launcher will import. */
function exportPreset(mods: { name: string; workshopId: string; source: string }[]): string {
  return armamods.writeModPreset(
    mods.map((m) => ({
      name: String(m.name || '').slice(0, 160),
      workshopId: /^[0-9]{1,20}$/.test(m.workshopId || '') ? m.workshopId : '',
      source: m.source === 'steam' ? ('steam' as const) : ('local' as const)
    })),
    { title: 'Arma 3' }
  );
}

/**
 * Parse an uploaded preset. Named `preset` (not `parsePreset`) so the caller
 * reads as mods.preset(text).
 *
 * The file is identified by content, never by name (exports get renamed). A
 * non-preset is rejected with a reason the UI shows, rather than importing
 * zero mods.
 */
function preset(content: string): { ok: boolean; mods: PresetMod[]; reason?: string; modCount?: number } {
  if (typeof content !== 'string' || content.length === 0) {
    return { ok: false, mods: [], reason: 'empty file' };
  }
  if (content.length > 8 * 1024 * 1024) {
    return { ok: false, mods: [], reason: 'file is implausibly large (>8 MiB)' };
  }
  const meta = armamods.inspectModPreset(content);
  if (!meta.isPreset) {
    return { ok: false, mods: [], reason: meta.reject || 'not an Arma 3 launcher preset' };
  }
  const { mods: parsed } = armamods.readModPreset(content);
  return { ok: true, mods: parsed, modCount: parsed.length };
}


// ---- terrains --------------------------------------------------------------
/** The terrains that ship with the game, by worldName (what `worldName` returns
 *  in Eden and what the lobby carries). `dlc` is only a label. */
const OFFICIAL_TERRAINS: { world: string; dlc: string }[] = [
  { world: 'Altis', dlc: 'Arma 3' },
  { world: 'Stratis', dlc: 'Arma 3' },
  { world: 'Malden', dlc: 'Arma 3: Malden' },
  { world: 'Tanoa', dlc: 'Arma 3: Apex' },
  { world: 'Enoch', dlc: 'Arma 3: Contact' },
  { world: 'VR', dlc: 'Arma 3' }
];

const HEADER_BYTES = 256 * 1024;

/**
 * The names of the .wrp files listed in a PBO header. A PBO starts with a
 * table of entries (name, then five little-endian uint32), ended by an entry
 * with an empty name, so the terrain a mod adds is found WITHOUT unpacking the
 * archive: a terrain PBO is gigabytes and only its first bytes are read.
 * A file that does not parse yields [], never a throw and never a guess.
 */
function pboWorlds(file: string): string[] {
  let fd = -1;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(HEADER_BYTES);
    const n = fs.readSync(fd, buf, 0, HEADER_BYTES, 0);
    const out: string[] = [];
    let pos = 0;
    const cstr = (): string | null => {
      const end = buf.indexOf(0, pos);
      if (end < 0 || end >= n) return null;
      const s = buf.toString('latin1', pos, end);
      pos = end + 1;
      return s;
    };
    for (let guard = 0; guard < 8192 && pos < n; guard++) {
      const name = cstr();
      if (name === null || pos + 20 > n) break;
      const method = buf.readUInt32LE(pos);
      pos += 20;
      if (name === '') {
        // The first empty entry may carry product properties ("Vers"): skip the
        // key/value strings up to the empty key. Any other empty entry ends the table.
        if (method !== 0x56657273) break;
        for (let i = 0; i < 64; i++) { const k = cstr(); if (k === null || k === '') break; if (cstr() === null) break; }
        continue;
      }
      const m = /([^\\/]+)\.wrp$/i.exec(name);
      if (m) out.push(m[1]);
    }
    return out;
  } catch (_) {
    return [];
  } finally {
    if (fd >= 0) { try { fs.closeSync(fd); } catch (_) { /* nothing to close */ } }
  }
}

/** Terrains available on this machine: the official ones, and the ones found in
 *  the addons of the @mod folders next to the game. Read-only. */
function scanTerrains(armaDir: string): { world: string; label: string; source: 'official' | 'mod'; mod: string; dlc: string }[] {
  const out: { world: string; label: string; source: 'official' | 'mod'; mod: string; dlc: string }[] = [];
  const seen = new Set<string>();
  for (const t of OFFICIAL_TERRAINS) {
    seen.add(t.world.toLowerCase());
    out.push({ world: t.world, label: t.world, source: 'official', mod: '', dlc: t.dlc });
  }
  let entries: string[] = [];
  try { entries = fs.readdirSync(armaDir); } catch (_) { return out; }
  for (const e of entries.sort()) {
    if (!e.startsWith('@')) continue;
    const addons = path.join(armaDir, e, 'addons');
    let pbos: string[] = [];
    try { pbos = fs.readdirSync(addons).filter((f: string) => f.toLowerCase().endsWith('.pbo')); } catch (_) { continue; }
    for (const f of pbos.slice(0, 400)) {
      for (const w of pboWorlds(path.join(addons, f))) {
        const key = w.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ world: w, label: w, source: 'mod', mod: e, dlc: '' });
      }
    }
  }
  return out;
}

module.exports = {
  scanTerrains, pboWorlds, readState, writeState, mergeDiscovered, describe, entriesFromPreset, exportPreset,
  preset, stateFile, saveSet, applySet, deleteSet, asEntry
};
