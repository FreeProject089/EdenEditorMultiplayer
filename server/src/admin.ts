'use strict';
// EEM server web administration: JSON API + single-page console.
// Zero dependencies. Dark, compact, utility styling (matches Arma menu tone).
//
// API (all JSON; mutating calls need the admin token when one is configured):
//   GET  /admin/                        -> console page (HTML)
//   GET  /admin/api/overview            -> { eem, protocol, uptime, sessions: [...] }
//   GET  /admin/api/log?since=<seq>     -> { log: [{ seq, t, kind, msg, sessionId, clientId }] }
//   POST /admin/api/snapshot { sessionId, label? } -> { revision, digest }
//   POST /admin/api/close    { sessionId }         -> { ok }
//   POST /admin/api/kick     { sessionId, clientId } -> { ok }
// Token: query ?token= or header x-eem-admin.
//
// Session mutations (same frames and checks as the websocket path, see
// docs/BRANCHES.md): POST with { sessionId, ... }, answered { ok, data } or
// { ok: false, error, message, data? } with status 200; 403 admin-denied when
// neither credential is valid.
//   POST /admin/api/branch { action: create|switch|delete|merge, name, from, into, strategy, clientId? }
//   POST /admin/api/snapshot { label? }             (also works for a member)
//   POST /admin/api/snapshot/diff    { id | revision | rev }
//   POST /admin/api/snapshot/restore { id | revision | rev }
// Credentials: the admin token (acts as the session host, or as `clientId` for
// a branch switch), OR a member's own clientId + resumeToken (body, or header
// x-eem-token), which acts as that member with that member's role rights.
//
// Read-only session views (git, activity, presence, session) are ALSO open to a
// session member: a request that carries the session's join code (header
// x-eem-code, or ?code=) is served for that one session, provided the session
// has no password. The code is what a player already holds to get in, so the
// browser needs nothing else; the session list, the clients list, the event log
// and every mutation stay admin-only.
//   GET  /admin/api/session             -> { session } for the code in x-eem-code

const { PAGE }: { PAGE: string } = require('./admin_page.ts');

const { safeEqual, reallyLocal }: { safeEqual(a: unknown, b: unknown): boolean; reallyLocal(req: unknown): boolean } = require('./limits.ts');
const { clientColor }: { clientColor(session: import('./types.ts').SessionState, clientId: string): string } = require('./presence.ts');
const { coalesceActivity }: { coalesceActivity(entries: { revision: number; at: number; clientId: string; entityId: string; type: string; author: string; color?: string }[], windowMs?: number): unknown[] } = require('./activity.ts');

function readBody(req: import('http').IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    let done = false;
    req.on('data', (c) => {
      if (done) return;
      body += c;
      if (body.length > 1e6) { done = true; try { req.destroy(); } catch (_) {} resolve(''); }
    });
    req.on('end', () => { if (!done) { done = true; resolve(body); } });
    req.on('error', () => { if (!done) { done = true; resolve(''); } });
  });
}

