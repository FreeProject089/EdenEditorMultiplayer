// Checks one compatibility sheet (a class of CfgEEMCompat or CfgEEMCompatOfficial) the way
// addon/functions/fn_compatScan.sqf reads it, so a sheet that passes here is not refused in
// the game. Input: a class node of tools/lib/cfgtext.cjs or tools/lib/rap.cjs.
'use strict';

const KINDS = ['Object', 'Group', 'Trigger', 'Waypoint', 'Logic', 'Marker', 'Mission'];
const SHAPES = ['number', 'bool', 'string', 'numlist', 'idlist', 'code'];
const TOKENS = ['entity', 'value', 'property', 'true', 'false'];
const FIELDS = new Set(['id', 'version', 'name', 'target', 'workshopid', 'url', 'role', 'attributes', 'neversend', 'rules', 'refresh',
  'missionwatch', 'bridgeexport', 'bridgeimport', 'bridgemaxchars', 'bridgeinterval', 'bridgekeyed']);

/** Identifier characters only; a CfgPatches class may start with a digit, a function may not. */
function ident(s, max = 64, digitFirst = false) {
  if (typeof s !== 'string' || s.length === 0 || s.length > max) return false;
  if (!/^[A-Za-z0-9_]+$/.test(s)) return false;
  return digitFirst || !/^[0-9]/.test(s);
}

function propOk(kind, prop) {
  if (!KINDS.includes(kind) || typeof prop !== 'string') return false;
  if (kind === 'Mission') {
    const parts = prop.split('.');
    return parts.length === 2 && ident(parts[0]) && ident(parts[1]);
  }
  return ident(prop);
}

function field(node, name) {
  const e = node.entries.find((x) => x.name && x.name.toLowerCase() === name.toLowerCase() && (x.kind === 'value' || x.kind === 'array'));
  return e ? e.value : undefined;
}

/**
 * @param node   class node
 * @param opts   { official: bool, reviewed: { [targetLower]: string[] } }
 * @returns { sheet, errors: string[], warnings: string[] }
 */
