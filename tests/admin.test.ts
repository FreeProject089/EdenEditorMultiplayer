'use strict';
// Admin + HTTP surface: web console page must be REACHABLE (no redirect loop),
// JSON API auth, session listing. Regression test for the /admin/ -> /admin/
// 302 loop that made the console unreachable in a browser.
const assert = require('assert');
const http = require('http');
const vm = require('vm');
const path = require('path');
const fs = require('fs');
const { createServer }: { createServer(o?: Record<string, unknown>): { httpServer: import('http').Server; close(): Promise<void> } } = require('../server/src/server.ts');
import type { Op, SimEdenLike } from '../server/src/types.ts';
const { SimEden, makeOp }: { SimEden: new (clientId: string, sessionId: string) => SimEdenLike; makeOp(o: unknown): Op } = require('./helpers.ts');

interface Res { status: number; location: string; body: string; type: string }

function get(port: number, path: string, headers?: Record<string, string>): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method: 'GET', headers: headers || {} }, (res: import('http').IncomingMessage) => {
      let body = '';
      res.on('data', (c: Buffer) => { body += c.toString('utf8'); });
      res.on('end', () => resolve({
        status: res.statusCode || 0,
        location: String(res.headers.location || ''),
        body,
        type: String(res.headers['content-type'] || '')
      }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => { req.destroy(new Error('http-timeout')); });
    req.end();
  });
}

function post(port: number, path: string, body: unknown): Promise<Res> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, path, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
    }, (res: import('http').IncomingMessage) => {
      let out = '';
      res.on('data', (c: Buffer) => { out += c.toString('utf8'); });
      res.on('end', () => resolve({
        status: res.statusCode || 0,
        location: String(res.headers.location || ''),
        body: out,
        type: String(res.headers['content-type'] || '')
      }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => { req.destroy(new Error('http-timeout')); });
    req.end(payload);
  });
}

