'use strict';
// Presence: ephemeral per-client state, throttled, never persisted.
import type { PresenceEntry, SessionState, WsMessage } from './types.ts';

const INBOUND_MIN_INTERVAL_MS = 100; // 10 Hz cap per client
const FANOUT_INTERVAL_MS = 500;      // 2 Hz fan-out

/** Update presence for clientId; return 'throttled' if within INBOUND_MIN_INTERVAL_MS. */
function updatePresence(session: SessionState, clientId: string, presence: WsMessage, now?: number): { status: string } {
  now = now === undefined ? Date.now() : now;
  const prev = session.presence.get(clientId);
  if (prev && now - prev.updatedAt < INBOUND_MIN_INTERVAL_MS) {
    return { status: 'throttled' };
  }
  const entry: PresenceEntry = {
    clientId,
    selection: Array.isArray(presence.selection) ? (presence.selection as string[]).slice(0, 50) : [],
    camera: presence.camera || null,
    editing: presence.editing || null,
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

module.exports = { updatePresence, presenceList, INBOUND_MIN_INTERVAL_MS, FANOUT_INTERVAL_MS };
