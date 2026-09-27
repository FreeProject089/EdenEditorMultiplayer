'use strict';
// Presence: ephemeral per-client state, throttled, never persisted.
import type { PresenceEntry, SessionState, WsMessage } from './types.ts';

const INBOUND_MIN_INTERVAL_MS = 100; // 10 Hz cap per client
const FANOUT_INTERVAL_MS = 500;      // 2 Hz fan-out

/** Peer marker colours, as [r,g,b] in 0..1. Mirrors peerColors in
 *  theme/tokens.json so a client's chosen marker matches the palette the
 *  launcher and the Eden dialog use. Kept here as well because the server must
 *  be able to REJECT a colour it did not offer, and it cannot read the JSON. */
const PEER_COLORS: [number, number, number][] = [
  [0.910, 0.773, 0.278], // #e8c547
  [0.290, 0.639, 0.878], // #4aa3e0
  [0.878, 0.416, 0.290], // #e06a4a
  [0.494, 0.851, 0.341], // #7ed957
  [0.753, 0.478, 0.878], // #c07ae0
  [0.290, 0.878, 0.753], // #4ae0c0
  [0.878, 0.373, 0.659], // #e05fa8
  [0.627, 0.627, 0.290]  // #a0a04a
];

/**
 * Validate a client-chosen marker colour.
 *
 * This is a CLOSED set on purpose, not a free RGB triple. A marker is drawn
 * over someone else's terrain: accepting arbitrary values would let a client
 * paint the whole map cyan, and would let it send a 4KB array where a colour
 * belongs. Matching against the palette (tolerance 0.02, since the SQF side
 * rounds) means "unknown" is impossible and the index is recoverable, which is
 * what the draw side actually wants.
 */
function sanitizeColor(input: unknown): [number, number, number] | null {
  if (!Array.isArray(input) || input.length < 3) return null;
  const r = Number(input[0]);
  const g = Number(input[1]);
  const b = Number(input[2]);
  if (![r, g, b].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= -0.02 && n <= 1.02)) {
    return null;
  }
  const near = (a: number, c: number) => Math.abs(a - c) <= 0.02;
  for (const p of PEER_COLORS) {
    if (near(r, p[0]) && near(g, p[1]) && near(b, p[2])) return p;
  }
  return null;
}

/** Update presence for clientId; return 'throttled' if within INBOUND_MIN_INTERVAL_MS. */
function updatePresence(session: SessionState, clientId: string, presence: WsMessage, now?: number): { status: string } {
  now = now === undefined ? Date.now() : now;
  const prev = session.presence.get(clientId);
  if (prev && now - prev.updatedAt < INBOUND_MIN_INTERVAL_MS) {
    return { status: 'throttled' };
  }
  // A client that never sent a colour gets the default index 0, so the marker is
  // always defined: the draw side must never have to invent one.
  const color = sanitizeColor(presence.color) || PEER_COLORS[0];
  const entry: PresenceEntry = {
    clientId,
    selection: Array.isArray(presence.selection) ? (presence.selection as string[]).slice(0, 50) : [],
    camera: presence.camera || null,
    editing: presence.editing || null,
    color,
    colorIndex: PEER_COLORS.findIndex((p) => p[0] === color[0] && p[1] === color[1] && p[2] === color[2]),
    updatedAt: now
  };
  session.presence.set(clientId, entry);
  return { status: 'ok' };
}

/** Build a presence.state client list merged with display name/role. */
function presenceList(session: SessionState): (PresenceEntry & { name: string; role: string })[] {
  // Merge display names/roles from client records so Eden can show WHO is
  // where without a second lookup (the "real multiplayer" feel).
  return Array.from(session.presence.values()).map((p) => {
    const c = session.clients.get(p.clientId);
    return Object.assign({}, p, { name: c ? c.name : p.clientId, role: c ? c.role : 'editor' });
  });
}

module.exports = {
  updatePresence, presenceList, sanitizeColor,
  PEER_COLORS, INBOUND_MIN_INTERVAL_MS, FANOUT_INTERVAL_MS
};
