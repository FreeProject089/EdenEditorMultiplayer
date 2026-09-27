'use strict';
Object.defineProperty(exports, "__esModule", { value: true });
// Test helpers: minimal WS client (real sockets), op factories, SimEden client
// that implements the exact fn_applyRemote.sqf rules (ordered apply, self-ack
// skip, gap buffer, duplicate suppression).
const net = require('net');
const crypto = require('crypto');
const { applyOpToState, emptyMissionState } = require('../server/src/snapshots.ts');
let opCounter = 0;
let entCounter = 0;
function newOpId() { opCounter += 1; return `op_test_${Date.now()}_${opCounter}`; }
function newEntId() { entCounter += 1; return `ent_test_${entCounter}`; }
function makeOp({ clientId, sessionId, entityId, type, payload, baseRevision }) {
    const op = {
        operationId: newOpId(), clientId, sessionId,
        revision: 0, entityId, baseRevision: baseRevision || 0,
        type, payload: payload || {}, timestamp: Date.now()
    };
    // clientId may be filled in by the caller (or defaulted server-side).
    return op;
}
// ---- Raw WebSocket client ----
class WsClient {
    socket;
    buf;
    inbox;
    waiters;
    connected;
    _seq;
    constructor() {
        this.socket = null;
        this.buf = Buffer.alloc(0);
        this.inbox = [];
        this.waiters = [];
        this.connected = false;
        this._seq = 0;
    }
    connect(port, path) {
        path = path || '/';
        return new Promise((resolve, reject) => {
            const key = crypto.randomBytes(16).toString('base64');
            this.socket = net.createConnection({ port, host: '127.0.0.1' }, () => {
                this.socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n` +
                    'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
                    `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
            });
            let header = '';
            const onData = (chunk) => {
                if (!this.connected) {
                    header += chunk.toString('utf8');
                    if (header.includes('\r\n\r\n')) {
                        if (!header.startsWith('HTTP/1.1 101')) {
                            reject(new Error('WS upgrade failed: ' + header.slice(0, 80)));
                            return;
                        }
                        this.connected = true;
                        const idx = header.indexOf('\r\n\r\n');
                        const rest = Buffer.from(header.slice(idx + 4), 'utf8');
                        header = '';
                        this.socket.on('data', (c) => this._onData(c));
                        if (rest.length)
                            this._onData(rest);
                        resolve();
                    }
                    return;
                }
            };
            this.socket.on('data', onData);
            this.socket.on('error', reject);
        });
    }
    _onData(chunk) {
        this.buf = Buffer.concat([this.buf, chunk]);
        for (;;) {
            if (this.buf.length < 2)
                return;
            const b0 = this.buf[0], b1 = this.buf[1];
            const opcode = b0 & 0x0f;
            let len = b1 & 0x7f, off = 2;
            if (len === 126) {
                if (this.buf.length < 4)
                    return;
                len = this.buf.readUInt16BE(2);
                off = 4;
            }
            else if (len === 127) {
                if (this.buf.length < 10)
                    return;
                len = Number(this.buf.readBigUInt64BE(2));
                off = 10;
            }
            if (this.buf.length < off + len)
                return;
            const data = this.buf.slice(off, off + len);
            this.buf = this.buf.slice(off + len);
            if (opcode === 0x8) {
                this.close();
                return;
            }
            if (opcode === 0x1) {
                let msg = null;
                try {
                    msg = JSON.parse(data.toString('utf8'));
                }
                catch (_) { }
                if (msg)
                    this._push(msg);
            }
        }
    }
    _push(msg) {
        this._seq += 1;
        if (this.waiters.length) {
            const w = this.waiters.shift();
            clearTimeout(w.timer);
            w.resolve(msg);
        }
        else
            this.inbox.push(msg);
    }
    send(obj) {
        const data = Buffer.from(JSON.stringify(obj), 'utf8');
        const mask = crypto.randomBytes(4);
        const masked = Buffer.alloc(data.length);
        for (let i = 0; i < data.length; i++)
            masked[i] = data[i] ^ mask[i % 4];
        let header;
        if (data.length < 126) {
            header = Buffer.alloc(2);
            header[0] = 0x81;
            header[1] = 0x80 | data.length;
        }
        else {
            header = Buffer.alloc(4);
            header[0] = 0x81;
            header[1] = 0x80 | 126;
            header.writeUInt16BE(data.length, 2);
        }
        this.socket.write(Buffer.concat([header, mask, masked]));
    }
    next(timeoutMs) {
        timeoutMs = timeoutMs || 3000;
        if (this.inbox.length)
            return Promise.resolve(this.inbox.shift());
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('timeout waiting for frame')), timeoutMs);
            this.waiters.push({ resolve, reject, timer });
        });
    }
    // Next frame of a given kind (skips others into inbox handling via predicate loop)
    async nextKind(kind, timeoutMs) {
        const deadline = Date.now() + (timeoutMs || 5000);
        for (;;) {
            for (let i = 0; i < this.inbox.length; i++) {
                if (this.inbox[i].kind === kind)
                    return this.inbox.splice(i, 1)[0];
            }
            if (Date.now() >= deadline)
                throw new Error('timeout waiting for kind=' + kind);
            const seq = this._seq || 0;
            const msg = await this.next(Math.max(1, deadline - Date.now()));
            if (msg.kind === kind)
                return msg;
            this.inbox.push(msg);
            if ((this._seq || 0) === seq) {
                // next() recycled parked mail without any new arrival: yield to the
                // event loop so socket I/O keeps flowing (else microtask livelock
                // starves the in-process server).
                await new Promise((r) => setTimeout(r, 5));
            }
        }
    }
    close() {
        // Graceful FIN (not destroy): lets the server observe the departure
        // via 'end' and free capacity/presence deterministically.
        try {
            this.socket.end();
        }
        catch (_) { }
    }
}
// ---- Simulated Eden endpoint (mirrors fn_applyRemote.sqf) ----
class SimEden {
    clientId;
    sessionId;
    ws;
    state;
    lastApplied;
    pending;
    seen;
    appliedRemote;
    appliedOwn; // ordered (idempotent) applications of own broadcasts
    allOps; // every op.broadcast received, in arrival order
    emitted; // ops submitted via local() — loop-freedom means no growth from inbound
    broadcasts;
    _pump;
    constructor(clientId, sessionId) {
        this.clientId = clientId;
        this.sessionId = sessionId;
        this.ws = new WsClient();
        this.state = emptyMissionState();
        this.lastApplied = 0;
        this.pending = new Map();
        this.seen = new Set();
        this.appliedRemote = 0;
        this.appliedOwn = 0;
        this.allOps = [];
        this.emitted = 0;
        this.broadcasts = [];
        this._pump = true;
    }
    async connect(port, since) {
        await this.ws.connect(port);
        this.ws.send({ v: 1, kind: 'session.join', sessionId: this.sessionId, clientId: this.clientId, name: this.clientId, since: since === undefined ? this.lastApplied : since });
        // wait for session.state FIRST (single consumer — pump starts after handshake)
        const st = await this.ws.nextKind('session.state', 8000);
        // pump inbound from here on
        const loop = async () => {
            while (this._pump) {
                let msg;
                try {
                    msg = await this.ws.next(8000);
                }
                catch (_) {
                    return;
                }
                this._onFrame(msg);
            }
        };
        loop();
        if (st) {
            const snap = st.snapshot;
            if (snap && snap.state) {
                // adopt snapshot as base
                this.state = JSON.parse(JSON.stringify(snap.state));
                this.lastApplied = snap.revision || 0;
            }
            for (const op of (st.ops || []))
                this._onOp(op);
        }
        return st;
    }
    async _findInInbox(kind) {
        for (let i = 0; i < this.ws.inbox.length; i++) {
            if (this.ws.inbox[i].kind === kind)
                return this.ws.inbox.splice(i, 1)[0];
        }
        return null;
    }
    _onFrame(msg) {
        if (msg.kind === 'op.broadcast')
            this._onOp(msg.op);
        else
            this.broadcasts.push(msg);
    }
    _onOp(op) {
        if (!op)
            return;
        const own = op.clientId === this.clientId;
        if (!own && this.seen.has(op.operationId))
            return; // duplicate suppression
        this.seen.add(op.operationId);
        this.allOps.push(op);
        if (op.revision <= this.lastApplied)
            return; // stale replay
        if (op.revision > this.lastApplied + 1) {
            this.pending.set(op.revision, op);
            return;
        } // gap buffer
        this._apply(op);
        let nxt = this.lastApplied + 1;
        while (this.pending.has(nxt)) {
            const o = this.pending.get(nxt);
            this.pending.delete(nxt);
            this._apply(o);
            nxt = this.lastApplied + 1;
        }
    }
    _apply(op) {
        applyOpToState(this.state, op);
        this.lastApplied = op.revision;
        if (op.clientId === this.clientId)
            this.appliedOwn += 1;
        else
            this.appliedRemote += 1;
    }
    // Presence beacon (camera + selection), like EEM_fnc_presenceTick.
    presence(selection, camera) {
        this.ws.send({
            v: 1, kind: 'presence.update', clientId: this.clientId,
            selection: selection || [], camera: camera || null, editing: (selection && selection[0]) || null
        });
    }
    // Local user action: pre-apply locally, then submit (revision 0)
    local(op) {
        op.clientId = this.clientId;
        op.sessionId = this.sessionId;
        op.baseRevision = this.lastApplied;
        op.revision = 0;
        // optimistic local apply with temp revision marker (not counted as remote)
        // apply effect immediately for create/transform/delete (mirror Eden behavior)
        const eff = Object.assign({}, op, { revision: this.lastApplied });
        applyOpToState(this.state, eff);
        this.seen.add(op.operationId);
        this.emitted += 1;
        this.ws.send({ v: 1, kind: 'op.submit', op });
        return op;
    }
    async waitForRevision(rev, timeoutMs) {
        const deadline = Date.now() + (timeoutMs || 5000);
        while (Date.now() < deadline) {
            if (this.lastApplied >= rev)
                return true;
            await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error(`${this.clientId}: timeout waiting for revision ${rev} (at ${this.lastApplied})`);
    }
    stateKey() {
        // deterministic convergence digest: sorted live entities
        const ents = Object.values(this.state.entities || {}).filter((e) => !e.deleted)
            .map((e) => [e.entityId, e.class, (e.position || []).join(','), (e.rotation || []).join(','), JSON.stringify(e.attrs || {})].join('|'))
            .sort().join(';');
        return ents;
    }
    close() { this._pump = false; this.ws.close(); }
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
module.exports = { WsClient, SimEden, makeOp, newOpId, newEntId, sleep };
