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

const PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>EEM — Server Console</title>
<style>
:root{--bg:#0d0f0c;--panel:#151814;--line:#2a2e26;--txt:#d6d3c3;--dim:#8a8778;--acc:#c7a13b;--ok:#7fae5c;--bad:#c05b4d;--mono:ui-monospace,Consolas,monospace}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.45 var(--mono);padding:0}
header{background:#000;border-bottom:2px solid var(--acc);padding:10px 16px;display:flex;gap:16px;align-items:baseline;flex-wrap:wrap}
header h1{font-size:15px;margin:0;letter-spacing:2px;color:var(--acc)}
header span{color:var(--dim);font-size:12px}
main{padding:12px 16px;max-width:1100px}
section{background:var(--panel);border:1px solid var(--line);margin:0 0 12px;padding:10px 12px}
h2{font-size:12px;letter-spacing:2px;color:var(--acc);margin:0 0 8px;text-transform:uppercase}
table{width:100%;border-collapse:collapse;font-size:12px}
th{text-align:left;color:var(--dim);border-bottom:1px solid var(--line);padding:4px 6px;font-weight:normal}
td{border-bottom:1px solid #1d201b;padding:4px 6px;vertical-align:top}
button{background:#22251f;color:var(--txt);border:1px solid var(--line);padding:3px 10px;font:inherit;font-size:12px;cursor:pointer;margin:1px 2px}
button:hover{border-color:var(--acc);color:#fff}
button.danger:hover{border-color:var(--bad);color:var(--bad)}
input{background:#000;color:var(--txt);border:1px solid var(--line);padding:3px 6px;font:inherit;font-size:12px}
.code{color:var(--acc);font-weight:bold;letter-spacing:1px}
.dim{color:var(--dim)} .ok{color:var(--ok)} .bad{color:var(--bad)}
#log{white-space:pre-wrap;max-height:300px;overflow-y:auto;font-size:11.5px}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:4px 0}
</style></head><body>
<header><h1>EEM // SERVER CONSOLE</h1><span id="meta">connecting…</span>
<span style="flex:1"></span><span>admin token <input id="token" size="10" placeholder="(none)"></span></header>
<main>
<section><h2>Sessions</h2><div id="sessions">—</div>
<div class="row"><button id="refresh">Refresh now</button><span class="dim" id="note"></span></div></section>
<section><h2>Event log</h2><div id="log">—</div></section>
</main>
<script>
let token = '';
let lastSeq = 0;
const $ = (id) => document.getElementById(id);
$('token').addEventListener('change', (e) => { token = e.target.value; load(); });
async function api(path, body) {
  const opt = { headers: {} };
  if (token) opt.headers['x-eem-admin'] = token;
  if (body) { opt.method = 'POST'; opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(Object.assign({ token }, body)); }
  const r = await fetch(path, opt);
  return r.json();
}
function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
async function load() {
  try {
    const o = await api('/admin/api/overview' + (token ? '?token=' + encodeURIComponent(token) : ''));
    if (o.error) { $('meta').textContent = 'denied: ' + o.error + ' (set token)'; return; }
    $('meta').textContent = 'EEM ' + esc(o.eem) + ' · proto ' + o.protocol + ' · up ' + Math.floor(o.uptime) + 's';
    let h = '<table><tr><th>Session</th><th>Code</th><th>Players</th><th>Rev</th><th>Created</th><th>Actions</th></tr>';
    for (const s of o.sessions) {
      h += '<tr><td>' + esc(s.sessionId) + (s.hasPassword ? ' 🔒' : '') + '<br><span class="dim">' + s.players.map((p) => esc(p.name) + ' (' + esc(p.role) + (p.ready ? ',ready' : '') + (p.connected ? '' : ',off') + ')').join(', ') + '</span></td>'
        + '<td class="code">' + esc(s.code || '—') + '</td>'
        + '<td>' + s.players.filter((p) => p.connected).length + '/' + s.maxPlayers + '</td>'
        + '<td>' + s.revision + '</td>'
        + '<td class="dim">' + new Date(s.createdAt).toLocaleTimeString() + '</td>'
        + '<td><button data-act="snap" data-s="' + esc(s.sessionId) + '">Snapshot</button>'
        + '<button data-act="backup" data-s="' + esc(s.sessionId) + '">Backup</button>'
        + '<button data-act="close" data-s="' + esc(s.sessionId) + '" class="danger">Close</button><br>'
        + s.players.map((p) => '<button data-act="kick" data-s="' + esc(s.sessionId) + '" data-c="' + esc(p.clientId) + '" class="danger" title="kick ' + esc(p.name) + '">✕ ' + esc(p.name) + '</button>').join('') + '</td></tr>';
    }
    $('sessions').innerHTML = h + '</table>';
    $('sessions').querySelectorAll('button').forEach((b) => b.addEventListener('click', async () => {
      const a = b.dataset.act, s = b.dataset.s;
      if (a === 'close' && !confirm('Close session ' + s + '? Clients are dropped. Snapshots stay on disk.')) return;
      let r;
      if (a === 'snap') r = await api('/admin/api/snapshot', { sessionId: s, label: 'admin' });
      else if (a === 'backup') r = await api('/admin/api/snapshot', { sessionId: s, label: 'backup:' + new Date().toISOString().slice(0, 19).replace('T', ' ') });
      else if (a === 'close') r = await api('/admin/api/close', { sessionId: s });
      else if (a === 'kick') {
        if (!confirm('Kick ' + b.dataset.c + '?')) return;
        r = await api('/admin/api/kick', { sessionId: s, clientId: b.dataset.c });
      }
      $('note').textContent = JSON.stringify(r).slice(0, 160);
      load();
    }));
    const l = await api('/admin/api/log?since=' + lastSeq + (token ? '&token=' + encodeURIComponent(token) : ''));
    if (l.log && l.log.length) {
      lastSeq = l.log[l.log.length - 1].seq;
      const el = $('log');
      el.textContent += l.log.map((e) => '#' + e.seq + ' ' + new Date(e.t).toLocaleTimeString() + ' [' + e.kind + '] ' + (e.sessionId ? e.sessionId + ' ' : '') + (e.clientId ? e.clientId + ' ' : '') + e.msg).join('\n') + '\n';
      el.scrollTop = el.scrollHeight;
    }
  } catch (e) { $('meta').textContent = 'unreachable: ' + e.message; }
}
$('refresh').addEventListener('click', load);
load(); setInterval(load, 2000);
</script></body></html>`;

function readBody(req: import('http').IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 1e6) { try { req.destroy(); } catch (_) {} resolve(''); } });
    req.on('end', () => resolve(body));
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
}

function createAdmin(deps: AdminDeps): { handleAdmin: (req: import('http').IncomingMessage, res: import('http').ServerResponse, url: URL) => Promise<boolean> } {
  const { sessions, peers, takeSnapshot, broadcast, eventLog, getToken, listBranches, listSnapshots, feed, authors, presenceOf } = deps;
  const tokenOk = (req: import('http').IncomingMessage, url: URL, body?: Record<string, unknown>): boolean =>
    !getToken() || url.searchParams.get('token') === getToken() ||
    req.headers['x-eem-admin'] === getToken() || (!!body && body.token === getToken());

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
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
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
      if (!tokenOk(req, url)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      const id = url.searchParams.get('sessionId') || '';
      const s = sessions.get(id);
      if (!s) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unknown-session' })); return true; }
      // The same guard the `v:1` snapshot.list handler applies, and for the same
      // reason: a session that has never been snapshotted has no list until the
      // first snapshot is materialised. Without this the web view shows an empty
      // list where the Eden dialog shows one entry, and the whole point of
      // serving branchList/snapshotList rather than reshaping them here is that
      // the two views cannot disagree.
      if (!s.snapshot) takeSnapshot(s);
      const byBranch = new Map<string, string[]>();
      for (const [cid, c] of s.clients) {
        const b = (c && c.branch) || 'main';
        const who = (c && c.name) || cid;
        if (!byBranch.has(b)) byBranch.set(b, []);
        (byBranch.get(b) as string[]).push(who);
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        sessionId: s.sessionId,
        revision: s.revision,
        branches: listBranches(s),
        snapshots: listSnapshots(s),
        byBranch: Object.fromEntries(byBranch),
        players: Array.from(s.clients.entries()).map(([cid, c]) => ({
          clientId: cid, name: (c && c.name) || cid, role: (c && c.role) || 'player',
          ready: !!(c && c.ready), connected: !!(c && c.connected), branch: (c && c.branch) || 'main'
        }))
      }));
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
      if (!tokenOk(req, url)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      const s = sessions.get(url.searchParams.get('sessionId') || '');
      if (!s) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'unknown-session' })); return true; }
      // One resolver for every name in the payload. A feed that shows a raw
      // clientId next to a display name somewhere else in the same response is
      // a bug report about the feed.
      const nameOf = (cid: string) => {
        const c = cid ? s.clients.get(cid) : undefined;
        return { name: (c && c.name) || cid || '?', role: (c && c.role) || 'editor' };
      };
      const limit = parseInt(url.searchParams.get('limit') || '80', 10) || 80;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (path === '/admin/api/presence') {
        res.end(JSON.stringify({ sessionId: s.sessionId, revision: s.revision, presence: presenceOf(s) }));
      } else {
        res.end(JSON.stringify({
          sessionId: s.sessionId,
          revision: s.revision,
          total: (s.ops || []).length,
          entries: feed(s, limit, nameOf),
          authors: authors(s, nameOf),
          presence: presenceOf(s)
        }));
      }
      return true;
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
        if (!pr || !pr.clientId) continue;
        out.push({
          clientId: pr.clientId,
          sessionId: pr.sessionId || '',
          listening: !pr.sessionId,
          connected: true
        });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ clients: out }));
      return true;
    }
    if (req.method === 'GET' && path === '/admin/api/log') {
      if (!tokenOk(req, url)) { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'admin-denied' })); return true; }
      const since = parseInt(url.searchParams.get('since') || '0', 10) || 0;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ log: eventLog.filter((e) => e.seq > since).slice(-300) }));
      return true;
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
        broadcast(s, { v: 1, kind: 'session.closed', sessionId: s.sessionId, reason: 'closed by admin' }, null);
        for (const p of peers) if (p.sessionId === s.sessionId) { try { p.close(); } catch (_) {} }
        sessions.close(s.sessionId);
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

  return { handleAdmin };
}

module.exports = { createAdmin };