async function test(port: number): Promise<string> {
  const A = new SimEden('cli_admin', 'sess_admin');
  await A.connect(port);

  // The regression: '/admin/' must be SERVED (200 html), not redirected onto
  // itself. Assert on a single hop, mirroring how a browser behaves.
  const page = await get(port, '/admin/');
  assert.strictEqual(page.status, 200, 'GET /admin/ must be 200, got ' + page.status + ' -> ' + page.location);
  assert.ok(/text\/html/.test(page.type), '/admin/ is html, got ' + page.type);
  assert.ok(page.body.length > 0, '/admin/ body non-empty');

  // The slash-less form still canonicalises with exactly one redirect.
  const bare = await get(port, '/admin');
  assert.strictEqual(bare.status, 302, 'GET /admin redirects, got ' + bare.status);
  assert.strictEqual(bare.location, '/admin/', 'redirect target is /admin/, got ' + bare.location);
  assert.notStrictEqual(bare.location, '/admin', 'redirect must not target itself');

  // Public discovery endpoint. The key is `lobbies` (not `sessions`) since the
  // discovery change, and the payload must never carry a join code.
  const list = await get(port, '/v1/sessions');
  assert.strictEqual(list.status, 200, '/v1/sessions is 200');
  const parsed = JSON.parse(list.body) as {
    v: number;
    lobbies: { sessionId: string; players: number; code?: string; visibility: string }[];
  };
  assert.ok(Array.isArray(parsed.lobbies), 'lobbies is an array');
  const mine = parsed.lobbies.find((s) => s.sessionId === 'sess_admin');
  assert.ok(mine, 'joined session is listed');
  assert.strictEqual(mine && mine.players, 1, 'one connected player');
  // SECURITY: the join code is the only credential a private lobby has, so the
  // discovery payload must not publish it.
  assert.ok(
    parsed.lobbies.every((l) => !('code' in l)),
    'discovery payload leaks a join code'
  );

  // Private lobbies are not discoverable at all.
  const admin = JSON.parse((await get(port, '/admin/api/overview')).body) as {
    sessions: { sessionId: string; code: string }[];
  };
  const victim = admin.sessions.find((s) => s.sessionId);
  assert.ok(victim, 'overview lists a session to work with');
  await post(port, '/v1/session', { sessionId: 'sess_hidden', code: '', visibility: 'private', title: 'secret room' });
  const afterPrivate = JSON.parse((await get(port, '/v1/sessions')).body) as { lobbies: { sessionId: string }[] };
  assert.ok(
    !afterPrivate.lobbies.some((l) => l.sessionId === 'sess_hidden'),
    'a private lobby must not appear in discovery'
  );
  assert.ok(
    !JSON.stringify(afterPrivate).includes('secret room'),
    'a private lobby title must not leak'
  );

  // Version endpoint: what the launcher and the Eden About tab display.
  const ver = await get(port, '/v1/version');
  assert.strictEqual(ver.status, 200, '/v1/version is 200');
  const v = JSON.parse(ver.body) as { server: string; protocol: number; eem: string; node: string; uptimeSec: number };
  assert.ok(v.server && v.eem, 'version reports server and eem versions');
  assert.strictEqual(typeof v.protocol, 'number', 'protocol version is a number');
  assert.ok(v.node.startsWith('v'), 'node version looks like a version string');
  assert.ok(v.uptimeSec >= 0, 'uptime is present');

  // Admin API answers JSON (token-gated endpoints included).
  const overview = await get(port, '/admin/api/overview');
  assert.strictEqual(overview.status, 200, 'overview is 200 without a token');
  const ov = JSON.parse(overview.body) as { eem: string; protocol: number; sessions: unknown[] };
  assert.ok(/^\d+\.\d+\.\d+$/.test(ov.eem), 'overview carries EEM_VERSION, got ' + ov.eem);
  assert.strictEqual(ov.protocol, 1, 'overview carries protocol 1');

  const log = await get(port, '/admin/api/log?since=0');
  assert.strictEqual(log.status, 200, 'log is 200');
  assert.ok(Array.isArray((JSON.parse(log.body) as { log: unknown[] }).log), 'log is an array');

  // Unknown paths 404 as JSON rather than falling through to the admin page.
  const missing = await get(port, '/nope');
  assert.strictEqual(missing.status, 404, 'unknown path is 404, got ' + missing.status);

  // ---- the git view ----------------------------------------------------
  // This route exists for the web panel, and the whole reason it reuses
  // branchList/snapshotList instead of reshaping anything is that the browser
  // and the Eden dialog must not be able to disagree. So the test asserts the
  // agreement rather than the shape: if someone ever hand-rolls a second
  // serialisation, this fails.
  //
  // The two wire replies are collected FIRST, then HTTP is asked. Interleaving
  // them deadlocks: the HTTP call materialises the first snapshot, which
  // broadcasts, and the client then has to drain a frame it did not ask for
  // before its own reply shows up. Asking in one direction only keeps the
  // assertion and the inbox independent.
  A.ws.send({ v: 1, kind: 'branch.list', sessionId: 'sess_admin' });
  A.ws.send({ v: 1, kind: 'snapshot.list', sessionId: 'sess_admin' });
  const overWire = await A.waitFor('branch.list', 5000);
  const wireSnaps = await A.waitFor('snapshot.list', 5000);

  const gitRes = await get(port, '/admin/api/git?sessionId=sess_admin');
  assert.strictEqual(gitRes.status, 200, '/admin/api/git is 200');
  const g = JSON.parse(gitRes.body) as {
    sessionId: string; revision: number;
    branches: { name: string; base: number; head: number; commits: number }[];
    snapshots: { revision: number; label: string; digest: string }[];
    byBranch: Record<string, string[]>;
    players: { clientId: string; branch: string }[];
  };
  assert.strictEqual(g.sessionId, 'sess_admin', 'git view names the session');
  assert.ok(g.branches.length > 0, 'git view lists at least main, got ' + JSON.stringify(g.branches));
  assert.ok(Array.isArray(g.snapshots) && g.snapshots.length > 0, 'git view lists snapshots');
  assert.ok(g.snapshots.every((s) => typeof s.digest === 'string' && s.digest.length > 0), 'every snapshot carries a digest');

  // THE invariant. branch.list over the websocket is what the Eden GIT tab
  // renders; this is what the browser renders. Same session, same moment.
  //
  // The non-emptiness assertions are load-bearing, not decoration. A
  // deepStrictEqual between two empty lists passes, so without them this whole
  // comparison would go green if both views broke in the same way - which is
  // the failure mode it exists to catch.
  const wireNames = (overWire.branches as { name: string }[]).map((b) => b.name).sort();
  const httpNames = g.branches.map((b) => b.name).sort();
  const wireRevs = (wireSnaps.snapshots as { revision: number }[]).map((s) => s.revision);
  assert.ok(wireNames.length > 0, 'the wire branch list is not empty, or the comparison below is vacuous');
  assert.ok(wireRevs.length > 0, 'the wire snapshot list is not empty, or the comparison below is vacuous');
  assert.deepStrictEqual(
    httpNames, wireNames,
    'the web view and the Eden view disagree about the branch list'
  );
  assert.deepStrictEqual(
    g.snapshots.map((s) => s.revision),
    wireRevs,
    'the web view and the Eden view disagree about the snapshot list'
  );

  // byBranch is a map, not a single "current": two people on main and one on a
  // feature branch is a normal state and a single value would be a lie there.
  assert.ok(g.byBranch && typeof g.byBranch === 'object', 'byBranch is an object');
  const where = new Set(Object.values(g.byBranch).flat());
  assert.ok(where.has('cli_admin'), 'byBranch places the client on a branch, got ' + JSON.stringify(g.byBranch));
  assert.ok(g.players.every((p) => typeof p.branch === 'string' && p.branch.length > 0), 'every player reports a branch');

  // An unknown session is an error in the body, not a crash and not an empty
  // list: "no branches" and "no such session" are different answers.
  const ghost = JSON.parse((await get(port, '/admin/api/git?sessionId=nope')).body) as { error?: string };
  assert.strictEqual(ghost.error, 'unknown-session', 'unknown session is reported, not faked as empty');

  // ---- the activity feed ------------------------------------------------
  // The one view Eden cannot offer: presence is drawn in 3D, and there is no
  // scrollback anywhere, so "what changed and who did it" had no answer in the
  // product. These ops go through the real submission path, so the feed is
  // exercised on the same log the replay engine reads.
  const sid = 'sess_admin';
  const e1 = 'ent_act1';
  A.local(makeOp({ clientId: 'cli_admin', sessionId: sid, entityId: e1, type: 'entity.create', payload: { class: 'Land_CamoBox', position: [10, 0, 20] } }));
  await A.waitForRevision(1, 5000);
  A.local(makeOp({ clientId: 'cli_admin', sessionId: sid, entityId: e1, type: 'entity.attribute', payload: { key: 'description', value: 'poste de comando' } }));
  await A.waitForRevision(2, 5000);
  A.local(makeOp({ clientId: 'cli_admin', sessionId: sid, entityId: e1, type: 'entity.transform', payload: { position: [11.5, 0, 21] } }));
  await A.waitForRevision(3, 5000);

  const actRes = await get(port, '/admin/api/activity?sessionId=' + sid);
  assert.strictEqual(actRes.status, 200, '/admin/api/activity is 200');
  const a = JSON.parse(actRes.body) as {
    total: number;
    entries: { revision: number; author: string; text: string; type: string; branch: string }[];
    authors: { clientId: string; name: string; ops: number; entities: number }[];
    presence: { clientId: string; name: string }[];
  };
  assert.ok(a.total >= 3, 'the feed counts the submitted ops, got ' + a.total);
  // Newest first, because the reader is working and the latest action must be
  // on screen without a scroll. Descending revisions is the assertion.
  const revs = a.entries.map((e) => e.revision);
  assert.deepStrictEqual(revs.slice().sort((x, y) => y - x), revs, 'the feed must be newest first');
  assert.ok(revs.length <= 80, 'the feed honours its limit, got ' + revs.length);

  const byType = (t: string) => a.entries.find((e) => e.type === t);
  assert.ok(byType('entity.create'), 'the create is in the feed');
  assert.match(String(byType('entity.create')!.text), /created Land_CamoBox/, 'create reads as a sentence, got ' + byType('entity.create')!.text);
  assert.match(String(byType('entity.attribute')!.text), /description/, 'the attribute name is in the sentence');
  // A rounded coordinate, not 11.500000000000002 and not 11.5.000.
  assert.match(String(byType('entity.transform')!.text), /11\.5 0 21/, 'the new position is readable, got ' + byType('entity.transform')!.text);
  assert.ok(a.entries.every((e) => typeof e.text === 'string' && e.text.length > 0), 'every entry has a sentence');
  assert.ok(a.entries.every((e) => e.branch === 'main' || typeof e.branch === 'string'), 'every entry names a branch');

  // The author is resolved to a display name, not a clientId, and the same
  // resolver serves the per-author totals.
  assert.ok(a.entries.every((e) => e.author === 'cli_admin'), 'the author is the display name, got ' + JSON.stringify(a.entries.map((e) => e.author)));
  const me = a.authors.find((x) => x.clientId === 'cli_admin' || x.name === 'cli_admin');
  assert.ok(me, 'the author appears in the totals');
  assert.ok(me!.ops >= 3, 'the author total counts their ops, got ' + me!.ops);
  assert.strictEqual(me!.entities, 1, 'one entity touched across three ops, got ' + me!.entities);

  // presence: the same projection Eden receives, so a browser and a client
  // cannot disagree about who is in the session. It has to be sent first:
  // presence is opt-in per client, and an empty array is the honest answer for
  // a client that has never reported one.
  assert.deepStrictEqual(a.presence, [], 'a client that never reported presence is absent, not invented');
  A.presence([e1], { x: 5, y: 0, z: 6 });
  await new Promise((r) => setTimeout(r, 300));
  const presAfter = JSON.parse((await get(port, '/admin/api/presence?sessionId=' + sid)).body) as {
    presence: { clientId: string; name: string; role: string; selection?: unknown }[];
  };
  assert.ok(presAfter.presence.some((p) => p.clientId === 'cli_admin'), 'the client is present once it reports', JSON.stringify(presAfter.presence));
  assert.ok(presAfter.presence[0].name === 'cli_admin', 'presence carries the display name');
  assert.ok(presAfter.presence[0].role, 'presence carries a role');

  const actGhost = JSON.parse((await get(port, '/admin/api/activity?sessionId=nope')).body) as { error?: string };
  assert.strictEqual(actGhost.error, 'unknown-session', 'activity reports an unknown session');

  // ---- the map a lobby is on -------------------------------------------
  // "Which map are we on" was answerable nowhere: the discovery payload had no
  // terrain, so a joiner found out by joining and loading. The field is a
  // bounded free string relayed from the host's client, deliberately not a
  // whitelist, because a CUP map is a valid answer and a whitelist would reject
  // exactly the custom terrain this exists to identify.
  //
  // Sent with lobby.settings, not lobby.create, because create does not persist
  // the settings object at all - measured here, and it is a pre-existing gap,
  // not something this route introduced. The client re-sends on every lobby
  // refresh, so the value lands either way; a lobby that exists but was never
  // refreshed reports "" and shows no map rather than a wrong one.
  A.ws.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { map: 'Tanoa' } });
  await new Promise((r) => setTimeout(r, 250));
  const withMap = JSON.parse((await get(port, '/v1/sessions')).body) as { lobbies: { sessionId: string; map?: string }[] };
  const mapLobby = withMap.lobbies.find((l) => l.sessionId === sid);
  assert.ok(mapLobby, 'the session is discoverable');
  assert.strictEqual(mapLobby!.map, 'Tanoa', 'the terrain is published, got ' + JSON.stringify(mapLobby!.map));

  // Bounded and stripped, not rejected. A name with control characters is a
  // real risk in a list that every client renders; a name with an accent is a
  // real terrain, and dropping the whole field over one would put us back to
  // showing nothing.
  A.ws.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { map: 'Liv\u00f3nia' } });
  await new Promise((r) => setTimeout(r, 250));
  const accented = JSON.parse((await get(port, '/v1/sessions')).body) as { lobbies: { sessionId: string; map?: string }[] };
  assert.strictEqual(accented.lobbies.find((l) => l.sessionId === sid)!.map, 'Liv\u00f3nia', 'an accented terrain survives intact');

  A.ws.send({ v: 1, kind: 'lobby.settings', sessionId: sid, settings: { map: 'A' + 'b'.repeat(200) } });
  await new Promise((r) => setTimeout(r, 250));
  const bounded = JSON.parse((await get(port, '/v1/sessions')).body) as { lobbies: { sessionId: string; map?: string }[] };
  assert.strictEqual(bounded.lobbies.find((l) => l.sessionId === sid)!.map!.length, 64, 'the terrain is bounded at 64, got ' + bounded.lobbies.find((l) => l.sessionId === sid)!.map!.length);

  // ---- ui.open: the button that gets you out of the engine --------------
  // Eden cannot render HTML, so the full interface opens in the OS browser
  // instead. The chain is addon -> server -> launcher -> browser, and this
  // tests the middle of it: the request is queued, the client is told, and the
  // launcher can read it with a cursor.
  const uiEmpty = JSON.parse((await get(port, '/v1/ui?since=0')).body) as { events: unknown[] };
  assert.deepStrictEqual(uiEmpty.events, [], 'no ui event before one is asked for');

  A.ws.send({ v: 1, kind: 'ui.open', view: 'git', sessionId: sid });
  const ack = await A.waitFor('ui.opened', 4000);
  assert.strictEqual(ack.view, 'git', 'the client is told which view opened');

  const uiOnce = JSON.parse((await get(port, '/v1/ui?since=0')).body) as { events: { seq: number; view: string; sessionId: string }[] };
  assert.strictEqual(uiOnce.events.length, 1, 'exactly one event queued');
  assert.strictEqual(uiOnce.events[0].view, 'git', 'the view is recorded');
  assert.strictEqual(uiOnce.events[0].sessionId, sid, 'the session is recorded');

  // The launcher polls with a cursor, so a second read must not repeat what it
  // already saw. A queue that ignores `since` opens a browser window on every
  // poll, which is the kind of bug that only shows up as annoyance.
  const uiCursor = JSON.parse((await get(port, '/v1/ui?since=' + uiOnce.events[0].seq)).body) as { events: unknown[] };
  assert.deepStrictEqual(uiCursor.events, [], 'since= is honoured, an event is delivered once');

  // The view name reaches a shell command on the launcher side, so it is
  // validated as a bare token and a bad one falls back rather than travelling.
  A.ws.send({ v: 1, kind: 'ui.open', view: 'a; rm -rf /', sessionId: sid });
  await new Promise((r) => setTimeout(r, 300));
  const uiInj = JSON.parse((await get(port, '/v1/ui?since=0')).body) as { events: { view: string }[] };
  const lastView = uiInj.events[uiInj.events.length - 1].view;
  assert.ok(/^[a-z0-9_-]{1,24}$/.test(lastView), 'the view is a bare token, got ' + JSON.stringify(lastView));
  assert.strictEqual(lastView, 'git', 'a rejected view falls back to the default');

  // ---- joining over HTTP ------------------------------------------------
  // There was no join route. The launcher posted its joins to /v1/session, which
  // only creates, so joining by code silently made a brand new empty session and
  // joining a lobby from the list answered `session-exists`. Two broken paths
  // that both looked like flaky networking.
  const made = JSON.parse((await post(port, '/v1/session', { sessionId: 'sess_join', settings: { title: 'ops' } })).body) as {
    sessionId: string; code: string;
  };
  assert.ok(made.code, 'a created session hands back a code, got ' + JSON.stringify(made));

  const byCode = JSON.parse((await post(port, '/v1/join', { code: made.code })).body) as { ok: boolean; sessionId: string; code: string };
  assert.strictEqual(byCode.ok, true, 'joining by code works, got ' + JSON.stringify(byCode));
  assert.strictEqual(byCode.sessionId, 'sess_join', 'joining by code resolves the right session');
  assert.strictEqual(byCode.code, made.code, 'the code comes back so the launcher can show it');

  const byId = JSON.parse((await post(port, '/v1/join', { sessionId: 'sess_join' })).body) as { ok: boolean; sessionId: string };
  assert.strictEqual(byId.ok, true, 'joining a lobby by id works, got ' + JSON.stringify(byId));

  // A bad code is refused with a reason, and - the part that matters - it does
  // NOT create anything. Creating a session on a failed join is what made the
  // old path so confusing: the user got a code back and a room with nobody in it.
  const before = JSON.parse((await get(port, '/v1/sessions')).body) as { lobbies: unknown[] };
  const bad = JSON.parse((await post(port, '/v1/join', { code: 'ZZZZZZ' })).body) as { error: string };
  assert.strictEqual(bad.error, 'bad-code', 'a wrong code is refused, got ' + JSON.stringify(bad));
  const after = JSON.parse((await get(port, '/v1/sessions')).body) as { lobbies: unknown[] };
  assert.strictEqual(after.lobbies.length, before.lobbies.length, 'a refused join creates no session');

  // ---- putting a client into a session from the browser ----------------
  // This is the message that makes the web interface the front door. Eden has
  // no webview, so the browser holds the lists; but a client has to JOIN from
  // inside the game, because that is where collect3DENHistory and the 3DEN
  // world live. So the browser decides and the addon obeys.
  //
  // Routed by clientId, and that is not a detail: peer.sessionId is null for a
  // client that is connected and browsing, so a join addressed to the session
  // would reach nobody - the whole set of clients in a session is, by
  // definition, the set that is not in it.
  A.ws.send({ v: 1, kind: 'client.join', clientId: 'cli_admin', code: made.code });
  const asked = await A.waitFor('join.request', 4000);
  assert.strictEqual(asked.sessionId, 'sess_join', 'the client is told which session to join, got ' + asked.sessionId);
  assert.strictEqual(asked.via, 'server', 'the join is issued by the server, not by the asker');
  assert.strictEqual(asked.forClientId, 'cli_admin', 'the request names the client it is for');

  // The admission check runs server-side, before the client is told anything. A
  // client that honoured a join the server had not vetted would be a client
  // that can be talked into a password-protected session.
  const wrongSession = new Promise((resolve) => setTimeout(resolve, 400));
  A.ws.send({ v: 1, kind: 'client.join', clientId: 'cli_admin', code: 'ZZZZZZ' });
  await wrongSession;
  assert.ok(A.broadcasts.every((m) => m.kind !== 'join.request'), 'a refused client.join never reaches the client');

  const noSuch = JSON.parse((await post(port, '/v1/client/join', { clientId: 'nobody' })).body) as { error?: string };
  assert.strictEqual(noSuch.error, 'unknown-client', 'joining a client that is not connected is refused, got ' + JSON.stringify(noSuch));

  // ---- the clients you can place ----------------------------------------
  // A client in listen mode is in NO session, so it is in no session's presence
  // list: the set of clients in a session is by definition the set that is not
  // listening. That is why this list cannot be derived from the presence data
  // the browser already had - the one client you need to see is the one that
  // data cannot show.
  const clientsRes = JSON.parse((await get(port, '/admin/api/clients')).body) as {
    clients: { clientId: string; sessionId: string; listening: boolean }[];
  };
  const mine2 = clientsRes.clients.find((c) => c.clientId === 'cli_admin');
  assert.ok(mine2, 'the connected client is listed, got ' + JSON.stringify(clientsRes.clients));
  // A is in sess_admin, its own session, and never actually joined sess_join -
  // the client.join test sent a join.request and this client answered nothing.
  // So the invariant is "placed somewhere, therefore not listening", not a
  // particular session id. Asserting sess_join here would be asserting that a
  // test client behaves like a real one.
  assert.strictEqual(mine2!.listening, false, 'a client that holds a session is not reported as listening');
  assert.ok(typeof mine2!.sessionId === 'string' && mine2!.sessionId.length > 0,
    'and it reports the session it holds, got ' + JSON.stringify(mine2!.sessionId));

  // ---- the console landing ---------------------------------------------
  // The page is what the in-game button opens on a machine with no launcher, so
  // it has to stand alone: no external request, every nav target a real view,
  // and the view hash (the contract with the addon) has to resolve.
  const html = page.body;
  assert.ok(!/(src|href)\s*=\s*["']?(https?:)?\/\//i.test(html), 'the console loads nothing from another origin');
  assert.ok(!/@import|<link\b(?![^>]*\brel="icon"[^>]*href="data:)|url\(\s*["']?https?:/i.test(html), 'the console has no external stylesheet, font or import');
  assert.ok(/#ffb000/i.test(html) && /#12140f/i.test(html) && /#ece5d2/i.test(html), 'the console carries the ACETATE palette');
  const navViews = Array.from(html.matchAll(/<a href="#([a-z]+)" data-v="([a-z]+)">/g)).map((m) => [m[1], m[2]]);
  assert.deepStrictEqual(navViews.map((n) => n[0]), ['sessions', 'clients', 'git', 'activity'], 'four views in the nav');
  assert.ok(navViews.every((n) => n[0] === n[1]), 'each nav link targets the view it names');
  const fence = /\/\*VIEW-BEGIN\*\/([\s\S]*?)\/\*VIEW-END\*\//.exec(html);
  assert.ok(fence, 'viewFromHash is fenced so it can be tested alone');
  const viewFromHash = vm.runInNewContext((fence as RegExpExecArray)[1] + '; viewFromHash') as (h: string) => string;
  const want: [string, string][] = [
    ['#git', 'git'], ['#activity', 'activity'], ['#sessions', 'sessions'], ['#clients', 'clients'],
    ['#status', 'sessions'], ['', 'sessions'], ['#', 'sessions'], ['#nope', 'sessions'], ['#GIT', 'sessions'], ['#<script>', 'sessions'], ['#a/b', 'sessions'], ['#git/x', 'git']
  ];
  for (const [hh, vv] of want) assert.strictEqual(viewFromHash(hh), vv, 'hash ' + JSON.stringify(hh) + ' -> ' + vv + ', got ' + viewFromHash(hh));
  // Every token the addon can send lands on a real page.
  for (const v of ['git', 'activity', 'clients', 'status', 'sessions']) {
    assert.ok(['git', 'activity', 'sessions', 'clients'].includes(viewFromHash('#' + v)), 'addon view ' + v + ' lands on a real page');
  }

  // ---- a session member reads without the admin token -------------------
  // The join code is what a player already holds. With an admin token set, the
  // read-only views of ONE session open to that code; everything else does not.
  const tdir = path.join(__dirname, '.tmp-data-admin-member');
  fs.rmSync(tdir, { recursive: true, force: true });
  const tsrv = createServer({ dataDir: tdir, adminToken: 'tok-console' });
  await new Promise<void>((r) => tsrv.httpServer.listen(0, () => r()));
  const tp = (tsrv.httpServer.address() as import('net').AddressInfo).port;
  try {
    const mk = JSON.parse((await post(tp, '/v1/session', { sessionId: 'sess_member', settings: { title: 'crew' } })).body) as { code: string };
    assert.ok(mk.code, 'the token server made a session');
    const codeH = { 'x-eem-code': mk.code };
    assert.strictEqual((await get(tp, '/admin/api/git?sessionId=sess_member')).status, 403, 'no credential: git is refused');
    assert.strictEqual((await get(tp, '/admin/api/git?sessionId=sess_member', { 'x-eem-code': 'WRONG1' })).status, 403, 'wrong code: git is refused');
    const g = await get(tp, '/admin/api/git?sessionId=sess_member', codeH);
    assert.strictEqual(g.status, 200, 'the session code opens git, got ' + g.status);
    assert.strictEqual((JSON.parse(g.body) as { sessionId: string }).sessionId, 'sess_member', 'and it is that session');
    assert.strictEqual((await get(tp, '/admin/api/activity?sessionId=sess_member', codeH)).status, 200, 'the code opens activity');
    assert.strictEqual((await get(tp, '/admin/api/presence?sessionId=sess_member', codeH)).status, 200, 'the code opens presence');
    const who = JSON.parse((await get(tp, '/admin/api/session', codeH)).body) as { session?: { sessionId: string } };
    assert.strictEqual(who.session && who.session.sessionId, 'sess_member', 'a code resolves to its session');
    assert.strictEqual((await get(tp, '/admin/api/export?sessionId=sess_member&format=json')).status, 403, 'no credential: export is refused');
    assert.strictEqual((await get(tp, '/admin/api/export?sessionId=sess_member&format=json', codeH)).status, 200, 'a member code downloads the export');
    // A code opens ITS session only, and reads nothing else.
    await post(tp, '/v1/session', { sessionId: 'sess_other', settings: {} });
    assert.strictEqual((await get(tp, '/admin/api/git?sessionId=sess_other', codeH)).status, 403, 'a code does not open another session');
    for (const p2 of ['/admin/api/overview', '/admin/api/clients', '/admin/api/log?since=0']) {
      assert.strictEqual((await get(tp, p2, codeH)).status, 403, 'a code does not open ' + p2);
    }
    const closeTry = await post(tp, '/admin/api/close', { sessionId: 'sess_member', code: mk.code });
    assert.strictEqual(closeTry.status, 403, 'a code never authorises an action');
    assert.strictEqual((await get(tp, '/admin/api/git?sessionId=nope')).status, 403, 'an unknown session and a wrong code look the same');
    assert.strictEqual((await get(tp, '/admin/api/overview', { 'x-eem-admin': 'tok-console' })).status, 200, 'the admin token still opens everything');
    // A password-protected session is not readable with the code alone.
    await post(tp, '/v1/session', { sessionId: 'sess_locked', settings: { password: 'pw' } });
    const lk = JSON.parse((await get(tp, '/admin/api/overview', { 'x-eem-admin': 'tok-console' })).body) as { sessions: { sessionId: string; code: string }[] };
    const lc = (lk.sessions.find((x) => x.sessionId === 'sess_locked') || { code: '' }).code;
    assert.strictEqual((await get(tp, '/admin/api/git?sessionId=sess_locked', { 'x-eem-code': lc })).status, 403, 'a password session is not opened by its code');
  } finally {
    await tsrv.close();
    fs.rmSync(tdir, { recursive: true, force: true });
  }

  // ---- export: the authoritative state as a download ------------------
  {
    const exSid = 'sess_admin';
    const j = await get(port, '/admin/api/export?sessionId=' + exSid + '&format=json');
    assert.strictEqual(j.status, 200, 'export json is 200, got ' + j.status);
    assert.ok(/attachment; filename="EEM_sess_admin_main_r\d+\.json"/.test(String((await new Promise<string>((r) => { http.get({ host: '127.0.0.1', port, path: '/admin/api/export?sessionId=' + exSid + '&format=json' }, (rs: import('http').IncomingMessage) => { r(String(rs.headers['content-disposition'] || '')); rs.resume(); }); })))), 'export is a named attachment');
    const jd = JSON.parse(j.body) as { kind: string; meta: { revision: number; sessionId: string }; entities: { class: string; entityId: string }[] };
    assert.strictEqual(jd.kind, 'eem.export', 'export json kind');
    assert.strictEqual(jd.meta.sessionId, exSid, 'export names its session');
    assert.ok(jd.entities.some((e) => e.class === 'Land_CamoBox'), 'the folded entity is exported');
    assert.ok(!/resumeToken|password|"code"/.test(j.body), 'the export carries no secret');
    const sq = await get(port, '/admin/api/export?sessionId=' + exSid + '&format=sqm');
    assert.strictEqual(sq.status, 200, 'export sqm is 200');
    assert.ok(/class Mission/.test(sq.body) && /class Item0/.test(sq.body) && /type="Land_CamoBox";/.test(sq.body), 'sqm text has the entity');
    assert.ok(/sqm-like/.test(sq.body.split('\n')[0]), 'the file says it is not an Eden save');
    const bf = await get(port, '/admin/api/export?sessionId=' + exSid + '&format=xml');
    assert.strictEqual(JSON.parse(bf.body).error, 'bad-format', 'unknown format refused');
    const bb = await get(port, '/admin/api/export?sessionId=' + exSid + '&format=json&branch=nope');
    assert.strictEqual(JSON.parse(bb.body).error, 'unknown-branch', 'unknown branch refused');
    const un = await get(port, '/admin/api/export?sessionId=nope');
    assert.strictEqual(JSON.parse(un.body).error, 'unknown-session', 'unknown session reported');
  }

  // People on the console: one colorFor, names not ids.
  assert.ok(/function colorFor\(/.test(html) && (html.match(/function colorFor\(/g) || []).length === 1, 'the console has exactly one colorFor');
  assert.ok(!/function pencil\(/.test(html) && !/pencil\(/.test(html), 'the old second colour function is gone');
  assert.ok((html.match(/charCodeAt\(/g) || []).length === 1, 'only colorFor hashes a name');
  assert.ok(/pin\(colorFor\(/.test(html) && /displayName\(a\)/.test(html) && /displayName\(p\)/.test(html), 'people rows use colorFor and displayName');
  assert.ok(!/h\('span', \{ class: 'mono dim' \}, \[c\.clientId\]\)/.test(html), 'the clients list does not print the full client id');

  A.close();
  return 'admin: /admin/ page served, API 200, git view matches v:1, activity readable, lobby map published, ui.open queued, join over HTTP works, client.join routes, clients list reports placement, console landing self-contained + view hash, member code reads one session only, 404 fallback OK';
}

module.exports = { test };
