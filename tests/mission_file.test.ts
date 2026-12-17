'use strict';
// Mission file name (docs/dev/protocol.md "Mission file name", docs/dev/sync.md "Copy on this PC"):
//  1. missionSlug: the shared vectors of tests/fixtures/mission_slug.json, and the addon's
//     fn_atLocalCopy.sqf (AT135) carries the same expected outputs;
//  2. session.state.missionFile is the slug of the title while the host has announced no mission;
//  3. once the host announces its saved mission (mfile.mission), a joiner's missionFile is that one.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
import type { WsClientLike, WsMessage } from './lib/types.ts';
const { WsClient }: { WsClient: new () => WsClientLike } = require('./helpers.ts');

type M = WsMessage & Record<string, any>;
const SID = 'sess_mfile_name';

async function open(port: number): Promise<WsClientLike> { const ws = new WsClient(); await ws.connect(port); return ws; }

async function test(port: number): Promise<string> {
  // ---- 1. slug vectors, server and addon ----
  const vectors: [string, string][] = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'mission_slug.json'), 'utf8'));
  // The slug is the Rust server's: session.state.missionFile of a session titled so, before any announcement.
  let n = 0;
  const missionSlug = async (title: unknown): Promise<string> => {
    n += 1;
    const ws = await open(port);
    ws.send({ v: 1, kind: 'session.create', sessionId: SID + '_v' + n, clientId: 'mf_v' + n, name: 'V', world: 'Altis', settings: { world: 'Altis', title } } as WsMessage);
    const st = await ws.nextKind('session.state') as M;
    ws.close();
    return st.missionFile.name;
  };
  // A session with no usable title is named after its id, so the empty and non-string inputs (fallback
  // 'eem_mission') cannot be asked this way: server-rs protocol::tests::slugs_match_fixture reads the same file.
  for (const [inp, want] of vectors) {
    if (want === 'eem_mission') continue;
    assert.strictEqual(await missionSlug(inp), want, `missionSlug(${JSON.stringify(inp)})`);
  }
  for (const [, want] of vectors) assert.strictEqual(await missionSlug(want), want, `a slug is stable: ${want}`);
  const sqf = fs.readFileSync(path.join(__dirname, '..', 'addon', 'functions', 'at', 'fn_atLocalCopy.sqf'), 'utf8');
  for (const [, want] of vectors) assert.ok(sqf.includes('"' + want + '"'), `AT135 in fn_atLocalCopy.sqf lacks the expected slug "${want}"`);

  // ---- 2. no announced mission: the slug of the title ----
  const host = await open(port);
  host.send({ v: 1, kind: 'session.create', sessionId: SID, clientId: 'mf_host', name: 'Host', world: 'Altis', caps: ['mfile'],
    settings: { world: 'Altis', title: 'Night Raid: Pyrgos!' } } as WsMessage);
  await host.nextKind('session.created');
  const hs = await host.nextKind('session.state') as M;
  assert.deepStrictEqual(hs.missionFile, { name: 'Night_Raid_Pyrgos', world: 'Altis', fromHost: false }, 'the title slug until the host announces');

  // ---- 3. the host announces its saved mission ----
  host.send({ v: 1, kind: 'mfile.mission', sessionId: SID, name: 'raid_v2', world: 'Altis' } as WsMessage);
  // The create already sent the host a manifest (no mission yet). Waiting for "a" manifest could take
  // that one, and B's join on its own socket could then beat the announcement: wait for the new one.
  let man: M;
  do { man = await host.nextKind('mfile.manifest') as M; } while (!(man.mission && man.mission.name === 'raid_v2'));
  const b = await open(port);
  b.send({ v: 1, kind: 'session.join', sessionId: SID, clientId: 'mf_b', name: 'B', world: 'Altis' } as WsMessage);
  const bs = await b.nextKind('session.state') as M;
  assert.deepStrictEqual(bs.missionFile, { name: 'raid_v2', world: 'Altis', fromHost: true }, "the host's announced mission wins");

  host.close(); b.close();
  return 'mission file name: slug vectors shared with AT135, title slug before the host announces, the host mission after';
}

module.exports = { test };
