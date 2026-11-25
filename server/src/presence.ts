'use strict';
// Presence: ephemeral per-client state, throttled, never persisted.
import type { PresenceEntry, SessionState, WsMessage } from './types.ts';
const { peerPalette, hexToRgb, PEER_PALETTE } = require('./palette.ts');
const { cleanText }: { cleanText(v: unknown, max: number): string | undefined } = require('./protocol.ts');

// Clients send at most 4 Hz, only on change. A faster update is coalesced, not
// dropped (dropping would lose the last position of a player who stops).
const INBOUND_MIN_INTERVAL_MS = 250;
const FANOUT_INTERVAL_MS = 500;      // 2 Hz fan-out

// The picker palette, generated into palette.ts by tools/gen_theme.cjs so it
// cannot drift from the UI. Used for fallbacks and `colorIndex`.
const PEER_COLORS: number[][] = peerPalette();

/**
 * Validate a client-chosen marker colour: any "#rrggbb", or three finite numbers
 * in 0..1. Any hue is allowed; shape and range are what is enforced. The 0.02
 * tolerance (SQF rounding, HSV round trips) is clamped rather than rejected.
 * A custom colour gets colorIndex -1 ("no cell").
 */
function sanitizeColor(input0: unknown): number[] | null {
  let input: unknown = input0;
  if (typeof input === 'string') {
    const hex = input.trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hex)) return null;
    input = hexToRgb(hex);
  }
  if (!Array.isArray(input) || input.length !== 3) return null;
  const r = Number(input[0]);
  const g = Number(input[1]);
  const b = Number(input[2]);
  if (![r, g, b].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= -0.02 && n <= 1.02)) {
    return null;
  }
  // Snap to a whole 8-bit step so every peer draws the same colour.
  const q = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255) / 255;
  return [q(r), q(g), q(b)];
}

const MAX_SELECTION = 64;
const MAX_NAME = 32;
const HEX_RE = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;
const ENTITY_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

/** A colour as '#rrggbb' or '#rrggbbaa' (lower case), or null.
 *  A legacy [r,g,b] triple in 0..1 is accepted and converted. */
function sanitizeHexColor(input: unknown): string | null {
  if (typeof input === 'string') {
    const hex = input.trim().toLowerCase();
    return HEX_RE.test(hex) ? hex : null;
  }
  const rgb = sanitizeColor(input);
  if (!rgb) return null;
  return '#' + rgb.map((n) => ('0' + Math.round(n * 255).toString(16)).slice(-2)).join('');
}

/** '#rrggbb[aa]' -> [r,g,b,a] in 0..1 (what SQF draws with). */
function hexToRgba(hex: string): number[] {
  const rgb = hexToRgb(hex.slice(0, 7)) || [1, 1, 1];
  const a = hex.length === 9 ? Number((parseInt(hex.slice(7, 9), 16) / 255).toFixed(3)) : 1;
  return [rgb[0], rgb[1], rgb[2], a];
}

/** A stable colour for a client that never chose one, so two peers do not
 *  both draw as the same default. */
function defaultColor(clientId: string): string {
  let h = 5381;
  for (let i = 0; i < clientId.length; i++) h = ((h * 33) + clientId.charCodeAt(i)) >>> 0;
  return PEER_PALETTE[h % PEER_PALETTE.length];
}

/** The colour a client is known by: its chosen one, else its presence colour, else a stable default. */
function clientColor(session: SessionState, clientId: string): string {
  const c = session.clients.get(clientId);
  if (c && c.color) return c.color;
  const p = session.presence.get(clientId);
  if (p && p.color) return p.color;
  return defaultColor(clientId);
}

function isFiniteVec(v: unknown, n: number): v is number[] {
  return Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
}

/** Camera: [[x,y,z],[dx,dy,dz]]. Older addons send [[x,y,z], heading]
 *  (a number), still accepted. Anything else is dropped, not relayed. */
function sanitizeCamera(v: unknown): unknown {
  if (!Array.isArray(v) || v.length !== 2 || !isFiniteVec(v[0], 3)) return null;
  if (v[0].some((x: number) => Math.abs(x) > 100000)) return null;
  const d = v[1];
  if (isFiniteVec(d, 3) && Math.hypot(d[0], d[1], d[2]) > 0.001 && Math.hypot(d[0], d[1], d[2]) < 1000) return [v[0].slice(), d.slice()];
  if (typeof d === 'number' && Number.isFinite(d)) return [v[0].slice(), d];
  return null;
}

/** Editing: one entity uuid, or ''. */
function sanitizeEditing(v: unknown): string {
  return typeof v === 'string' && ENTITY_RE.test(v) ? v : '';
}

/** One live edit frame's items. Invalid items are dropped, at most
 *  MAX_LIVE_ITEMS are kept, positions/rotations must be finite and bounded. */
