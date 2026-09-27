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
}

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
  // No @, no path separator, no spaces.
  const folder = /^@[A-Za-z0-9_.-]+$/.test(folderRaw) ? folderRaw : '';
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
function readState(dataDir: string): ModState {
  const empty: ModState = { v: 1, updatedAt: 0, mods: [], extraArgs: [] };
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
    return { v: 1, updatedAt: Number(parsed.updatedAt) || 0, mods, extraArgs };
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
    fs.writeFileSync(tmp, JSON.stringify({ v: 1, updatedAt: Date.now(), mods: st.mods, extraArgs: st.extraArgs }, null, 2));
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
  for (const m of state.mods) {
    byKey.set((m.workshopId ? 'w:' + m.workshopId : 'f:' + m.folder.toLowerCase()) || 'n:' + m.name.toLowerCase(), m);
  }
  for (const d of discovered.slice(0, MAX_ITEMS)) {
    const key = d.workshopId ? 'w:' + d.workshopId : 'f:' + d.folder.toLowerCase();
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
      // New discoveries are OFF by default. Enabling 52 Workshop mods behind
      // the user's back is exactly the kind of surprise that makes someone
      // uninstall the launcher.
      enabled: false
    };
    byKey.set(key, entry);
  }
  return { ...state, mods: Array.from(byKey.values()).slice(0, MAX_ITEMS) };
}

/** A mod can be put on the Arma command line only if it has a usable @folder. */
function isFolderRepresentable(m: { folder: string; name: string }): boolean {
  const raw = m.folder || m.name;
  if (typeof raw !== 'string') return false;
  const folder = raw.trim().startsWith('@') ? raw.trim() : '@' + raw.trim().replace(/^[@\s]+/, '');
  return /^@[A-Za-z0-9_.\-]+$/.test(folder);
}

/** Everything the mods page needs in one payload. */
function describe(dataDir: string, armaDir: string, eemFolder: string) {
  const local = armamods.scanLocalMods(armaDir);
  const state = mergeDiscovered(readState(dataDir), local.map((m: LocalMod) => ({
    folder: m.folder,
    name: m.name,
    workshopId: '',
    source: 'local' as const
  })));
  const enabled = state.mods.filter((m: { enabled: boolean }) => m.enabled);
  const representable = enabled.filter(isFolderRepresentable);
  const needsPreset = enabled.filter((m: { folder: string; name: string }) => !isFolderRepresentable(m));

  return {
    armaDir,
    eemFolder,
    localMods: local,
    mods: state.mods,
    enabledCount: enabled.length,
    // The value that actually goes on the command line.
    modArg: armamods.buildModArgument(
      representable.map((m) => ({ folder: m.folder, name: m.folder || m.name })),
      { eemFolder }
    ),
    // HONEST COUNTING. A Workshop mod has no @folder: Arma's launcher resolves
    // those from the preset, not from -mod=. So an enabled set of 52 Workshop
    // mods yields a -mod= line of a dozen entries, and applying only that line
    // would silently give the user a tenth of the mods they ticked. The UI says
    // so and points at the preset export instead of pretending the line is
    // complete.
    onCommandLine: representable.length,
    needsPreset: needsPreset.length,
    extraArgs: state.extraArgs,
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
 * The file is identified by CONTENT, never by name: the user was explicit that
 * the file name must not be trusted, because a launcher export is renamed by
 * whatever produced it. A non-preset is rejected with a reason the UI shows,
 * rather than silently importing zero mods.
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

module.exports = {
  readState, writeState, mergeDiscovered, describe, entriesFromPreset, exportPreset,
  preset, stateFile
};
