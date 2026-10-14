// A Node stand-in for the SQF side of the in-game panel.
//
// In the game the panel talks to SQF through exactly one door: A3API.SendAlert(text)
// (page -> SQF, frames ["HELLO", ..] / ["CALL", id, name, args] / ["CHUNK", ..]) and
// EEMP._ack / _resolve / _push (SQF -> page). This file plays the SQF side of that
// door: it answers HELLO and CALL, and turns each CALL into the SAME server message
// the addon sends (addon/functions/fn_panelCall.sqf and the fn_panel*.sqf it uses),
// over a real WebSocket to a real EEM server. So a click in the page ends up as a
// real server-side effect, and what the server answers comes back through _push.
//
// What it is NOT: it does not run any SQF. Whether fn_panelCall.sqf really does
// this in the engine is what the in-game autotest (AT21) is for. What it pins down
// is the CONTRACT between page and SQF: every name the page calls is answered, with
// the shape the page reads.
//
// Two vocabularies are accepted, because the page is moving from the first to the
// second (contract K5): the legacy positional calls (host, join, branchCreate, ...)
// and the named ones (lobby.create, branch.merge, identity.set, ... with one
// object argument). Legacy answers {ok:true}; K5 answers {ok:true, data}.
import { Peer, sleep } from './harness.mjs';

const b64 = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const HEX = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;

/** fn_panelTap: the reqId the server echoed, or '' when none. */
function rqOf(m) { return typeof m.reqId === 'string' ? m.reqId : ''; }

export class SqfShim {
  constructor({ serverPort, serverUrl, sessions }) {
    this.serverPort = serverPort;
    this.serverUrl = serverUrl;
    this.sessions = sessions;
    this.page = null;
    this.log = [];           // every CALL: {name, args, answer}
    this.sent = [];          // every message sent to the server
    this.clipboard = [];
    this.serverErrors = [];  // every error frame the server sent, for diagnostics
    this.opened = [];        // console.open / openLauncher targets
    this.closed = 0;
    this.chunks = new Map();
    this.fragsIn = new Map();
    this.peer = null;
    // The real round trip is not instantaneous: a ui.query goes page -> SQF ->
    // extension -> server -> extension poll -> SQF -> ExecJS. `latency` is what that
    // costs, applied to every ui.result / diff / merge push (never to a CALL answer:
    // panelResolve is immediate). 0 keeps the old, synchronous behaviour.
    this.latency = 0;
    this.noiseTimer = null;
    this.dirtyAt = -1; this.dirtySent = -1;
    this.pump = null;
    // Test hooks. rewrite(m) -> m' changes a message on its way to the server (to provoke a
    // real refusal); mute(kind) -> true swallows a server confirmation (to provoke silence).
    this.rewrite = null;
    this.mute = null;
    this.reset();
  }

  /** Other players' presence reaches the tap at 2 Hz per peer: simulate that traffic. */
  noise(ms) {
    if (this.noiseTimer) clearInterval(this.noiseTimer);
    this.noiseTimer = ms ? setInterval(() => this.stamp(), ms) : null;
    if (this.noiseTimer && this.noiseTimer.unref) this.noiseTimer.unref();
  }

  /** fn_panelTap only stamps a time; the pump of fn_panelInit turns stamps into <= 2 dirty pushes a second. */
  stamp() { this.dirtyAt = Date.now(); }

  reset() {
    if (this.peer) { try { this.peer.close(); } catch (_) { /* gone */ } }
    this.peer = null;
    this.log = []; this.sent = []; this.serverErrors = []; this.selection = [];
    this.state = { connected: false, sessionId: '', revision: 0, branch: 'main', name: 'E2E Player', color: '#e8b923', peers: [], lastCode: '' };
    this.clientId = 'cli_panel_' + Math.random().toString(16).slice(2, 8);
  }

  close() { this.noise(0); this.reset(); }