const MAX_LIVE_ITEMS = 32;
function sanitizeLiveItems(v: unknown): { entityId: string; pos: number[]; rot: number[] }[] {
  if (!Array.isArray(v)) return [];
  const out: { entityId: string; pos: number[]; rot: number[] }[] = [];
  const cap = Math.min(v.length, MAX_LIVE_ITEMS * 2);
  for (let i = 0; i < cap; i++) {
    const it = v[i];
    if (out.length >= MAX_LIVE_ITEMS) break;
    if (!it || typeof it !== 'object') continue;
    const o = it as Record<string, unknown>;
    const id = sanitizeEditing(o.entityId);
    if (!id || !isFiniteVec(o.pos, 3) || o.pos.some((x: number) => Math.abs(x) > 100000)) continue;
    let rot: number[] = [0, 0, 0];
    if (o.rot !== undefined) {
      if (!isFiniteVec(o.rot, 3) || o.rot.some((x: number) => Math.abs(x) > 100000)) continue;
      rot = o.rot.slice();
    }
    out.push({ entityId: id, pos: o.pos.slice(), rot });
  }
  return out;
}

function sanitizeSelection(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const x of v) {
    if (out.length >= MAX_SELECTION) break;
    if (typeof x !== 'string' || !ENTITY_RE.test(x) || seen.has(x)) continue;
    seen.add(x); out.push(x);
  }
  return out;
}

/** Update presence for clientId. Every field is sanitised; a field the client
 *  did not send keeps its previous value. `changed` is false when nothing that
 *  peers see differs from before (relay only on change).
 *  `identity` is true when the name or colour changed (persisted by the caller). */
function updatePresence(session: SessionState, clientId: string, presence: WsMessage, now?: number): { status: string; changed: boolean; identity: boolean } {
  now = now === undefined ? Date.now() : now;
  const prev = session.presence.get(clientId);
  const rec = session.clients.get(clientId);
  const fresh = !prev;

  const hexIn = presence.color === undefined ? null : sanitizeHexColor(presence.color);
  const color = hexIn || (rec && rec.color) || (prev && prev.color) || defaultColor(clientId);
  const camera = presence.camera === undefined ? (prev ? prev.camera : null) : sanitizeCamera(presence.camera);
  const selection = presence.selection === undefined ? (prev ? prev.selection : []) : sanitizeSelection(presence.selection);
  const editing = presence.editing === undefined ? (prev ? prev.editing : '') : sanitizeEditing(presence.editing);
  const rgba = hexToRgba(color);

  const before = prev ? JSON.stringify([prev.camera, prev.selection, prev.editing, prev.color]) : '';
  const entry: PresenceEntry = {
    clientId, selection, camera, editing: editing as unknown, color,
    rgb: rgba,
    colorIndex: PEER_COLORS.findIndex((p) => {
      const q = hexToRgb(color.slice(0, 7)) || [0, 0, 0];
      return Math.abs(p[0] - q[0]) < 0.006 && Math.abs(p[1] - q[1]) < 0.006 && Math.abs(p[2] - q[2]) < 0.006;
    }),
    updatedAt: now
  };
  session.presence.set(clientId, entry);
  let identity = false;
  if (hexIn && rec && rec.color !== hexIn) { rec.color = hexIn; identity = true; }
  const changed = fresh || before !== JSON.stringify([entry.camera, entry.selection, entry.editing, entry.color]);
  return { status: changed ? 'ok' : 'unchanged', changed, identity };
}

/** Build a presence.state client list: identity from the client record,
 *  everything else from the sanitised entry. */
function presenceList(session: SessionState): (PresenceEntry & { name: string; role: string })[] {
  return Array.from(session.presence.values()).map((p) => {
    const c = session.clients.get(p.clientId);
    return Object.assign({}, p, {
      name: c ? c.name : p.clientId,
      role: c ? c.role : 'editor',
      color: (c && c.color) || p.color || defaultColor(p.clientId),
      // Which line of work this member is on. Authoritative: it comes from the
      // client record that branch.switch writes, never from a presence frame.
      branch: (c && c.branch) || 'main'
    });
  });
}

/** Display names go through the same bound everywhere presence carries one. */
function presenceName(v: unknown): string | undefined { return cleanText(v, MAX_NAME); }

module.exports = {
  updatePresence, presenceList, sanitizeColor, sanitizeHexColor, hexToRgba, defaultColor, clientColor,
  sanitizeCamera, sanitizeEditing, sanitizeLiveItems, sanitizeSelection, presenceName,
  PEER_COLORS, INBOUND_MIN_INTERVAL_MS, FANOUT_INTERVAL_MS, MAX_SELECTION, MAX_NAME
};
