// Arma 3 mod list: read the launcher's preset export (HTML with
// <meta name="arma:Type" content="list"> and one <tr data-type="ModContainer"> per mod),
// write one back, scan local @folders and build the -mod= argument.
//
// A preset is an export format: it does not say which mods are enabled right now
// (that lives in an undocumented binary store, see docs/LAUNCHER.md).
// Nothing in the file is trusted: it is identified by content, never by name, and
// every field is decoded and length-capped, since a mod name ends up on a command line.

import type { ModEntry } from './types.ts';

const path = require('node:path');
const fs = require('node:fs');

/** A mod as it appears in a launcher preset. */
export interface PresetMod {
  name: string;
  /** Steam Workshop item id, '' for a local mod. */
  workshopId: string;
  source: 'steam' | 'local' | 'unknown';
}

const MAX_NAME = 160;
const MAX_MODS = 512;

/** Decode the HTML entities that appear in a launcher export. */
function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** Strip tags and collapse whitespace. Enough for this well-known file shape;
 *  deliberately not a general HTML parser. */
function textOf(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

/** Extract the href of the first <a data-type="Link"> in a chunk. */
function linkOf(html: string): string {
  const m = html.match(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>/i);
  return m ? decodeEntities(m[1]) : '';
}

/** Steam Workshop id from a sharedfiles URL. Returns '' when there is none. */
function workshopIdFromUrl(url: string): string {
  const m = url.match(/[?&]id=(\d+)/);
  return m ? m[1] : '';
}

export interface PresetMeta {
  /** True when the content markers say this is a launcher preset. */
  isPreset: boolean;
  title: string;
  generator: string;
  modCount: number;
  /** Set when the content does not look like a preset at all. */
  reject?: string;
}

/**
 * Identify a file by its content, never by its name.
 */
function inspectModPreset(content: string): PresetMeta {
  const isPreset =
    /<meta\s+name=["']arma:Type["']\s+content=["']list["']/i.test(content) &&
    /Arma 3 Launcher/i.test(content);
  if (!isPreset) {
    return { isPreset: false, title: '', generator: '', modCount: 0, reject: 'missing arma:Type=list / generator markers' };
  }
  const titleM = content.match(/<title>([\s\S]*?)<\/title>/i);
  const genM = content.match(/<meta\s+name=["']generator["']\s+content=["']([^"']*)["']/i);
  return {
    isPreset: true,
    title: titleM ? textOf(titleM[1]) : '',
    generator: genM ? decodeEntities(genM[1]) : '',
    modCount: (content.match(/data-type\s*=\s*["']ModContainer["']/gi) || []).length
  };
}

/**
 * Parse a launcher preset into a mod list.
 * Returns [] (and a reason in meta) when the content is not a preset.
 */
function readModPreset(content: string): { mods: PresetMod[]; meta: PresetMeta } {
  const meta = inspectModPreset(content);
  if (!meta.isPreset) return { mods: [], meta };

  const mods: PresetMod[] = [];
  // Row-based rather than regex-per-cell so a name containing a tag-like
  // substring cannot produce a field from the wrong cell.
  const rows = content.split(/<tr\b/i).slice(1);
  for (const row of rows) {
    if (!/data-type\s*=\s*["']ModContainer["']/i.test(row)) continue;
    // Split on the whole opening <td ...> tag: cells carry attributes that
    // would otherwise leak into the value.
    const cells: string[] = [];
    const cellRe = /<td\b([^>]*)>/gi;
    let m: RegExpExecArray | null;
    while ((m = cellRe.exec(row)) !== null) {
      const close = row.indexOf('</td>', cellRe.lastIndex);
      const inner = close === -1 ? row.slice(cellRe.lastIndex) : row.slice(cellRe.lastIndex, close);
      cells.push(inner);
      if (close !== -1) cellRe.lastIndex = close + 5;
    }
    if (cells.length < 2) continue;

    const name = textOf(cells[0]).slice(0, MAX_NAME);
    if (!name) continue;

    const rest = cells.slice(1).join(' ');
    const source: PresetMod['source'] = /class\s*=\s*["']from-local["']/i.test(rest)
      ? 'local'
      : /class\s*=\s*["']from-steam["']/i.test(rest) ? 'steam' : 'unknown';

    const id = workshopIdFromUrl(linkOf(cells.slice(1).join(' ')));
    if (mods.length >= MAX_MODS) break;
    mods.push({ name, workshopId: id, source });
  }
  meta.modCount = mods.length;
  return { mods, meta };
}

function esc(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Build a preset file the Arma 3 launcher will accept.
 *
 * Mirrors what the launcher writes: it only checks the meta markers and the row shape.
 */
function writeModPreset(mods: PresetMod[], opts: { title?: string } = {}): string {
  const rows = mods
    .filter((m) => m && typeof m.name === 'string' && m.name.length > 0)
    .slice(0, MAX_MODS)
    .map((m) => {
      const id = (m.workshopId || '').toString().replace(/[^0-9]/g, '');
      const local = m.source === 'local' || !id;
      const badge = local
        ? '<span class="from-local">Local</span>'
        : '<span class="from-steam">Steam</span>';
      const link = id
        ? `<a href="https://steamcommunity.com/sharedfiles/filedetails/?id=${id}" data-type="Link">https://steamcommunity.com/sharedfiles/filedetails/?id=${id}</a>`
        : `<span class="from-local">local mod (no workshop id)</span>`;
      return [
        '        <tr data-type="ModContainer">',
        `          <td data-type="DisplayName">${esc(String(m.name).slice(0, MAX_NAME))}</td>`,
        `          <td>\n            ${badge}\n          </td>`,
        `          <td>\n            ${link}\n          </td>`,
        '        </tr>'
      ].join('\n');
    })
    .join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<html>
  <!--Created by EEM (Eden Editor Multiplayer) launcher-->
  <head>
    <meta name="arma:Type" content="list" />
    <meta name="generator" content="EEM launcher - imported by Arma 3 Launcher" />
    <title>${esc(opts.title || 'Arma 3')}</title>
  </head>
  <body>
    <h1>Arma 3 Mods</h1>
    <p class="before-list">
      <em>To import this preset, drag this file onto the Arma 3 Launcher window. Or click the MODS tab, then PRESET in the top right, then IMPORT at the bottom, and finally select this file.</em>
    </p>
    <div class="mod-list">
      <table>
${rows}
      </table>
    </div>
    <div class="footer">
      <span>Generated by EEM. EEM is not affiliated with Bohemia Interactive.</span>
    </div>
  </body>
</html>
`;
}

/** A mod folder found next to arma3_x64.exe. */
export interface LocalMod {
  /** Folder name including the @, e.g. '@ACE'. */
  folder: string;
  /** $PBOPREFIX$ content when present, else the folder name without '@'. */
  prefix: string;
  /** Name from mod.cpp, else the folder name. */
  name: string;
  version: string;
  /** Absolute path of the folder. */
  path: string;
  /** True when it looks like a valid mod folder (has addons/ or a PBO). */
  usable: boolean;
}

/** Cheap check that a path looks like the Arma 3 install root. */
function looksLikeArmaRoot(dir: string): boolean {
  try {
    return fs.existsSync(path.join(dir, 'arma3_x64.exe')) || fs.existsSync(path.join(dir, 'arma3.exe'));
  } catch (_) {
    return false;
  }
}

function readTextSafe(p: string, max: number): string {
  try {
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(max);
    const n = fs.readSync(fd, buf, 0, max, 0);
    fs.closeSync(fd);
    return buf.slice(0, n).toString('utf8');
  } catch (_) {
    return '';
  }
}

/**
 * List the @mod folders sitting in the Arma 3 directory.
 * Read-only: this never writes into the game folder.
 */
function scanLocalMods(armaDir: string): LocalMod[] {
  const out: LocalMod[] = [];
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(armaDir);
  } catch (_) {
    return out;
  }
  for (const e of entries) {
    if (!e.startsWith('@')) continue;
    const full = path.join(armaDir, e);
    try {
      if (!fs.statSync(full).isDirectory()) continue;
    } catch (_) {
      continue;
    }
    const addons = path.join(full, 'addons');
    let usable = false;
    let pboCount = 0;
    try {
      usable = fs.existsSync(addons);
      if (usable) pboCount = fs.readdirSync(addons).filter((f: string) => f.toLowerCase().endsWith('.pbo')).length;
    } catch (_) { /* keep the entry, mark unusable */ }
    if (!usable) continue;

    // mod.cpp is plain text; the first bytes are enough for name/version.
    const cpp = readTextSafe(path.join(full, 'mod.cpp'), 8192);
    let name = '';
    let version = '';
    if (cpp) {
      const nm = cpp.match(/name\s*=\s*"([^"]*)"/i);
      const vm = cpp.match(/version\s*=\s*"([^"]*)"/i);
      if (nm) name = nm[1];
      if (vm) version = vm[1];
    }
    let prefix = e;
    const pb = readTextSafe(path.join(full, '$PBOPREFIX$'), 16).trim();
    if (pb) prefix = pb;

    out.push({
      folder: e,
      prefix,
      name: name || e,
      version: version || '',
      path: full,
      usable: pboCount > 0
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/**
 * Turn a mod list into the -mod= command line value.
 *
 * Only folders are passed: Arma resolves -mod entries against @folders in the
 * game root. EEM is always included first, so a preset cannot drop it silently.
 *
 * `@EEM-TEST` is dropped when `@EEM` is present: same PBO, and loading both
 * initialises the addon twice. To run the test build, pass `{ includeEem: false }`.
 */
function buildModArgument(
  mods: { folder?: string; name?: string }[],
  opts: { includeEem?: boolean; eemFolder?: string } = {}
): string {
  const out: string[] = [];
  const eem = opts.eemFolder || '@EEM';
  const addEem = opts.includeEem !== false;
  // Seed `seen` only when EEM was added, or `includeEem:false` would swallow the
  // caller's own EEM folder.
  if (addEem) out.push(eem);
  const seen = new Set<string>(addEem ? [eem.toLowerCase()] : []);

  // Fold @EEM-TEST into @EEM: same addon, and a doubled -mod entry is worse
  // than either choice alone.
  const TEST_VARIANT = new Set(['@eem-test', '@eem_test', '@eemtest']);

  for (const m of mods) {
    const raw = m && (m.folder || m.name);
    if (typeof raw !== 'string') continue;
    // A folder is exactly what Arma wants: '@Something', no path, no spaces.
    const folder = raw.trim().startsWith('@') ? raw.trim() : '@' + raw.trim().replace(/^[@\s]+/, '');
    if (!/^@[A-Za-z0-9_.\-]+$/.test(folder)) continue;
    const key = folder.toLowerCase();
    if (addEem && TEST_VARIANT.has(key)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(folder);
  }
  return out.join(';');
}

/** Project a preset or local list onto the wire ModEntry shape. */
function toModEntries(mods: PresetMod[]): ModEntry[] {
  return mods.slice(0, MAX_MODS).map((m) => ({
    name: String(m.name).slice(0, MAX_NAME),
    version: '',
    workshopId: m.workshopId || ''
  }));
}

module.exports = {
  decodeEntities, workshopIdFromUrl, inspectModPreset, readModPreset,
  writeModPreset, scanLocalMods, buildModArgument, toModEntries,
  looksLikeArmaRoot, MAX_MODS, MAX_NAME
};