function check(node, opts = {}) {
  const errors = [];
  const warnings = [];
  const official = !!opts.official;
  const reviewed = opts.reviewed || {};
  for (const e of node.entries) {
    if (e.kind === 'class') errors.push(`nested class ${e.name} is not part of the format`);
    else if (e.name && !FIELDS.has(e.name.toLowerCase())) warnings.push(`unknown field ${e.name} (ignored by EEM)`);
  }
  const str = (n) => { const v = field(node, n); return typeof v === 'string' ? v : (v === undefined ? '' : null); };
  const arr = (n) => { const v = field(node, n); if (v === undefined) return []; if (!Array.isArray(v)) { errors.push(`${n} must be an array`); return []; } if (v.length > 64) warnings.push(`${n}: only the first 64 entries are read`); return v.slice(0, 64); };
  const target = str('target') || node.name;
  if (!ident(target, 64, true)) errors.push(`target "${target}" is not a CfgPatches class name`);
  const name = str('name');
  if (!name) warnings.push('no name: the dock shows the addon class instead');
  let role = (str('role') || '').toLowerCase();
  if (!['editor', 'content'].includes(role)) { errors.push(`role "${role}" must be "editor" or "content"`); role = 'editor'; }
  const workshopId = str('workshopId') || '';
  if (workshopId && !/^[0-9]{1,20}$/.test(workshopId)) errors.push('workshopId must be digits only');
  const url = str('url') || '';
  if (url && (!/^https?:\/\//.test(url) || url.length > 200)) errors.push('url must start with https:// and be at most 200 characters');
  const fns = new Set();
  const attributes = [];
  for (const a of arr('attributes')) {
    if (Array.isArray(a) && a.length === 2 && propOk(a[0], a[1])) attributes.push([a[0], a[1]]);
    else errors.push(`attributes entry ${JSON.stringify(a)}: needs {kind, property} (Mission: "Section.Key")`);
  }
  const neverSend = [];
  for (const a of arr('neverSend')) {
    if (Array.isArray(a) && a.length === 2 && propOk(a[0], a[1])) neverSend.push([a[0], a[1]]);
    else errors.push(`neverSend entry ${JSON.stringify(a)}: needs {kind, property}`);
  }
  const rules = [];
  for (const r of arr('rules')) {
    const ok = Array.isArray(r) && r.length >= 3 && r.length <= 4 && propOk(r[0], r[1]) && SHAPES.includes(r[2]) && (r.length === 3 || (typeof r[3] === 'string' && r[3].length <= 8));
    if (ok) rules.push(r); else errors.push(`rules entry ${JSON.stringify(r)}: needs {kind, property, shape[, prefix]} with shape one of ${SHAPES.join(', ')}`);
  }
  const refresh = [];
  for (const r of arr('refresh')) {
    let ok = Array.isArray(r) && r.length === 4 && propOk(r[0], r[1]) && typeof r[2] === 'string' && Array.isArray(r[3]) && r[3].length <= 8;
    if (ok) {
      for (const t of r[3]) {
        const tOk = typeof t === 'number' || (typeof t === 'string' && (TOKENS.includes(t) || (t.startsWith('attr:') && ident(t.slice(5)))));
        if (!tOk) { ok = false; errors.push(`refresh ${r[1]}: argument token ${JSON.stringify(t)} unknown (entity, value, property, true, false, attr:Name, a number)`); }
      }
      if (!ident(r[2], 80)) { ok = false; errors.push(`refresh ${r[1]}: function "${r[2]}" is not an identifier`); }
    } else errors.push(`refresh entry ${JSON.stringify(r)}: needs {kind, property, function, {arguments}}`);
    if (ok) { refresh.push(r); fns.add(r[2]); }
  }
  const missionWatch = [];
  for (const w of arr('missionWatch')) {
    if (Array.isArray(w) && w.length === 2 && ident(w[0]) && ident(w[1]) && w[0].toLowerCase() !== 'preferences') missionWatch.push(w);
    else errors.push(`missionWatch entry ${JSON.stringify(w)}: needs {section, key}, Preferences excluded`);
  }
  const bx = str('bridgeExport') || '';
  const bi = str('bridgeImport') || '';
  if (bx && !ident(bx, 80)) errors.push('bridgeExport is not a function name');
  if (bi && !ident(bi, 80)) errors.push('bridgeImport is not a function name');
  if ((bx === '') !== (bi === '')) errors.push('a bridge needs both bridgeExport and bridgeImport');
  if (bx && bi) { fns.add(bx); fns.add(bi); }
  const num = (n, def, lo, hi) => {
    const v = field(node, n);
    if (v === undefined) return def;
    if (typeof v !== 'number') { errors.push(`${n} must be a number`); return def; }
    if (v < lo || v > hi) warnings.push(`${n} ${v} is clamped to ${lo}..${hi}`);
    return Math.min(hi, Math.max(lo, v));
  };
  const bridgeMaxChars = num('bridgeMaxChars', 400000, 1000, 1000000);
  const bridgeInterval = num('bridgeInterval', 5, 2, 60);
  // Keyed bridge: the state travels as one mission attribute per key, so the session keeps the last
  // write of each key (two members changing different keys both win).
  const keyedRaw = field(node, 'bridgeKeyed');
  if (keyedRaw !== undefined && keyedRaw !== 0 && keyedRaw !== 1) errors.push('bridgeKeyed must be 0 or 1');
  const bridgeKeyed = keyedRaw === 1;
  if (bridgeKeyed && !bx) errors.push('bridgeKeyed needs bridgeExport and bridgeImport');
  const revList = (reviewed[target.toLowerCase()] || []).map((s) => s.toLowerCase());
  const functions = [...fns];
  const unreviewed = functions.filter((f) => !revList.includes(f.toLowerCase()));
  if (official && unreviewed.length) errors.push(`official sheet calls functions not in the "reviewed" list of its addon.json: ${unreviewed.join(', ')}`);
  const bridge = !!bx;
  let id = (str('id') || '').toLowerCase();
  if (id && !ident(id, 40, true)) errors.push(`id "${id}" must be letters, digits and _`);
  if (!id) id = node.name.toLowerCase();
  const version = str('version') || '';
  const sheet = {
    class: node.name, id, version, target, name, role, workshopId, url, attributes, neverSend, rules, refresh, missionWatch,
    bridgeExport: bx, bridgeImport: bi, bridgeMaxChars, bridgeInterval, bridgeKeyed, functions,
    carriesCode: functions.length > 0, reviewed: unreviewed.length === 0,
    // 1: names the mod only (its attributes sync on their own), 2: rules or refresh, 3: bridge.
    tier: bridge ? 3 : ((refresh.length || neverSend.length || rules.length || missionWatch.length) ? 2 : 1),
  };
  return { sheet, errors, warnings };
}

/** Official addons -> { targetLower: [function, ...] }, the union of their "reviewed" lists. */
function reviewedMap(addons) {
  const out = {};
  for (const a of addons || []) {
    const k = String(a.target || '').toLowerCase();
    if (!k) continue;
    out[k] = [...new Set([...(out[k] || []), ...(Array.isArray(a.reviewed) ? a.reviewed : [])])];
  }
  return out;
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const ADDON_FIELDS = ['id', 'name', 'version', 'authors', 'target', 'workshopId', 'url', 'source', 'modSource', 'role', 'minEem', 'read', 'reviewed', 'status', 'notes', '$comment'];

/** Links an addon.json may hold: https on Steam Workshop or GitHub only. */
function linkOk(u, hosts) {
  if (typeof u !== 'string' || u.length > 300) return false;
  let p;
  try { p = new URL(u); } catch (e) { return false; }
  return p.protocol === 'https:' && hosts.includes(p.hostname) && !p.username && !p.password;
}

/**
 * Checks an addon.json (official or not).
 * @param j       parsed JSON
 * @param folder  the folder name it lives in (official addons: must equal id), or '' to skip that rule
 * @returns string[] errors
 */
function checkAddonJson(j, folder = '') {
  const e = [];
  if (!j || typeof j !== 'object' || Array.isArray(j)) return ['addon.json is not an object'];
  for (const k of Object.keys(j)) if (!ADDON_FIELDS.includes(k)) e.push(`unknown field "${k}"`);
  for (const k of ['id', 'name', 'version', 'authors', 'target', 'workshopId', 'url', 'source', 'role', 'minEem', 'read']) if (j[k] === undefined || j[k] === '') e.push(`"${k}" is required`);
  if (j.id !== undefined && !/^[a-z0-9_]{2,40}$/.test(String(j.id))) e.push('"id": 2 to 40 characters, a-z 0-9 _');
  if (folder && j.id !== folder) e.push(`"id" "${j.id}" must equal the folder name "${folder}"`);
  if (j.name !== undefined && (typeof j.name !== 'string' || j.name.length > 80 || /["\\]/.test(j.name))) e.push('"name": text of at most 80 characters, no quote or backslash');
  for (const k of ['version', 'minEem']) if (j[k] !== undefined && !SEMVER.test(String(j[k]))) e.push(`"${k}" must be a semantic version (1.2.3)`);
  if (j.authors !== undefined && (!Array.isArray(j.authors) || !j.authors.length || j.authors.some((a) => typeof a !== 'string' || !a.trim() || a.length > 80 || /@/.test(a)))) e.push('"authors": a list of names (no e-mail address)');
  if (j.target !== undefined && !ident(j.target, 64, true)) e.push('"target" is not a CfgPatches class name');
  if (j.workshopId !== undefined && !/^[0-9]{5,12}$/.test(String(j.workshopId))) e.push('"workshopId": digits only');
  if (j.url !== undefined && !linkOk(j.url, ['steamcommunity.com', 'github.com'])) e.push('"url" must be an https link on steamcommunity.com or github.com');
  if (j.source !== undefined && !linkOk(j.source, ['github.com'])) e.push('"source" must be an https link on github.com');
  if (j.modSource !== undefined && !linkOk(j.modSource, ['github.com'])) e.push('"modSource" (the source code of the mod) must be an https link on github.com');
  if (j.role !== undefined && !['editor', 'content'].includes(j.role)) e.push('"role" must be "editor" or "content"');
  if (j.status !== undefined && !['supported', 'partial', 'unsupported'].includes(j.status)) e.push('"status" must be supported, partial or unsupported');
  if (j.notes !== undefined && (typeof j.notes !== 'object' || typeof j.notes.en !== 'string' || typeof j.notes.fr !== 'string')) e.push('"notes" must be { "en": "...", "fr": "..." }');
  if (j.read !== undefined && (!Array.isArray(j.read) || !j.read.length || j.read.some((r) => !r || typeof r.pbo !== 'string' || typeof r.file !== 'string' || typeof r.version !== 'string'))) e.push('"read": a list of { pbo, file, version }, what was read to write the sheet');
  if (j.reviewed !== undefined && (!Array.isArray(j.reviewed) || j.reviewed.some((f) => !ident(f, 80)))) e.push('"reviewed": a list of function names');
  return e;
}

exports.check = check;
exports.reviewedMap = reviewedMap;
exports.checkAddonJson = checkAddonJson;
exports.SEMVER = SEMVER;
exports.ident = ident;
exports.propOk = propOk;
exports.linkOk = linkOk;
