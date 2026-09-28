'use strict';
// Presence: ephemeral per-client state, throttled, never persisted.
import type { PresenceEntry, SessionState, WsMessage } from './types.ts';
const { peerPalette } = require('./palette.ts');

const INBOUND_MIN_INTERVAL_MS = 100; // 10 Hz cap per client
const FANOUT_INTERVAL_MS = 500;      // 2 Hz fan-out

// The 40 colours the picker offers (8 hues x 5 tones), generated into
// palette.ts from theme/tokens.json by tools/gen_theme.cjs. The server has to
// be able to REJECT a colour it did not offer, and it cannot read the JSON, so
// the list is emitted rather than duplicated by hand - a hand copy is exactly
// how the eight-colour version drifted from the dialog without anyone noticing.
const PEER_COLORS: number[][] = peerPalette();

/**
 * Validate a client-chosen marker colour.
 *
 * This was a CLOSED set: the 40 generated picker colours, matched with a 0.02
 * tolerance because the SQF side rounds. The dialog now has a hex field, so the
 * picker is gone, and a closed set stopped being validation and started being a
 * silent no-op: a user typed #8A2BE2, Apply succeeded locally, the swatch moved,
 * and the server dropped the value and drew the default green. The two halves of
 * the feature disagreed, and nothing said so.
 *
 * What actually needs protecting is not the hue, it is the SHAPE and the RANGE:
 * a colour is three finite numbers between 0 and 1. Everything that made the
 * closed set worth having is still enforced - a 4KB array, a string, NaN, a
 * number outside 0..1, a two-element array are all rejected - and the tolerance
 * is kept as a clamp so a value that arrived through a couple of HSV round trips
 * lands on the edge instead of being thrown away.
 *
 * PEER_COLORS is still generated and still used, for the fallback and for
 * `colorIndex`, which the draw side uses to pick a label. A custom colour gets
 * -1, which every reader already treats as "no cell", rather than a lie.
 */
function sanitizeColor(input: unknown): number[] | null {
  if (!Array.isArray(input) || input.length !== 3) return null;
  const r = Number(input[0]);
  const g = Number(input[1]);
  const b = Number(input[2]);
  if (![r, g, b].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= -0.02 && n <= 1.02)) {
    return null;
  }
  // Snap to a whole 8-bit step. Storing 0.26347593 and drawing it is a
  // different colour on every peer that rounds differently.
  const q = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 255) / 255;
  return [q(r), q(g), q(b)];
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
