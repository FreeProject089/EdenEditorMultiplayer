'use strict';
// Lobby: codes, passwords, capacity, roles, permissions, ready, test flow,
// version handshake, mod enforcement, kick, close. Real server, real sockets.
const assert = require('assert');
const { WsClient, makeOp, newEntId, sleep } = require('./helpers');

async function joinAs(port, opts) {
  const ws = new WsClient();
  await ws.connect(port);
  const clientId = opts.clientId || ('cli_' + Math.random().toString(36).slice(2, 8));
  const join = Object.assign(
    { v: 1, kind: 'session.join', name: clientId, since: 0 }, opts.join || {},
    { clientId }
  );
  delete join.clientIdAlias;
  ws.send(join);
  return { ws, clientId };
}

async function expectError(ws, code, timeoutMs) {
  const msg = await ws.nextKind('error', timeoutMs || 5000);
  assert.strictEqual(msg.code, code, `expected error ${code}, got ${msg.code} (${msg.detail || ''})`);
  return msg;
}

async function test(port) {
  // ---- create with settings -> code ----
  const host = await joinAs(port, { clientId: 'cli_host', join: { kind: 'session.create', sessionId: 'sess_lobby', password: 's3cret', maxPlayers: 4, name: 'Host' } });
  const created = await host.ws.nextKind('session.created', 5000);
  assert.ok(/^[A-Z2-9]{6}$/.test(created.code), 'code format, got ' + created.code);
  assert.strictEqual(created.sessionId, 'sess_lobby');
  const st0 = await host.ws.nextKind('session.state', 5000);
  assert.strictEqual(st0.you.role, 'host', 'first client is host');
  assert.strictEqual(st0.session.code, created.code, 'code echoed in state');
  assert.strictEqual(st0.session.hasPassword, true, 'hasPassword flag (no secret leaked)');
  assert.ok(!JSON.stringify(st0).includes('s3cret'), 'password never leaks');
  assert.deepStrictEqual(st0.missingMods, [], 'no mods required yet');

  // ---- join by code ----
  const ed = await joinAs(port, { clientId: 'cli_ed', join: { code: created.code, password: 's3cret', name: 'Ed' } });
  const stEd = await ed.ws.nextKind('session.state', 5000);
  assert.strictEqual(stEd.you.role, 'editor', 'default role editor');
  assert.strictEqual(stEd.sessionId, 'sess_lobby');

  // ---- bad code / wrong password ----
  const bad1 = await joinAs(port, { clientId: 'cli_bad1', join: { code: 'ZZZZZZ', name: 'X' } });
  await expectError(bad1.ws, 'bad-code'); bad1.ws.close();
  const bad2 = await joinAs(port, { clientId: 'cli_bad2', join: { code: created.code, password: 'nope', name: 'X' } });
  await expectError(bad2.ws, 'wrong-password'); bad2.ws.close();

  // ---- capacity ----
  host.ws.send({ v: 1, kind: 'lobby.settings', sessionId: 'sess_lobby', settings: { maxPlayers: 2 } });
  await host.ws.nextKind('lobby.state', 5000);
  const full = await joinAs(port, { clientId: 'cli_full', join: { code: created.code, password: 's3cret', name: 'Full' } });
  await expectError(full.ws, 'session-full'); full.ws.close();
  host.ws.send({ v: 1, kind: 'lobby.settings', sessionId: 'sess_lobby', settings: { maxPlayers: 4 } });
  await host.ws.nextKind('lobby.state', 5000);

  // ---- roles: grant admin, editor denied, transfer ----
  host.ws.send({ v: 1, kind: 'lobby.role', sessionId: 'sess_lobby', clientId: 'cli_ed', role: 'admin' });
  const ls1 = await host.ws.nextKind('lobby.state', 5000);
  assert.strictEqual(ls1.clients.find((c) => c.clientId === 'cli_ed').role, 'admin');
  ed.ws.send({ v: 1, kind: 'lobby.role', sessionId: 'sess_lobby', clientId: 'cli_ed', role: 'host' });
  await expectError(ed.ws, 'role-denied'); // admin cannot grant host... (self-promote)
  const vw = await joinAs(port, { clientId: 'cli_vw', join: { code: created.code, password: 's3cret', name: 'Vw', role: 'viewer' } });
  const stVw = await vw.ws.nextKind('session.state', 5000);
  assert.strictEqual(stVw.you.role, 'viewer', 'viewer role honored');
  vw.ws.send({ v: 1, kind: 'lobby.role', sessionId: 'sess_lobby', clientId: 'cli_vw', role: 'editor' });
  await expectError(vw.ws, 'role-denied'); // viewer cannot change roles

  // ---- permissions: viewer denied ops, editor allowed ----
  vw.ws.send({ v: 1, kind: 'op.submit', op: makeOp({ sessionId: 'sess_lobby', entityId: newEntId(), type: 'entity.create', payload: {} }) });
  const denyVw = await vw.ws.nextKind('error', 5000);
  assert.strictEqual(denyVw.code, 'op-denied');
  ed.ws.send({ v: 1, kind: 'op.submit', op: makeOp({ sessionId: 'sess_lobby', entityId: newEntId(), type: 'entity.create', payload: {} }) });
  await ed.ws.nextKind('op.ack', 5000);
  // revoke edit for editors -> denied
  host.ws.send({ v: 1, kind: 'lobby.settings', sessionId: 'sess_lobby', settings: { permissions: { edit: false } } });
  await host.ws.nextKind('lobby.state', 5000);
  ed.ws.send({ v: 1, kind: 'op.submit', op: makeOp({ sessionId: 'sess_lobby', entityId: newEntId(), type: 'entity.create', payload: {} }) });
  await expectError(ed.ws, 'op-denied');
  // host bypasses permission flags
  host.ws.send({ v: 1, kind: 'op.submit', op: makeOp({ sessionId: 'sess_lobby', entityId: newEntId(), type: 'entity.create', payload: {} }) });
  await host.ws.nextKind('op.ack', 5000);
  host.ws.send({ v: 1, kind: 'lobby.settings', sessionId: 'sess_lobby', settings: { permissions: { edit: true } } });
  await host.ws.nextKind('lobby.state', 5000);

  // ---- ready state ----
  ed.ws.send({ v: 1, kind: 'lobby.update', sessionId: 'sess_lobby', ready: true });
  const ls2 = await ed.ws.nextKind('lobby.state', 5000);
  assert.strictEqual(ls2.clients.find((c) => c.clientId === 'cli_ed').ready, true);

  // ---- versions: legacy (absent) allowed; wrong major denied ----
  const leg = await joinAs(port, { clientId: 'cli_leg', join: { code: created.code, password: 's3cret', name: 'Leg' } });
  await leg.ws.nextKind('session.state', 5000);
  leg.ws.close();
  const newMaj = await joinAs(port, { clientId: 'cli_new', join: { code: created.code, password: 's3cret', name: 'New', eemVersion: '99.0.0' } });
  const verr = await newMaj.ws.nextKind('error', 5000);
  assert.strictEqual(verr.code, 'incompatible-eem');
  newMaj.ws.close();
  const sameMaj = await joinAs(port, { clientId: 'cli_e2', join: { code: created.code, password: 's3cret', name: 'E2', eemVersion: '0.9.9', armaVersion: '9.99' } });
  const stE2 = await sameMaj.ws.nextKind('session.state', 5000);
  assert.strictEqual(stE2.armaMismatch, true, 'mixed arma versions flagged, not denied');
  sameMaj.ws.close();

  // ---- mods: warn by default, deny when enforced ----
  host.ws.send({ v: 1, kind: 'lobby.settings', sessionId: 'sess_lobby', settings: { requiredMods: [{ name: 'ace_main', workshopId: '463939057' }] } });
  await host.ws.nextKind('lobby.state', 5000);
  const modw = await joinAs(port, { clientId: 'cli_modw', join: { code: created.code, password: 's3cret', name: 'ModW', mods: [{ name: 'other' }] } });
  const stModw = await modw.ws.nextKind('session.state', 5000);
  assert.strictEqual(stModw.missingMods.length, 1, 'missing mod warned');
  assert.strictEqual(stModw.missingMods[0].workshopId, '463939057', 'workshop id passes through');
  modw.ws.close();
  host.ws.send({ v: 1, kind: 'lobby.settings', sessionId: 'sess_lobby', settings: { enforceMods: true } });
  await host.ws.nextKind('lobby.state', 5000);
  const modd = await joinAs(port, { clientId: 'cli_modd', join: { code: created.code, password: 's3cret', name: 'ModD', mods: [] } });
  const merr = await modd.ws.nextKind('error', 5000);
  assert.strictEqual(merr.code, 'missing-mods');
  assert.ok(Array.isArray(merr.missing) && merr.missing[0].name === 'ace_main');
  modd.ws.close();
  const modok = await joinAs(port, { clientId: 'cli_modok', join: { code: created.code, password: 's3cret', name: 'ModOk', mods: [{ name: 'ACE_MAIN' }] } });
  await modok.ws.nextKind('session.state', 5000);
  modok.ws.close();
  host.ws.send({ v: 1, kind: 'lobby.settings', sessionId: 'sess_lobby', settings: { enforceMods: false, requiredMods: [] } });
  await host.ws.nextKind('lobby.state', 5000);

  // ---- MP test flow: propose (auto-snapshot) -> vote -> start ----
  host.ws.send({ v: 1, kind: 'test.propose', sessionId: 'sess_lobby', mode: 'mp-preview', joinHint: '127.0.0.1:2302' });
  const prop = await host.ws.nextKind('test.proposal', 5000);
  assert.ok(prop.proposalId, 'proposal has id');
  assert.strictEqual(prop.joinHint, '127.0.0.1:2302');
  assert.ok(Number.isInteger(prop.snapshotRev), 'autosnapshot taken on propose');
  ed.ws.send({ v: 1, kind: 'test.vote', sessionId: 'sess_lobby', proposalId: prop.proposalId, accept: true });
  const tally = await ed.ws.nextKind('test.tally', 5000);
  assert.ok(tally.accept.includes('cli_ed'), 'vote tallied');
  vw.ws.send({ v: 1, kind: 'test.vote', sessionId: 'sess_lobby', proposalId: prop.proposalId, accept: false });
  await expectError(vw.ws, 'op-denied'); // viewers cannot vote
  vw.ws.send({ v: 1, kind: 'test.start', sessionId: 'sess_lobby', proposalId: prop.proposalId });
  await expectError(vw.ws, 'test-denied'); // viewers cannot start either
  host.ws.send({ v: 1, kind: 'test.start', sessionId: 'sess_lobby', proposalId: prop.proposalId });
  const started = await host.ws.nextKind('test.started', 5000);
  assert.deepStrictEqual(started.accepted.sort(), ['cli_ed', 'cli_host'].sort(), 'accepted list carried');
  assert.strictEqual(started.snapshotRev >= prop.snapshotRev, true, 'fresh snapshot on start');
  // return path behaves like catch-up
  host.ws.send({ v: 1, kind: 'test.return', sessionId: 'sess_lobby', since: 0 });
  await host.ws.nextKind('op.broadcast', 5000); // replays the create op from earlier

  // ---- kick + close ----
  host.ws.send({ v: 1, kind: 'lobby.kick', sessionId: 'sess_lobby', clientId: 'cli_vw' });
  const kicked = await vw.ws.nextKind('kicked', 5000);
  assert.strictEqual(kicked.sessionId, 'sess_lobby');
  const ls3 = await host.ws.nextKind('lobby.state', 5000);
  assert.ok(!ls3.clients.find((c) => c.clientId === 'cli_vw'), 'kicked client removed');
  vw.ws.close();
  ed.ws.send({ v: 1, kind: 'session.close', sessionId: 'sess_lobby' });
  await expectError(ed.ws, 'role-denied'); // admin cannot close
  host.ws.send({ v: 1, kind: 'session.close', sessionId: 'sess_lobby' });
  const closed = await host.ws.nextKind('session.closed', 5000);
  assert.strictEqual(closed.sessionId, 'sess_lobby');
  host.ws.close(); ed.ws.close();

  return 'lobby: codes, password, capacity, roles, permissions, ready, versions, mods, test flow, kick, close OK';
}

module.exports = { test };
