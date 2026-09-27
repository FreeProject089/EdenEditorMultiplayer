'use strict';
const { createServer } = require('../server/src/server');
const { SimEden, WsClient, makeOp, newEntId } = require('./helpers');
const t0 = Date.now();
const ts = () => Date.now() - t0;
(async () => {
  const { httpServer } = createServer({ dataDir: './tests/.tmp-data-debug60' });
  await new Promise((r) => httpServer.listen(0, r));
  const port = httpServer.address().port;
  const A = new SimEden('cli_A', 'sess_echo');
  const B = new SimEden('cli_B', 'sess_echo');
  await A.connect(port);
  await B.connect(port);
  const ent = newEntId();
  const op = makeOp({ sessionId: 'sess_echo', entityId: ent, type: 'entity.create', payload: {} });
  A.local(op);
  await A.waitForRevision(1); await B.waitForRevision(1);
  const raw = new WsClient();
  await raw.connect(port);
  raw.send({ v: 1, kind: 'session.join', sessionId: 'sess_echo', clientId: 'cli_A', name: 'x', since: 0 });
  await raw.nextKind('session.state', 8000);
  raw.socket.on('data', (c) => console.log('C-RX@' + ts() + ' ' + c.length + 'B'));
  console.log('C-SEND@' + ts());
  raw.send({ v: 1, kind: 'op.submit', op });
  try { await raw.nextKind('op.ack', 8000); console.log('C-ACK@' + ts()); }
  catch (e) { console.log('C-TIMEOUT@' + ts()); }
  await new Promise((r) => setTimeout(r, 500));
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