  /** Wire the fake A3API into a page (once per page object; survives reloads). */
  async attach(page) {
    this.page = page;
    if (!this.pump) {
      this.pump = setInterval(() => {
        if (this.dirtyAt > this.dirtySent) { this.dirtySent = this.dirtyAt; this.push('dirty', true); }
      }, 500);
      if (this.pump.unref) this.pump.unref();
    }
    await page.send('Runtime.addBinding', { name: 'eemSend' });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.A3API = { SendAlert: function (s) { window.eemSend(String(s)); } };' });
    page.on('Runtime.bindingCalled', (p) => { if (p.name === 'eemSend') this.onFrame(p.payload); });
  }

  // ---- state helpers used by the suites ---------------------------------------
  async connect() {
    if (this.peer) return;
    const peer = new Peer(this.serverPort, this.clientId, '', this.state.name);
    await peer.connect();
    peer.onFrame = (m) => this.onServer(m);
    this.peer = peer;
    this.state.connected = true;
  }

  async joinSession(sessionId, extra = {}) {
    await this.connect();
    this.peer.sessionId = sessionId;
    this.sendServer(Object.assign({ kind: 'session.join', sessionId, clientId: this.clientId, name: this.state.name, since: 0, caps: [], color: this.state.color }, extra));
    const t0 = Date.now();
    while (this.state.sessionId !== sessionId && Date.now() - t0 < 5000) await sleep(20);
    if (this.state.sessionId !== sessionId) throw new Error('shim could not join ' + sessionId);
  }

  sendServer(o) {
    let m = Object.assign({ v: 1 }, o);
    if (this.rewrite) m = this.rewrite(m) || m;
    this.sent.push(m);
    if (this.peer) this.peer.send(m);
  }

  // ---- server -> page ---------------------------------------------------------
  onServer(m) {
    const st = this.state;
    if (m.kind === 'frag') {
      // Contract C2: a big frame arrives as `frag` parts (the shim asks for them with
      // caps:['frag']); the SQF side reassembles, so the shim must too. Without this a
      // large git/activity view (after the sweep has grown the session) was silently dropped.
      if (typeof m.fragId !== 'string' || !Number.isInteger(m.i) || !Number.isInteger(m.n)) return;
      const c = this.fragsIn.get(m.fragId) || { n: m.n, parts: [], got: 0 };
      if (c.parts[m.i] === undefined) { c.parts[m.i] = String(m.part); c.got += 1; }
      this.fragsIn.set(m.fragId, c);
      if (c.got === c.n) {
        this.fragsIn.delete(m.fragId);
        let whole; try { whole = JSON.parse(c.parts.join('')); } catch (_) { return; }
        this.onServer(whole);
      }
      return;
    }
    switch (m.kind) {
      case 'session.created':
        st.sessionId = m.sessionId; st.lastCode = m.code || '';
        this.push('session.created', { sessionId: m.sessionId, code: m.code || '', reqId: rqOf(m) });
        this.dirty();
        break;
      case 'session.state':
        st.sessionId = m.sessionId || st.sessionId;
        if (m.snapshot && m.snapshot.revision) st.revision = Math.max(st.revision, m.snapshot.revision);
        this.dirty();
        break;
      case 'op.broadcast':
        if (m.op && m.op.revision > st.revision) st.revision = m.op.revision;
        this.dirty();
        break;
      case 'presence.state':
        st.peers = (m.clients || []).map((c) => Object.assign({}, c));
        this.dirty();
        break;
      case 'ui.result': this.push('ui.result', m); break;
      // fn_dispatchMsg: diff.state is summarised and pushed to the page on its own channel.
      case 'diff.state': {
        const ents = Array.isArray(m.diff && m.diff.entities) ? m.diff.entities : [];
        this.push('diff.state', { reqId: rqOf(m), from: m.from, to: m.to, counts: (m.diff && m.diff.counts) || {}, total: ents.length, entries: ents.slice(0, 200).map((e) => ({ entityId: e.entityId || e.id || '?', change: e.change || 'modified', fields: e.fields || [] })) });
        break;
      }
      // fn_panelTap: the merge outcome is forwarded as merge.result.
      case 'branch.merged': case 'branch.mergeFailed': {
        this.push('merge.result', { reqId: rqOf(m), ok: m.kind === 'branch.merged', from: m.from || m.branch || '', into: m.into || 'main', strategy: m.strategy || 'fail', merged: m.applied || 0, conflicts: (m.conflicts || []).slice(0, 50) });
        this.dirty();
        break;
      }
      case 'error': case 'join.refused': this.serverErrors.push((m.code || '?') + (m.detail ? ' ' + m.detail : '')); this.push('server.error', { code: m.code || '?', detail: m.detail || '', reqId: rqOf(m) }); break;
      case 'branch.switched': if (m.branch) st.branch = m.branch; this.dirty(); break;
      case 'branch.state': if (m.switched && m.branch) st.branch = m.branch; this.ack(m); this.dirty(); break;
      case 'branch.deleted': case 'snapshot.saved': case 'snapshot.restored': this.ack(m); this.dirty(); break;
      default:
        if (/^(branch|snapshot|lock|lobby)\./.test(m.kind)) this.dirty();
    }
  }