/** Like readBody, with the cap chosen by the caller; null when the body is over it. */
function readBodyMax(req: import('http').IncomingMessage, max: number): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    let done = false;
    req.on('data', (c: Buffer) => {
      if (done) return;
      size += c.length;
      // Over the cap: stop buffering but keep reading, so the 413 can be delivered; a sender that
      // keeps going far past the cap is cut off.
      if (size > max) { over = true; chunks.length = 0; if (size > max + 64 * 1024 * 1024) { done = true; try { req.destroy(); } catch (_) {} resolve(null); } return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(over ? null : Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', () => { if (!done) { done = true; resolve(null); } });
  });
}

import type { EventLogEntry, PeerLike, SessionState, SessionStoreLike, Snapshot, WsMessage } from './types.ts';

export interface AdminSessionJson {
  sessionId: string;
  code: string;
  players: { clientId: string; name: string; role: string; ready: boolean; connected: boolean }[];
  maxPlayers: number;
  revision: number;
  hasPassword: boolean;
  host: string | null;
  createdAt: number;
}

export interface AdminDeps {
  sessions: SessionStoreLike;
  peers: Set<PeerLike>;
  takeSnapshot(session: SessionState, label?: string): Snapshot;
  broadcast(session: SessionState, obj: WsMessage, exceptPeer: unknown): void;
  eventLog: EventLogEntry[];
  getToken(): string;
  /** Optional sink for one-line deprecation notices. */
  warn?(event: string, detail: string): void;
  // The two list projections, injected rather than imported, because admin.ts
  // must not depend on the git modules directly: the admin console is a
  // read-only window and the dependency graph says so. Both are the very
  // functions `v:1` uses, so the browser view and the Eden dialog cannot
  // disagree about what a branch or a snapshot is.
  listBranches(session: SessionState): {
    name: string; base: number; head: number; merged: boolean;
    commits: number; createdAt: number; by: string; label: string;
  }[];
  listSnapshots(session: SessionState): { revision: number; createdAt: number; label: string; digest: string }[];
  // The activity feed and the presence projection, same reasoning: injected so
  // admin.ts stays a read-only window and so the sentences are written in one
  // place instead of in a route handler.
  feed(session: SessionState, limit: number, nameOf: (clientId: string) => { name: string; role: string }): unknown[];
  authors(session: SessionState, nameOf: (clientId: string) => { name: string; role: string }): unknown[];
  presenceOf(session: SessionState): { clientId: string; name: string; role: string; position?: unknown; selection?: unknown; editing?: unknown; color?: unknown }[];
  /** Close a session for good (notify + drop peers + forget on disk). Optional:
   *  without it the admin route only unregisters the in-memory session. */
  dropSession?(session: SessionState): void;
  /** Run one v:1 frame as a session member and return what the handler sent.
   *  The branch and snapshot routes below go through it: one implementation,
   *  the same role checks as the websocket path. */
  runAs(session: SessionState, actorId: string, msg: Record<string, unknown>, forward: boolean): WsMessage[];
  /** The member an admin-token call acts as (the named client, else the host). */
  adminActor(session: SessionState, want: unknown): string | null;
  /** The member named by clientId when `token` is its resume token, else null. */
  memberActor(session: SessionState, clientId: unknown, token: unknown): string | null;
  /** Create a new session from a history archive (server.ts importArchive). */
  importArchive?(raw: unknown, want: { sessionId?: unknown; title?: unknown }): Record<string, unknown>;
  /** Largest import body accepted, bytes. */
  maxImportBytes?: number;
}

function createAdmin(deps: AdminDeps): {
  handleAdmin: (req: import('http').IncomingMessage, res: import('http').ServerResponse, url: URL) => Promise<boolean>;
  gitView: (s: SessionState) => Record<string, unknown>;
  activityView: (s: SessionState, limit: number) => Record<string, unknown>;
} {
  const { sessions, peers, takeSnapshot, broadcast, eventLog, getToken, listBranches, listSnapshots, feed, authors, presenceOf } = deps;
  // Constant-time (digest-compared) so neither content nor length of the token
  // leaks through timing. The query/body forms are kept for the launcher and the
  // console page, which pass the token that way.
  const tokenOk = (req: import('http').IncomingMessage, url: URL, body?: Record<string, unknown>): boolean => {
    const want = getToken();
    // No token configured: only a request that is really local (loopback socket and Host, no proxy header).
    // A tunnel to the loopback server arrives from 127.0.0.1 too and used to be "the operator".
    if (!want) return reallyLocal(req);
    const h = req.headers['x-eem-admin'];
    const cands: unknown[] = [url.searchParams.get('token'), Array.isArray(h) ? h[0] : h, body ? body.token : undefined];
    let ok = false;
    for (const c of cands) if (typeof c === 'string' && safeEqual(c, want)) ok = true;
    // Header callers are the supported form; a token valid only via the URL gets
    // a deprecation notice (URLs end up in access logs).
    const hv = Array.isArray(h) ? h[0] : h;
    if (ok && !safeEqual(hv, want)) {
      const q = url.searchParams.get('token');
      if (q && safeEqual(q, want) && deps.warn) deps.warn('http.deprecated_query_token', '/admin/api: ?token= is deprecated, send the x-eem-admin header');
    }
    return ok;
  };

  // A session member is someone who holds the join code of a session that has no
  // password (a password is a second credential the console cannot ask for).
  // Never applies to anything but reading that one session.
  const memberOk = (req: import('http').IncomingMessage, url: URL, s: SessionState | undefined | null): boolean => {
    if (!s || !s.code || (s.settings && s.settings.password)) return false;
    const h = req.headers['x-eem-code'];
    const given = Array.isArray(h) ? h[0] : h;
    const c = typeof given === 'string' && given ? given : (url.searchParams.get('code') || '');
    return c !== '' && safeEqual(String(c).toUpperCase(), String(s.code).toUpperCase());
  };
  // Admin token OR member code. The order matters for what an outsider learns:
  // an unknown session and a wrong code both answer admin-denied, so the route
  // cannot be used to probe which session ids exist.
  const canRead = (req: import('http').IncomingMessage, url: URL, s: SessionState | undefined | null): boolean =>
    tokenOk(req, url) || memberOk(req, url, s);

  // The projections below are shared with the in-game panel's ui.query, so the
  // browser and the panel are guaranteed to show the same JSON.
  function gitView(s: SessionState): Record<string, unknown> {
    // A session that has never been snapshotted has no list until the first
    // snapshot is materialised (same guard as the v:1 snapshot.list handler).
    if (!s.snapshot) takeSnapshot(s);
    const byBranch = new Map<string, string[]>();
    for (const [cid, c] of s.clients) {
      // Only people who are actually here: a member who left keeps its record
      // (for a reconnect) but is not "working on" anything right now.
      if (c && !c.connected) continue;
      const b = (c && c.branch) || 'main';
      const who = (c && c.name) || cid;
      if (!byBranch.has(b)) byBranch.set(b, []);
      (byBranch.get(b) as string[]).push(who);
    }
    return {
      sessionId: s.sessionId,
      revision: s.revision,
      branches: listBranches(s),
      snapshots: listSnapshots(s),
      byBranch: Object.fromEntries(byBranch),
      // Additive: one row per member with the branch they are on, so a UI can
      // show "Bravo is on feature-roads" with the right colour.
      members: Array.from(s.clients.entries()).filter(([, c]) => !c || c.connected).map(([cid, c]) => ({
        clientId: cid, name: (c && c.name) || cid, role: (c && c.role) || 'editor',
        color: clientColor(s, cid), branch: (c && c.branch) || 'main'
      })),
      players: Array.from(s.clients.entries()).map(([cid, c]) => ({
        clientId: cid, name: (c && c.name) || cid, role: (c && c.role) || 'player',
        ready: !!(c && c.ready), connected: !!(c && c.connected), branch: (c && c.branch) || 'main'
      }))
    };
  }

  function activityView(s: SessionState, limit: number): Record<string, unknown> {
    const nameOf = (cid: string) => {
      const c = cid ? s.clients.get(cid) : undefined;
      return { name: (c && c.name) || cid || '?', role: (c && c.role) || 'editor', color: clientColor(s, cid) };
    };
    const entries = feed(s, limit, nameOf);
    return {
      sessionId: s.sessionId,
      revision: s.revision,
      total: (s.ops || []).length,
      entries,
      // K4: the same entries as "Alice moved 3 objects" lines (2 s per author).
      groups: coalesceActivity(entries as unknown as Parameters<typeof coalesceActivity>[0], 2000),
      authors: authors(s, nameOf),
      presence: presenceOf(s)
    };
  }

  function sessionJson(s: SessionState): AdminSessionJson {
    return {
      sessionId: s.sessionId, code: s.code || '',
      players: Array.from(s.clients.entries()).map(([id, c]) => ({
        clientId: id, name: c.name, role: c.role, ready: !!c.ready, connected: !!c.connected
      })),
      maxPlayers: s.settings.maxPlayers, revision: s.revision,
      hasPassword: !!s.settings.password, host: s.hostId, createdAt: s.createdAt
    };
  }

  async function handleAdmin(req: import('http').IncomingMessage, res: import('http').ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname;
    if (req.method === 'GET' && path === '/admin/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end(PAGE);
      return true;
    }
    if (req.method === 'GET' && path === '/admin/api/overview') {
      if (!tokenOk(req, url)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      const { EEM_VERSION, PROTOCOL_VERSION }: { EEM_VERSION: string; PROTOCOL_VERSION: number } = require('./protocol.ts');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        eem: EEM_VERSION, protocol: PROTOCOL_VERSION, uptime: process.uptime(),
        sessions: Array.from(sessions.sessions.values()).map(sessionJson)
      }));
      return true;
    }
    // The branch and snapshot view, for the web client.
    //
    // Read-only on purpose. Every mutation here has a side effect on a mission
    // somebody is editing, and going through HTTP would mean a second
    // implementation of branch switching, merging and restore - three of the
    // operations where a subtle difference from the `v:1` path produces a wrong
    // mission rather than an error. So this route reports, and the browser
    // either asks a real Eden client to do it or waits for the broadcast.
    //
    // `current` is a list, not a single name, because branches are per client:
    // two people on main and one on a feature branch is a normal state, and a
    // single "current" would be a lie in the exact case that matters.
    if (req.method === 'GET' && path === '/admin/api/git') {
      const id = url.searchParams.get('sessionId') || '';
      const s = sessions.get(id);
      if (!canRead(req, url, s)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      if (!s) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unknown-session' })); return true; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(gitView(s)));
      return true;
    }
    // Who is here, what they did, and who is where.
    //
    // The Eden view draws presence in the 3D world, which answers "where is
    // that person" and nothing else. There is no scrollback anywhere: a player
    // moves something, closes Arma, and an hour later the question "what
    // changed and who did it" has no answer in the product. The op log holds
    // every answer already - it is the authoritative history - so this route
    // renders it instead of inventing a second log.
    //
    // Read-only, as the git route is: a feed that could not corrupt anything is
    // safe to serve to a browser with no permissions of its own.
    if (req.method === 'GET' && (path === '/admin/api/activity' || path === '/admin/api/presence')) {
      const s = sessions.get(url.searchParams.get('sessionId') || '');
      if (!canRead(req, url, s)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      if (!s) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unknown-session' })); return true; }
      const limit = Math.min(500, Math.max(1, parseInt(url.searchParams.get('limit') || '80', 10) || 80));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (path === '/admin/api/presence') {
        res.end(JSON.stringify({ sessionId: s.sessionId, revision: s.revision, presence: presenceOf(s) }));
      } else {
        res.end(JSON.stringify(activityView(s, limit)));
      }
      return true;
    }
    // Download the authoritative state: GET /admin/api/export?sessionId=&format=json|sqm&branch=
    // Same credentials as the other read views (admin token, or the join code of a
    // session without a password). Bounded (server/src/export.ts); never carries a secret.
    if (req.method === 'GET' && path === '/admin/api/export') {
      const s = sessions.get(url.searchParams.get('sessionId') || '');
      if (!canRead(req, url, s)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      if (!s) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unknown-session' })); return true; }
      const { exportSession }: { exportSession(s: SessionState, f: string, b?: string): { ok: true; contentType: string; filename: string; body: string } | { ok: false; error: string; message: string } } = require('./export.ts');
      const out = exportSession(s, url.searchParams.get('format') || 'json', url.searchParams.get('branch') || undefined);
      if (!out.ok) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: out.error, message: out.message })); return true; }
      res.writeHead(200, {
        'Content-Type': out.contentType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'attachment; filename="' + out.filename + '"'
      });
      res.end(out.body);
      return true;
    }
    // Create a NEW session from a history archive (the file `GET /v1/session/<id>/export` or the
    // Eden "Export history" produced). ADMIN ONLY: it makes a session out of a file. The body is
    // the archive itself, or { archive, sessionId?, title? }. Validated field by field in
    // archive.ts; refused with { ok:false, error, message } and nothing created otherwise.
    if (req.method === 'POST' && path === '/admin/api/import') {
      if (!tokenOk(req, url)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      const send = (code: number, obj: unknown): boolean => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); return true; };
      if (!deps.importArchive) return send(501, { ok: false, error: 'not-supported', message: 'this server cannot import' });
      const text = await readBodyMax(req, deps.maxImportBytes || 32 * 1024 * 1024);
      if (text === null) return send(413, { ok: false, error: 'too-large', message: 'the archive is larger than the server accepts' });
      let doc: unknown;
      try { doc = JSON.parse(text); } catch (_) { return send(400, { ok: false, error: 'bad-json', message: 'the file is not JSON' }); }
      let archive: unknown = doc;
      let want: { sessionId?: unknown; title?: unknown } = {};
      if (doc && typeof doc === 'object' && !Array.isArray(doc) && (doc as Record<string, unknown>).kind !== 'eem.history' && (doc as Record<string, unknown>).archive) {
        const w = doc as Record<string, unknown>;
        archive = w.archive;
        want = { sessionId: w.sessionId, title: w.title };
      }
      const r = deps.importArchive(archive, want);
      return send(r.ok ? 200 : (r.error === 'session-exists' ? 409 : (r.error === 'server-full' ? 503 : 400)), r);
    }
    // Every connected peer, and whether it is placed.
    //
    // A client in listen mode is in NO session, so it appears in no session's
    // presence list - the set of clients in a session is by definition the set
    // that is not listening. That is why this list exists and why it cannot be
    // derived from the per-session presence the browser already had: the one
    // client you most need to see is the one that per-session data cannot show.
    if (req.method === 'GET' && path === '/admin/api/clients') {
      if (!tokenOk(req, url)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      const out: { clientId: string; sessionId: string; listening: boolean; connected: boolean }[] = [];
      for (const pr of peers) {
        if (!pr || !(pr.clientId || pr.listenId)) continue;
        out.push({
          clientId: (pr.clientId || pr.listenId) as string,
          sessionId: pr.sessionId || '',
          listening: !pr.sessionId,
          connected: true
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ clients: out }));
      return true;
    }
    // Resolve a join code to its session, for a browser that holds only the code.
    if (req.method === 'GET' && path === '/admin/api/session') {
      const h = req.headers['x-eem-code'];
      const given = String((Array.isArray(h) ? h[0] : h) || url.searchParams.get('code') || '').toUpperCase();
      const s = given ? sessions.getByCode(given) : null;
      if (!s || !memberOk(req, url, s)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ session: { sessionId: s.sessionId, revision: s.revision, players: s.clients.size } }));
      return true;
    }
    if (req.method === 'GET' && path === '/admin/api/log') {
      if (!tokenOk(req, url)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ log: eventLog.filter((e) => e.seq > since).slice(-300) }));
      return true;
    }
    if (req.method === 'POST' && (path === '/admin/api/branch' || path === '/admin/api/snapshot/diff' || path === '/admin/api/snapshot/restore' || path === '/admin/api/snapshot')) {
      let body: Record<string, unknown> = {};
      try { const pj = JSON.parse(await readBody(req)); body = pj && typeof pj === 'object' && !Array.isArray(pj) ? pj : {}; } catch (_) { body = {}; }
      const send = (code: number, obj: unknown): boolean => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); return true; };
      const s = sessions.get(String(body.sessionId || ''));
      // A member acts with its own credentials and rights; otherwise the admin
      // token is required. An unknown session answers like a bad credential so
      // the route cannot be used to probe which ids exist.
      const th = req.headers['x-eem-token'];
      const presented = typeof body.resumeToken === 'string' ? body.resumeToken : (Array.isArray(th) ? th[0] : th);
      let actor: string | null = null;
      let isAdminCall = false;
      if (s && presented) actor = deps.memberActor(s, body.clientId, presented);
      if (!actor && tokenOk(req, url, body)) {
        if (!s) return send(200, { ok: false, error: 'unknown-session', message: 'unknown session' });
        isAdminCall = true;
      } else if (!actor) return send(403, { error: 'admin-denied' });
      if (!s) return send(403, { error: 'admin-denied' });
      // Snapshot save by an admin keeps the original direct path (no member needed).
      if (path === '/admin/api/snapshot' && isAdminCall) {
        const snap = takeSnapshot(s, typeof body.label === 'string' && body.label ? body.label.slice(0, 80) : 'admin');
        return send(200, { ok: true, revision: snap.revision, digest: snap.digest });
      }
      // The admin token acts as the host, unless it names a member of the session:
      // then it acts as THAT member, with that member's rights (a switch moves only them,
      // a restore rebuilds their branch, a created branch is theirs). The command line of
      // the launcher and of the terminal uses this to act for "the person at this PC".
      if (isAdminCall) actor = deps.adminActor(s, body.clientId);
      if (!actor) return send(200, { ok: false, error: 'no-actor', message: 'the session has no host to act as' });
      const str = (k: string, max: number): string => (typeof body[k] === 'string' ? (body[k] as string).slice(0, max) : '');
      let frame: Record<string, unknown>;
      let okKinds: string[];
      if (path === '/admin/api/branch') {
        const action = str('action', 16);
        if (action === 'create') {
          frame = { kind: 'branch.create', name: str('name', 64), label: str('label', 80) };
          if (str('from', 64)) frame.from = str('from', 64);
          okKinds = ['branch.state'];
        } else if (action === 'switch') { frame = { kind: 'branch.switch', name: str('name', 64) }; okKinds = ['branch.state']; }
        else if (action === 'delete') { frame = { kind: 'branch.delete', name: str('name', 64) }; okKinds = ['branch.deleted']; }
        else if (action === 'merge') {
          frame = { kind: 'branch.merge', from: str('from', 64) || str('name', 64), into: str('into', 64) || 'main', strategy: str('strategy', 8) || 'fail' };
          if (frame.strategy !== 'fail' && frame.strategy !== 'ours' && frame.strategy !== 'theirs') return send(200, { ok: false, error: 'bad-strategy', message: 'fail, ours or theirs' });
          okKinds = ['branch.merged', 'branch.mergeFailed'];
        } else return send(200, { ok: false, error: 'unknown-action', message: 'create, switch, delete or merge' });
      } else if (path === '/admin/api/snapshot') {
        frame = { kind: 'snapshot.create', label: str('label', 80) || 'manual' };
        okKinds = ['snapshot.saved'];
      } else {
        frame = { kind: path === '/admin/api/snapshot/diff' ? 'snapshot.diff' : 'snapshot.restore' };
        if (str('id', 64)) frame.id = str('id', 64);
        else {
          const rv = Number.isInteger(body.revision) ? body.revision : (Number.isInteger(body.rev) ? body.rev : undefined);
          if (rv === undefined || (rv as number) < 0) return send(200, { ok: false, error: 'bad-revision', message: 'a snapshot id or revision is required' });
          frame.revision = rv;
        }
        okKinds = [path === '/admin/api/snapshot/diff' ? 'snapshot.diffState' : 'snapshot.restored'];
      }
      const frames = deps.runAs(s, actor, frame, isAdminCall && path === '/admin/api/branch');
      const errF = frames.find((f) => f.kind === 'error');
      if (errF) return send(200, { ok: false, error: String(errF.code || 'refused'), message: String(errF.detail || errF.code || 'refused') });
      const got = frames.find((f) => okKinds.indexOf(f.kind) >= 0);
      if (!got) return send(200, { ok: false, error: 'no-result', message: 'the server did not answer the ' + String(frame.kind) + ' request' });
      const data: Record<string, unknown> = Object.assign({}, got);
      delete data.v; delete data.kind;
      if (got.kind === 'branch.mergeFailed') return send(200, { ok: false, error: 'merge-conflict', message: String(got.summary || 'conflicts'), data });
      if (got.kind === 'snapshot.saved') return send(200, { ok: true, revision: got.revision, digest: got.digest, data });
      return send(200, { ok: true, data });
    }
    if (req.method === 'POST' && (path === '/admin/api/snapshot' || path === '/admin/api/close' || path === '/admin/api/kick')) {
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(await readBody(req)) || {}; } catch (_) { body = {}; }
      if (!tokenOk(req, url, body)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      const s = sessions.get(String(body.sessionId || ''));
      if (!s) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unknown-session' })); return true; }
      if (path === '/admin/api/snapshot') {
        const snap = takeSnapshot(s, typeof body.label === 'string' && body.label ? body.label.slice(0, 80) : 'admin');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, revision: snap.revision, digest: snap.digest }));
        return true;
      }
      if (path === '/admin/api/close') {
        if (deps.dropSession) deps.dropSession(s);
        else {
          broadcast(s, { v: 1, kind: 'session.closed', sessionId: s.sessionId, reason: 'closed by admin' }, null);
          for (const p of peers) if (p.sessionId === s.sessionId) { try { p.close(); } catch (_) {} }
          sessions.close(s.sessionId);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return true;
      }
      // kick
      const target = String(body.clientId || '');
      if (!s.clients.has(target)) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unknown-client' })); return true; }
      for (const p of peers) {
        if (p.sessionId === s.sessionId && p.clientId === target) {
          try { p.send({ v: 1, kind: 'kicked', sessionId: s.sessionId, reason: 'kicked by admin' }); } catch (_) {}
          try { p.close(); } catch (_) {}
        }
      }
      sessions.leave(s, target);
      const { publicLobbyState }: { publicLobbyState(session: SessionState): WsMessage } = require('./lobby.ts');
      broadcast(s, publicLobbyState(s), null);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return true;
    }
    return false;
  }

  return { handleAdmin, gitView, activityView };
}

module.exports = { createAdmin };
