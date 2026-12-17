'use strict';
// Ask the server under test what it makes of an op, instead of asking a copy of its validator.
// A Verdicts object is the first member of a fresh session, as a plain join leaves it (code sync off,
// so a code key answers 'code-disabled'); verdict(op) submits the op and resolves to null when the
// server acks it, or to the error code it refuses it with ('op-bad-attrs', ...).
import type { Op, WsClientLike, WsMessage } from './types.ts';
const { WsClient }: { WsClient: new () => WsClientLike } = require('../helpers.ts');

class Verdicts {
  ws: WsClientLike;
  sessionId: string;
  clientId: string;
  constructor(sessionId: string, clientId?: string) {
    this.ws = new WsClient();
    this.sessionId = sessionId;
    this.clientId = clientId || 'cli_verdict';
  }
  async open(port: number): Promise<this> {
    await this.ws.connect(port);
    this.ws.send({ v: 1, kind: 'session.join', sessionId: this.sessionId, clientId: this.clientId, name: this.clientId, since: 0 });
    const st = await this.ws.nextKind('session.state', 8000);
    if (!st) throw new Error('no session.state for ' + this.sessionId);
    return this;
  }
  /** null: acked. A string: the code of the refusal. */
  async verdict(op: Op): Promise<string | null> {
    const o = Object.assign({}, op, { clientId: this.clientId, sessionId: this.sessionId, revision: 0 });
    this.ws.send({ v: 1, kind: 'op.submit', op: o });
    const deadline = Date.now() + 5000;
    for (;;) {
      const m: WsMessage = await this.ws.next(Math.max(1, deadline - Date.now()));
      const ref = (m.op as { operationId?: string } | undefined)?.operationId || m.operationId;
      if (m.kind === 'op.ack' && (!ref || ref === o.operationId)) return null;
      if ((m.kind === 'error' || m.kind === 'op.rejected') && (!ref || ref === o.operationId)) return String(m.code);
    }
  }
  close(): void { this.ws.close(); }
}

module.exports = { Verdicts };
