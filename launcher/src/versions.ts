'use strict';
// Version comparison and "what does the game load, and is a newer one known" for the app.
//
// Two rules, both learned from a Steam install that kept saying "outdated" on 0.6.0:
// 1. A version shown is read from the artefact it describes: the mod's version is the versionStr of the PBO the
//    game will LOAD (the Workshop copy when subscribed), never the leftover @EEM in the game folder.
// 2. "Outdated" is a version comparison, not a file date: it is shown only when a STRICTLY newer version is
//    known, and it says which version and where it was found. Same version, different bytes (a developer
//    rebuild) is a silent refresh on Play, not a warning.
import type { Stats } from 'fs';

type Copy = { kind: string; dir: string; version: string; hasDll: boolean };
type Choice = { chosen: Copy | null; copies: Copy[] };
type LocalStatus = { installed: boolean; outdated: boolean; pboInstalled: boolean; extensionInstalled: boolean; extensionOutdated: boolean; stats?: Stats | null };

/** "0.6.0", "v0.6.0", "0.6.0-rc1" -> [0, 6, 0]; anything else -> null. Never a guess. */
function parseVersion(v: unknown): number[] | null {
  if (typeof v !== 'string') return null;
  const m = /^v?(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?(?:[-+][0-9A-Za-z.-]*)?$/.exec(v.trim());
  if (!m) return null;
  return [m[1], m[2], m[3], m[4]].map((x) => (x === undefined ? 0 : parseInt(x, 10)));
}

/** -1, 0 or 1; null when either side is not a version (unknown is never older nor newer). */
function cmpVersion(a: unknown, b: unknown): number | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 4; i++) {
    if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  }
  return 0;
}

/** True only when a is a version strictly greater than b. */
function isNewer(a: unknown, b: unknown): boolean {
  return cmpVersion(a, b) === 1;
}

type Newer = { version: string; source: string; path: string };
type ModView = {
  /** 'workshop' | 'local' | 'bundled' | '' : the copy the game loads. */
  kind: string;
  dir: string;
  version: string;
  installed: boolean;
  /** A strictly newer version is known (see `newer`). */
  outdated: boolean;
  newer: Newer | null;
  /** Same or unknown version but different files: refreshed silently by Play (developer builds). */
  differs: boolean;
  /** The @EEM folder in the game folder when the game does NOT load it (Workshop copy chosen). Information only. */
  unused: { dir: string; version: string } | null;
};

/**
 * What the app says about "the mod".
 *   choice  = chooseEem() (which copy the game loads)
 *   local   = modStatus() of <Arma>/@EEM against the build the app ships
 *   build   = the copy this app ships (its PBO path and version), for "a newer one is known"
 *   localDir / localVersion = the game-folder copy
 */
function modView(o: { choice: Choice | null; local: LocalStatus; localDir: string; localVersion: string; buildPbo: string; buildVersion: string }): ModView {
  const ch = o.choice && o.choice.chosen;
  const better = (have: string): Newer | null => {
    // The newest copy known on this PC that is strictly newer than what is loaded.
    let best: Newer | null = null;
    const cands: Newer[] = [];
    if (o.buildVersion) cands.push({ version: o.buildVersion, source: 'build', path: o.buildPbo });
    for (const c of (o.choice && o.choice.copies) || []) if (c.version) cands.push({ version: c.version, source: c.kind, path: c.dir });
    for (const c of cands) {
      if (!isNewer(c.version, have)) continue;
      if (!best || isNewer(c.version, best.version)) best = c;
    }
    return best;
  };
  if (ch && ch.kind === 'workshop') {
    const newer = better(ch.version);
    const unused = o.local.pboInstalled && o.localDir && o.localDir.toLowerCase() !== ch.dir.toLowerCase() ? { dir: o.localDir, version: o.localVersion } : null;
    return { kind: 'workshop', dir: ch.dir, version: ch.version, installed: ch.hasDll, outdated: !!newer, newer, differs: false, unused };
  }
  // The game-folder copy is what loads (Play installs the app's copy into it first).
  const newer = o.local.pboInstalled ? better(o.localVersion) : null;
  return {
    kind: ch ? ch.kind : (o.local.pboInstalled ? 'local' : ''),
    dir: o.localDir,
    version: o.localVersion,
    installed: o.local.installed,
    outdated: !!newer,
    newer,
    differs: o.local.installed && o.local.outdated && !newer,
    unused: null
  };
}

exports.parseVersion = parseVersion;
exports.cmpVersion = cmpVersion;
exports.isNewer = isNewer;
exports.modView = modView;