  dirty() { this.stamp(); }

  /** fn_panelTap: the confirmations of create / switch / delete / save / restore, as git.ack. */
  ack(m) {
    if (this.mute && this.mute(m.kind)) return;
    this.push('git.ack', { kind: m.kind, branch: m.branch || '', label: m.label || '', revision: m.revision == null ? -1 : m.revision, created: m.created === true, switched: m.switched === true, reqId: rqOf(m) });
  }

  async push(channel, value) {
    if (!this.page) return;
    if (this.latency && channel !== 'dirty') await sleep(this.latency);
    try { await this.page.eval(`window.EEMP && window.EEMP._push(${JSON.stringify(channel)}, ${JSON.stringify(b64(value))})`); } catch (_) { /* page is reloading */ }
  }

  async resolve(id, ok, value) {
    if (!this.page) return;
    try { await this.page.eval(`window.EEMP && window.EEMP._resolve(${id}, ${ok ? 'true' : 'false'}, ${JSON.stringify(b64(value))})`); } catch (_) { /* page is reloading */ }
  }

  // ---- page -> SQF ------------------------------------------------------------
  info() {
    const s = this.state;
    return {
      addon: '0.2.0', arma: '2.22 (e2e)', profile: 'E2E', displayName: s.name,
      connected: s.connected, listening: s.connected && !s.sessionId,
      clientId: s.connected ? this.clientId : '', sessionId: s.sessionId,
      url: '127.0.0.1:' + this.serverPort, revision: s.revision, branch: s.branch, lang: 'en',
      color: s.color, peers: s.peers
    };
  }

  onFrame(text) {
    let f;
    try { f = JSON.parse(text); } catch (_) { this.log.push({ name: '<unparseable frame>', args: [text.slice(0, 80)], answer: null }); return; }
    if (!Array.isArray(f)) return;
    if (f[0] === 'CHUNK') {
      const [, mid, i, n, part] = f;
      const c = this.chunks.get(mid) || { n, parts: [] };
      c.parts[i] = part;
      this.chunks.set(mid, c);
      if (c.parts.filter((x) => x !== undefined).length === c.n) { this.chunks.delete(mid); this.onFrame(c.parts.join('')); }
      return;
    }
    if (f[0] === 'HELLO') {
      this.page.eval(`window.EEMP && window.EEMP._ack(${JSON.stringify(b64(this.info()))})`).catch(() => {});
      return;
    }
    if (f[0] === 'CALL') {
      const [, id, name, args] = f;
      Promise.resolve(this.call(String(name), Array.isArray(args) ? args : [])).then((ans) => {
        this.log.push({ name, args, answer: ans });
        this.resolve(id, true, ans);
      }, (e) => {
        const ans = { ok: false, error: 'shim-exception', message: String(e && e.message || e) };
        this.log.push({ name, args, answer: ans });
        this.resolve(id, true, ans);
      });
    }
  }

  /** The dispatcher: mirrors fn_panelCall.sqf's switch, plus the K5 names. */
  async call(name, args) {
    const named = args.length > 0 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) && name !== 'query';
    const a = named ? args[0] : null;
    const k5 = name.includes('.');
    const good = (data) => (k5 ? { ok: true, data: data === undefined ? {} : data } : (data && typeof data === 'object' && !Array.isArray(data) && data.__legacy ? data.__legacy : { ok: true }));
    const bad = (error, message) => ({ ok: false, error, message: message || error });
    // fn_actReqId: the page's per-call id, or one generated here; the server echoes it.
    const rq = (a && typeof a.reqId === 'string' && a.reqId.length > 0 && a.reqId.length <= 32) ? a.reqId : 's' + Math.floor(Math.random() * 1e9);
    const st = this.state;
    const sid = st.sessionId;
    const needServer = () => (st.connected ? null : bad('offline', 'not connected to an EEM server'));
    const needSession = () => needServer() || (sid ? null : bad('no-session', 'join a session first'));

