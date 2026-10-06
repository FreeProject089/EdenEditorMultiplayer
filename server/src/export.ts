'use strict';
// Export the authoritative state of a session as a download.
//
// Two shapes, both built from the SAME fold the server already trusts
// (snapshots.foldToRevision), never from anything a client sent about itself:
//   json  a self-describing document: meta, live entities, mission attributes.
//   sqm   an .sqm-LIKE text (class Mission / Entities / ItemN). It is meant to be
//         read, diffed and archived, and it follows the layout of an Eden
//         mission.sqm, but it is NOT promised to open in Eden unchanged: only a
//         real Eden save is. The file says so in its first lines.
//
// Bounded: at most MAX_ENTITIES entities and MAX_BYTES of output. Over a bound
// the export is refused with `too-large` rather than silently cut (a truncated
// backup that looks complete is worse than none). Secrets never enter it: no
// password, no resume token, no join code.

import type { MissionState, SessionState } from './types.ts';

const { foldToRevision }: { foldToRevision(s: SessionState, rev: number, branch?: string): MissionState | null } = require('./snapshots.ts');

const MAX_ENTITIES = 20000;
const MAX_BYTES = 8 * 1024 * 1024;

type Ent = MissionState['entities'][string];
interface ExportOk { ok: true; contentType: string; filename: string; body: string }
interface ExportErr { ok: false; error: string; message: string }

function safeName(s: string): string {
  const t = String(s || '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  return t || 'session';
}

/** SQM string literal: quotes are DOUBLED, there is no backslash escape. */
function q(v: unknown): string {
  return '"' + String(v === undefined || v === null ? '' : v).replace(/[\r\n]+/g, ' ').replace(/"/g, '""') + '"';
}

function num(n: unknown): string {
  return typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : '0';
}

function liveEntities(state: MissionState): { id: string; e: Ent }[] {
  const out: { id: string; e: Ent }[] = [];
  for (const id of Object.keys(state.entities).sort()) {
    const e = state.entities[id];
    if (e && !e.deleted && typeof e.class === 'string' && e.class) out.push({ id, e });
  }
  return out;
}

function toSqm(meta: Record<string, unknown>, ents: { id: string; e: Ent }[]): string {
  const L: string[] = [];
  L.push('// EEM export (sqm-like). Authoritative server state, not an Eden save: open the real mission in Eden to keep editing.');
  L.push('// session=' + String(meta.sessionId) + ' branch=' + String(meta.branch) + ' revision=' + String(meta.revision));
  L.push('version=54;');
  L.push('class EEMExport');
  L.push('{');
  L.push('\tsessionId=' + q(meta.sessionId) + ';');
  L.push('\tbranch=' + q(meta.branch) + ';');
  L.push('\trevision=' + String(meta.revision) + ';');
  L.push('\texportedAt=' + q(meta.exportedAt) + ';');
  L.push('};');
  L.push('class Mission');
  L.push('{');
  L.push('\tclass Entities');
  L.push('\t{');
  L.push('\t\titems=' + ents.length + ';');
  const rad = (d: number): string => num((d * Math.PI) / 180);
  ents.forEach((x, i) => {
    const e = x.e;
    const p = e.position || [0, 0, 0];
    const r = e.rotation || [0, 0, 0];
    L.push('\t\tclass Item' + i);
    L.push('\t\t{');
    L.push('\t\t\tdataType=' + q(e.kind || 'Object') + ';');
    L.push('\t\t\tclass PositionInfo');
    L.push('\t\t\t{');
    // .sqm order is [x, height, y]; Eden attributes are [x, y, height].
    L.push('\t\t\t\tposition[]={' + num(p[0]) + ',' + num(p[2]) + ',' + num(p[1]) + '};');
    L.push('\t\t\t\tangles[]={' + rad(r[0] || 0) + ',' + rad(r[2] || 0) + ',' + rad(r[1] || 0) + '};');
    L.push('\t\t\t};');
    L.push('\t\t\teemId=' + q(x.id) + ';');
    L.push('\t\t\ttype=' + q(e.class) + ';');
    const attrs = e.attrs || {};
    const keys = Object.keys(attrs).sort().filter((k) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k));
    if (keys.length) {
      L.push('\t\t\tclass Attributes');
      L.push('\t\t\t{');
      for (const k of keys) {
        const v = attrs[k];
        if (typeof v === 'string') L.push('\t\t\t\t' + k + '=' + q(v) + ';');
        else if (typeof v === 'number' && Number.isFinite(v)) L.push('\t\t\t\t' + k + '=' + num(v) + ';');
        else if (typeof v === 'boolean') L.push('\t\t\t\t' + k + '=' + (v ? '1' : '0') + ';');
        else L.push('\t\t\t\t' + k + '=' + q(JSON.stringify(v)) + ';');
      }
      L.push('\t\t\t};');
    }
    L.push('\t\t};');
  });
  L.push('\t};');
  L.push('};');
  return L.join('\n') + '\n';
}

/** Build one export. `format` is 'json' or 'sqm'; `branch` defaults to main. */
function exportSession(session: SessionState, format: string, branch?: string): ExportOk | ExportErr {
  const fmt = format === 'sqm' ? 'sqm' : (format === 'json' || !format ? 'json' : '');
  if (!fmt) return { ok: false, error: 'bad-format', message: 'format must be json or sqm' };
  const br = typeof branch === 'string' && branch ? branch : 'main';
  const state = foldToRevision(session, session.revision, br);
  if (!state) return { ok: false, error: 'unknown-branch', message: 'no such branch, or history compacted past it' };
  const ents = liveEntities(state);
  if (ents.length > MAX_ENTITIES) return { ok: false, error: 'too-large', message: 'more than ' + MAX_ENTITIES + ' entities' };
  const meta = { sessionId: session.sessionId, branch: br, revision: session.revision, exportedAt: new Date().toISOString(), entities: ents.length };
  let body: string;
  if (fmt === 'sqm') {
    body = toSqm(meta, ents);
  } else {
    body = JSON.stringify({
      v: 1, kind: 'eem.export', meta,
      entities: ents.map((x) => ({
        entityId: x.id, kind: x.e.kind || 'Object', class: x.e.class, position: x.e.position || [0, 0, 0],
        rotation: x.e.rotation || [0, 0, 0], attrs: x.e.attrs || {}
      })),
      mission: state.mission || {}
    }, null, 1);
  }
  if (Buffer.byteLength(body, 'utf8') > MAX_BYTES) return { ok: false, error: 'too-large', message: 'export exceeds ' + MAX_BYTES + ' bytes' };
  const stem = 'EEM_' + safeName(session.sessionId) + '_' + safeName(br) + '_r' + session.revision;
  return {
    ok: true,
    contentType: fmt === 'sqm' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    filename: stem + (fmt === 'sqm' ? '.sqm.txt' : '.json'),
    body
  };
}

module.exports = { exportSession, MAX_ENTITIES, MAX_BYTES };
