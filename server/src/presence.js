'use strict';
// Presence: ephemeral per-client state, throttled, never persisted.

const INBOUND_MIN_INTERVAL_MS = 100; // 10 Hz cap per client
const FANOUT_INTERVAL_MS = 500;      // 2 Hz fan-out

function updatePresence(session, clientId, presence, now) {
  now = now === undefined ? Date.now() : now;
  const prev = session.presence.get(clientId);
  if (prev && now - prev.updatedAt < INBOUND_MIN_INTERVAL_MS) {
    return { status: 'throttled' };
  }
  session.presence.set(clientId, {
    clientId,
    selection: Array.isArray(presence.selection) ? presence.selection.slice(0, 50) : [],
    camera: presence.camera || null,
    editing: presence.editing || null,
    updatedAt: now
  });
  return { status: 'ok' };
}

function presenceList(session) {
  // Merge display names/roles from client records so Eden can show WHO is
  // where without a second lookup (the "real multiplayer" feel).
  return Array.from(session.presence.values()).map((p) => {
    const c = session.clients.get(p.clientId);
    return Object.assign({}, p, { name: c ? c.name : p.clientId, role: c ? c.role : 'editor' });
  });
}

module.exports = { updatePresence, presenceList, INBOUND_MIN_INTERVAL_MS, FANOUT_INTERVAL_MS };