    switch (name) {
      case 'ping': return { ok: true, pong: args[0] || '' };
      case 'log': return { ok: true };
      case 'info': return this.info();
      case 'view': return { ok: true };
      case 'close': this.closed += 1; return { ok: true };
      // fn_panelCall 'selection': what Eden has selected, as uuids (read-only). The shim has no
      // Eden: tests set `shim.selection` to the uuids the 'Eden' selection resolves to.
      case 'selection': {
        const u = Array.isArray(this.selection) ? this.selection.filter((x) => typeof x === 'string').slice(0, 16) : [];
        return { ok: true, data: { uuids: u, selected: u.length } };
      }
      case 'query': {
        const [view, prm, rid] = args;
        if (!['status', 'sessions', 'git', 'activity', 'history', 'clients'].includes(view)) return bad('bad-view');
        if (typeof rid !== 'number' || rid < 0) return bad('bad-request-id');
        const off = needServer(); if (off) return off;
        const qs = (prm && prm.sessionId) || sid;
        const params = { limit: Math.min(200, Math.max(1, (prm && prm.limit) || 60)) };
        if (qs) params.sessionId = qs;
        // fn_panelCall: history takes an optional branch and entity, both plain strings
        if (prm && typeof prm.branch === 'string' && prm.branch) params.branch = prm.branch;
        if (prm && typeof prm.entityId === 'string' && prm.entityId) params.entityId = prm.entityId;
        this.sendServer({ kind: 'ui.query', reqId: rid, view, params, clientId: this.clientId, caps: ['frag'] });
        return { ok: true, sent: true };
      }
      case 'connect': await this.connect(); return good();
      case 'reconnect': this.reset(); await this.connect(); return good();
      case 'disconnect': this.reset(); return good();
      case 'host': case 'lobby.create': {
        const off = needServer(); if (off) return off;
        const o = a || { title: args[0], visibility: args[1], password: args[2], maxPlayers: args[3] };
        const visibility = o.visibility === 'private' ? 'private' : 'public';
        const maxPlayers = Math.min(64, Math.max(1, Number.isInteger(o.maxPlayers) ? o.maxPlayers : 8));
        const title = String(o.title || '').slice(0, 48);
        const m = { kind: 'session.create', clientId: this.clientId, name: st.name, color: st.color, eemVersion: '0.2.0', armaVersion: '2.22', caps: [], since: 0, maxPlayers, world: 'Altis', requiredMods: [], settings: { visibility, title, map: 'Altis' } };
        if (o.password) m.password = String(o.password);
        m.reqId = rq;
        this.sendServer(m);
        return good({ requested: true, world: 'Altis', mods: [] });
      }
      case 'join': case 'lobby.join': {
        const off = needServer(); if (off) return off;
        const o = a || { sessionId: args[0], code: args[1], password: args[2] };
        if (!o.sessionId && !o.code) return bad('bad-request', 'a session id or a code is required');
        const m = { kind: 'session.join', clientId: this.clientId, name: st.name, color: st.color, eemVersion: '0.2.0', armaVersion: '2.22', caps: [], since: 0 };
        if (o.sessionId) m.sessionId = o.sessionId;
        if (o.code) m.code = o.code;
        if (o.password) m.password = o.password;
        m.reqId = rq;
        this.sendServer(m);
        return good({ requested: true });
      }
      case 'leave': case 'lobby.leave': {
        const off = needServer(); if (off) return off;
        this.sendServer({ kind: 'session.leave', sessionId: sid, clientId: this.clientId });
        st.sessionId = ''; st.peers = [];
        this.dirty();
        return good({ left: sid });
      }
      case 'branchCreate': case 'branch.create': {
        const err = needSession(); if (err) return err;
        const n = a ? a.name : args[0];
        if (!n) return bad('bad-name', 'a branch name is required');
        // fn_actBranchCreate: a revision number in `from` is forwarded, a branch name is refused.
        const ex = {};
        if (a && typeof a.from === 'number' && a.from >= 0) ex.from = Math.floor(a.from);
        else if (a && typeof a.from === 'string' && a.from !== '' && a.from !== 'main') return bad('unsupported-from', 'the server forks from main only');
        this.sendServer(Object.assign({ kind: 'branch.create', reqId: rq, sessionId: sid, name: n }, ex));
        this.dirty();
        return good({ name: n, requested: true });
      }
      case 'branchSwitch': case 'branch.switch': {
        const err = needSession(); if (err) return err;
        const n = a ? a.name : args[0];
        if (!n) return bad('bad-name');
        if (n === st.branch) return good({ name: n, unchanged: true });
        this.sendServer({ kind: 'branch.switch', reqId: rq, sessionId: sid, name: n });
        this.dirty();
        return good({ name: n, requested: true });
      }
      case 'branchMerge': case 'branch.merge': {
        const err = needSession(); if (err) return err;
        const from = a ? a.from : args[0];
        const strategy = a ? a.strategy : args[1];
        if (!from) return bad('bad-name');
        const into = (a && a.into) || 'main';
        const strat = ['fail', 'ours', 'theirs'].includes(strategy) ? strategy : 'fail';
        this.sendServer({ kind: 'branch.merge', reqId: rq, sessionId: sid, from, into, name: from, strategy: strat });
        this.dirty();
        // The real act answers at once; the outcome is branch.merged / branch.mergeFailed.
        return good({ from, into, strategy: strat, requested: true });
      }
      case 'branch.delete': {
        const err = needSession(); if (err) return err;
        if (!(a && a.name)) return bad('bad-name');
        this.sendServer({ kind: 'branch.delete', reqId: rq, sessionId: sid, name: a.name });
        this.dirty();
        return good({ name: a.name, requested: true });
      }
      // save.* : local copies. The shim keeps its own backups list (SQF keeps them in profileNamespace).
      case 'save.sqm': return good({ name: 'EEM_' + (sid || 'local') + '_main', folder: 'missions' });
      case 'save.backup': {
        this.backups = this.backups || [];
        this.backups.push({ id: 'b' + (this.backups.length + 1), session: sid || '', branch: 'main', revision: st.revision, at: '2026-10-06 21:40', world: 'Altis', count: 3, total: 3 });
        while (this.backups.length > 5) this.backups.shift();
        return good({ count: this.backups.length });
      }
      case 'save.list': return good({ backups: (this.backups || []).slice().reverse(), name: 'EEM_' + (sid || 'local') + '_main', folder: 'missions' });
      case 'save.restore': {
        if (sid) return bad('in-session');
        const hit = (this.backups || []).find((b) => b.id === (a && a.id));
        if (!hit) return bad('no-backup');
        return good({ created: hit.count, skipped: 0, host: true });
      }
      case 'snapshotSave': case 'snapshot.save': {
        const err = needSession(); if (err) return err;
        const label = String((a && a.label) || 'E2E Player ' + Math.round(Date.now() / 1000)).slice(0, 80);
        this.sendServer({ kind: 'snapshot.create', reqId: rq, sessionId: sid, label });
        this.dirty();
        return good({ label, requested: true });
      }
      case 'snapshot.list': {
        const err = needSession(); if (err) return err;
        this.sendServer({ kind: 'snapshot.list', reqId: rq, sessionId: sid });
        return good({ snapshots: [], requested: true });
      }
      case 'snapshot.diff': {
        const err = needSession(); if (err) return err;
        // fn_actSnapshotDiff: asks the server with diff.get {from}; answers PENDING,
        // the summary arrives later as diff.state (pushed on the diff.state channel).
        const drev = Math.floor(Number(a && a.rev));
        if (!(drev >= 0)) return bad('bad-revision');
        this.sendServer({ kind: 'diff.get', reqId: rq, sessionId: sid, from: drev });
        return good({ rev: drev, pending: true });
      }
      case 'snapshotRestore': case 'snapshot.restore': {
        const err = needSession(); if (err) return err;
        const rev = a ? a.rev : args[0];
        if (!Number.isInteger(rev)) return bad('bad-revision');
        this.sendServer({ kind: 'snapshot.restore', reqId: rq, sessionId: sid, revision: rev });
        this.dirty();
        return good({ rev, requested: true });
      }
      case 'verify': {
        const err = needSession(); if (err) return err;
        this.sendServer({ kind: 'sync.verify', sessionId: sid, revision: st.revision, digest: 'e2e' });
        return good();
      }
      // fn_panelCall "undo" / "redo": the Eden menu entries (EEM_fnc_menuUndo/Redo), which
      // report their own outcome, so the answer is a plain ok. The shim has no Eden history to
      // walk: it records the order, as it does for entity.focus and camera.goto.
      case 'undo': case 'redo': this.opened.push(name); return good();
      case 'setColor': case 'setName': case 'identity.set': {
        let nm = st.name; let col = st.color;
        if (name === 'setColor') col = String(args[0] || '');
        else if (name === 'setName') nm = String(args[0] || '');
        else { if (a && a.name !== undefined) nm = String(a.name); if (a && a.color !== undefined) col = String(a.color); }
        if (!HEX.test(col)) return bad('bad-color', 'colour must be #rrggbb or #rrggbbaa');
        nm = nm.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 32).trim();
        st.name = nm || st.name; st.color = col;
        if (st.connected) this.sendServer({ kind: 'presence.update', sessionId: sid || undefined, clientId: this.clientId, name: st.name, color: st.color });
        return good({ name: st.name, color: st.color });
      }
      // Mirrors fn_actServerSet / fn_actPrefsSet: validation and refusals, no persistence.
      case 'server.set': {
        const u = String((a && a.url) || '').trim();
        if (u !== '' && !/^wss?:\/\/[A-Za-z0-9.-]+(:[0-9]{1,5})?(\/\S*)?$/.test(u)) return bad('bad-url', 'ws:// or wss:// address expected');
        if (st.sessionId) return bad('in-session', 'leave the session first');
        return good({ url: u || 'ws://127.0.0.1:8090', custom: u !== '' });
      }
      case 'prefs.set': {
        const hasP = !!a && 'showPeers' in a; const hasT = !!a && 'toasts' in a;
        if (!hasP && !hasT) return bad('bad-request', 'nothing to set');
        if ((hasP && typeof a.showPeers !== 'boolean') || (hasT && typeof a.toasts !== 'boolean')) return bad('bad-value', 'booleans only');
        if (hasP) st.showPeers = a.showPeers;
        if (hasT) st.toasts = a.toasts;
        return good({ showPeers: st.showPeers !== false, toasts: st.toasts !== false });
      }
      case 'entity.focus': this.opened.push('focus:' + JSON.stringify(a || args[0] || {})); return good();
      case 'camera.goto': this.opened.push('camera:' + JSON.stringify(a || args[0] || {})); return good();
      case 'content.missing': return good({ missing: [], summary: '' });
      case 'openLauncher': case 'console.open': {
        const v = (a && a.view) || args[0] || 'git';
        this.opened.push(v);
        if (st.connected) this.sendServer({ kind: 'ui.open', view: v, sessionId: sid || undefined, clientId: this.clientId });
        return good();
      }
      case 'copyInfo': this.clipboard.push('info'); return good();
      case 'copy': {
        if (args[1] !== true) return bad('no-gesture');
        this.clipboard.push(String(args[0] || '').slice(0, 300));
        return good();
      }
      default: return { ok: false, error: 'unknown-method' };
    }
  }

  // ---- probe hooks --------------------------------------------------------------
  mark() { return this.log.length; }
  since(n) { return this.log.slice(n).map((c) => 'call ' + c.name + '(' + JSON.stringify(c.args).slice(0, 60) + ') -> ' + (c.answer && c.answer.ok === false ? c.answer.error : 'ok')); }
  problems(n) {
    return this.log.slice(n).filter((c) => c.answer && c.answer.ok === false && ['unknown-method', 'shim-exception'].includes(c.answer.error))
      .map((c) => 'SQF answered "' + c.answer.error + '" to ' + c.name);
  }
}
