// Public lobby discovery + server version reporting. Pure logic (no sockets),
// so the whole thing is testable without a server.

import type { PublicLobby, SessionState } from './types.ts';

/** Cap on the discovery list. A busy server could otherwise return thousands
 *  of rows to a dialog that shows ten; the Eden Join tab sorts and slices. */
const MAX_LISTED = 200;

/** Age past which a session is not worth advertising. It has no connected
 *  client, so joining it would start from an empty room. 6h is deliberately
 *  generous: an author may leave a scene open for a long session. */
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

/** Grace window for a session with nobody connected yet.
 *
 *  A host opens Eden, hits "Create lobby", and the host client is still
 *  completing its handshake. Without a grace window that lobby would be
 *  invisible to its own creator for a fraction of a second, and pressing
 *  "refresh" in the Join tab would show a lobby that had not existed one
 *  second earlier. It also covers the create-then-connect ordering that the
 *  launcher relies on. After the window, an empty lobby is hidden. */
const EMPTY_GRACE_MS = 60 * 1000;

export interface LobbyQuery {
  /** 'public' returns only discoverable lobbies; 'all' returns everything
   *  (admin/debug use). Private lobbies are NEVER returned by 'public'. */
  visibility?: 'public' | 'all';
  /** Free-text filter over title, topic and host name. */
  search?: string;
  /** Hide lobbies that have no connected client. Default true. */
  hideEmpty?: boolean;
  /** Also list sessions older than MAX_AGE_MS (admin and creator views). */
  ignoreAge?: boolean;
  now?: number;
}

function hostName(session: SessionState): string {
  const host = session.hostId ? session.clients.get(session.hostId) : undefined;
  if (host && host.name) return host.name;
  // A session that lost its host still deserves a label rather than "".
  return 'unknown host';
}

function connectedCount(session: SessionState): number {
  let n = 0;
  for (const c of session.clients.values()) if (c.connected) n += 1;
  return n;
}

/** EEM version reported by the host, or '' when unknown. */
function hostVersion(session: SessionState): string {
  const host = session.hostId ? session.clients.get(session.hostId) : undefined;
  return (host && host.eemVersion) || '';
}

/**
 * Build the discovery list.
 *
 * SECURITY: this is the payload behind the Eden "Join" tab, so it must never
 * carry the join CODE. A code is the only credential a private lobby has;
 * publishing it would make the password check decorative. `hasPassword` is
 * published instead, which is what the UI needs to show a lock icon.
 */
function listLobbies(
  sessions: Iterable<SessionState>,
  q: LobbyQuery = {}
): PublicLobby[] {
  const mode = q.visibility === 'all' ? 'all' : 'public';
  const hideEmpty = q.hideEmpty !== false;
  const now = typeof q.now === 'number' ? q.now : Date.now();
  const needle = (q.search || '').trim().toLowerCase();

  const out: PublicLobby[] = [];
  for (const s of sessions) {
    if (mode === 'public' && s.settings.visibility !== 'public') continue;
    const players = connectedCount(s);
    const age = now - s.createdAt;
    // Empty lobbies are hidden, except during the grace window that covers a
    // host still completing its handshake. See EMPTY_GRACE_MS.
    if (hideEmpty && players === 0 && age > EMPTY_GRACE_MS) continue;
    if (age > MAX_AGE_MS && !q.ignoreAge) continue;

    const title = s.settings.title || '';
    const topic = s.settings.topic || '';
    const host = hostName(s);
    if (needle) {
      const hay = `${title} ${topic} ${host}`.toLowerCase();
      if (!hay.includes(needle)) continue;
    }

    out.push({
      sessionId: s.sessionId,
      title,
      topic,
      visibility: s.settings.visibility,
      hostName: host,
      players,
      maxPlayers: s.settings.maxPlayers,
      hasPassword: !!s.settings.password,
      revision: s.revision,
      createdAt: s.createdAt,
      requiredMods: (s.settings.requiredMods || []).map((m) => ({ ...m })),
      enforceMods: !!s.settings.enforceMods,
      eemVersion: hostVersion(s),
      // The terrain, so "which map are we on" is answered in the lobby list
      // instead of only after joining. Free-form: the client reported it, the
      // server relays it, the launcher prettifies it.
      map: s.settings.map || s.settings.world || '',
      world: s.settings.world || s.settings.map || '',
      branches: s.branches ? s.branches.size : 0
    });
  }

  // Busiest first, then freshest. A stable tiebreak on sessionId keeps the
  // list from reshuffling between two refreshes.
  out.sort((a, b) => {
    if (b.players !== a.players) return b.players - a.players;
    if (b.createdAt !== a.createdAt) return b.createdAt - a.createdAt;
    return a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0;
  });
  return out.slice(0, MAX_LISTED);
}

export interface VersionInfo {
  /** EEM server version, semver. */
  server: string;
  /** Wire protocol version. */
  protocol: number;
  /** EEM addon version the server expects (major must match). */
  eem: string;
  /** Node runtime, useful in a bug report. */
  node: string;
  platform: string;
  uptimeSec: number;
  sessions: number;
  startedAt: string;
}

function versionInfo(
  eemVersion: string,
  protocolVersion: number,
  serverVersion: string,
  startedAt: number,
  sessionCount: number,
  nodeVersion: string,
  platform: string
): VersionInfo {
  return {
    server: serverVersion,
    protocol: protocolVersion,
    eem: eemVersion,
    node: nodeVersion,
    platform,
    uptimeSec: Math.round((Date.now() - startedAt) / 1000),
    sessions: sessionCount,
    startedAt: new Date(startedAt).toISOString()
  };
}

module.exports = { listLobbies, versionInfo, MAX_LISTED, MAX_AGE_MS, EMPTY_GRACE_MS };
