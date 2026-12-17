'use strict';
// The pair script (tests/eden_pair.ts) run for real, against a stand-in for the engine side of AT17:
// a second client that watches EEM_pair_cmd / EEM_pair_pos, creates the object and writes its verdict
// to EEM_pair_result. Proves the script, the channel and the verdict parsing; the engine half needs Arma.
const assert = require('assert');
const path = require('path');
const { spawn } = require('child_process');
import type { SimEdenLike } from './lib/types.ts';
const { SimEden, makeOp, until }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: { sessionId?: string; entityId: string; type: string; payload?: unknown }): import('./lib/types.ts').Op;
  until(what: string, fn: () => boolean, ms?: number): Promise<void>;
} = require('./helpers.ts');

/** The engine side of AT17: answer once the command and position are published. */
async function standIn(port: number, sid: string, verdict: (applied: boolean, posOk: boolean) => string): Promise<SimEdenLike> {
  const engine = new SimEden('cli_engine_sim', sid);
  await engine.connect(port);
  void (async () => {
    const m = () => engine.state.mission || {};
    await until('the script publishes EEM_pair_cmd and EEM_pair_pos', () => !!m()['Scenario.EEM_pair_cmd'] && !!m()['Scenario.EEM_pair_pos'], 20000);
    const uuid = String(m()['Scenario.EEM_pair_cmd']);
    const pos = String(m()['Scenario.EEM_pair_pos']).split(',').map(Number);
    await until('the script\'s create reaches the engine', () => !!(engine.state.entities || {})[uuid], 20000);
    const ent = (engine.state.entities || {})[uuid];
    const posOk = Array.isArray(ent.position) && Math.abs(Number(ent.position[0]) - pos[0]) < 1;
    engine.local(makeOp({ sessionId: sid, entityId: 'mission', type: 'mission.attribute',
      payload: { section: 'Scenario', key: 'EEM_pair_result', value: verdict(!ent.deleted, posOk) + '|rev=' + engine.lastApplied } }));
  })().catch(() => { /* the script then times out and the test reports it */ });
  return engine;
}

function runScript(port: number, sid: string): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(__dirname, 'eden_pair.ts'), '--port', String(port), '--session', sid, '--wait', '20'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d: Buffer) => { out += d.toString('utf8'); });
    c.stderr.on('data', (d: Buffer) => { out += d.toString('utf8'); });
    c.on('close', (code: number) => resolve({ code, out }));
  });
}

async function test(port: number): Promise<string> {
  const good = await standIn(port, 'sess_pair_ok', (a, p) => `apply=${a},pos=${p},noEcho=true`);
  const ok = await runScript(port, 'sess_pair_ok');
  good.close();
  assert.strictEqual(ok.code, 0, 'eden_pair.ts passes when the engine reports apply, pos and noEcho; output:\n' + ok.out);
  assert.ok(/PASS/.test(ok.out), 'the script prints PASS:\n' + ok.out);

  const bad = await standIn(port, 'sess_pair_bad', (a) => `apply=${a},pos=false,noEcho=true`);
  const ko = await runScript(port, 'sess_pair_bad');
  bad.close();
  assert.strictEqual(ko.code, 1, 'eden_pair.ts fails when the engine reports pos=false; output:\n' + ko.out);
  assert.ok(/AT17\.pairPos/.test(ko.out), 'the failure names the AT17 check that failed:\n' + ko.out);
  return 'pair script: passes on a good engine verdict, fails naming AT17.pairPos on a bad one';
}

module.exports = { test };
