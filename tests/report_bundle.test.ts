'use strict';
// The maintainer's report reader (tools/report_read.cjs): triage of a v2 bundle and of an older
// one, the log line grammar, and the privacy check that runs independently of the builders.
// The zips are written with tools/zip.cjs (deflate, like the app's own report writer, which
// app-native core::report::tests::crc_and_zip covers) and read back by the reader.
import type { Stats } from 'fs';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rr = require('../tools/report_read.cjs');
const { writeZip } = require('../tools/zip.cjs') as { writeZip(e: { name: string; data: Buffer }[], when?: Date): Buffer };

function zipOf(dir: string, name: string, entries: Record<string, string>): string {
  const f = path.join(dir, name);
  fs.writeFileSync(f, writeZip(Object.entries(entries).map(([k, v]) => ({ name: k, data: Buffer.from(v, 'utf8') })), new Date(2026, 11, 8, 15, 0, 0)));
  const st: Stats = fs.statSync(f);
  assert.ok(st.size > 22);
  return f;
}

function capture(fn: () => number): { code: number; out: string } {
  const lines: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => { lines.push(a.join(' ')); };
  try { return { code: fn(), out: lines.join('\n') }; } finally { console.log = orig; }
}

async function test(): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-report-read-'));

  // ---- the line grammar: level, component, message words, then key=value (quoted with spaces)
  const p = rr.parseLine(' 14:50:02 [EEM] error apply create failed kind=Object reason="no entity" n=3');
  assert.deepStrictEqual([p.level, p.comp, p.msg, p.kv.kind, p.kv.reason, p.kv.n], ['error', 'apply', 'create failed', 'Object', 'no entity', '3']);
  assert.strictEqual(rr.parseLine('14:00:00 [EEM] launch: eden-open'), null, 'the pinned launch lines are not logger lines');
  assert.strictEqual(rr.parseLine('[EEM-AT] PASS AT1.create'), null);

  // ---- a v2 bundle: the triage reads the game's ring, counters and perf, and the RPT
  const man = { schema: 'eem-report/2', createdUtc: '2026-12-08T14:00:00Z', tz: '+01:00', builtBy: 'eden', eden: true, eem: { addon: '0.7.0', extension: '1.6.0' }, game: { version: '2.18', build: '152405', branch: 'stable' }, os: { name: 'Windows', build: '26200' }, language: 'English', options: { dumps: false, mission: false, perfCapture: true }, skipped: [{ path: 'logs/rpt/old.rpt', note: 'left out: over the 48 MB text cap' }] };
  const errors = [
    { level: 'error', comp: 'apply', msg: 'create failed', count: 7 },
    { level: 'warn', comp: 'transport', msg: 'down', count: 2 }
  ];
  const counters = { 'refuse.op-denied': 4, 'refuse.world-mismatch': 1, 'transport.down': 2, 'transport.up': 3, 'queue.overflow.inbox': 5, 'ext.fail.poll': 1, 'op.in': 900 };
  const perf = {
    windows: [
      { at: '14:01', avgMs: 0.3, maxMs: 6.2, worst: 'capture', over8: 0, over16: 0, fps: 60, fpsMin: 50, qApply: 2, qIn: 1, qOut: 0 },
      { at: '14:02', avgMs: 1.1, maxMs: 41.5, worst: 'drain', over8: 3, over16: 2, fps: 45, fpsMin: 18, qApply: 120, qIn: 40, qOut: 3 }
    ],
    steps: { capture: { avgMs: 0.1, maxMs: 6.2 }, drain: { avgMs: 0.6, maxMs: 41.5 } },
    capture: { secs: 3, rows: [{ t: 1, maxMs: 2, avgMs: 0.2, worst: 'live', fps: 60, fpsMin: 55, qApply: 0, qIn: 0, qOut: 0 }, { t: 2, maxMs: 55, avgMs: 3, worst: 'drain', over16: 1, fps: 30, fpsMin: 12, qApply: 300, qIn: 2, qOut: 1 }] }
  };
  const rpt = ['Version: 2.18.152405',
    ' 14:02:00 [EEM] perf pump window dur=60 maxMs=99 worst=ignored',
    ' 14:02:01 Error in expression <omitted: not EEM code>',
    ' 14:02:01   Error Generic error in expression',
    ' 14:02:01 File mpmissions\\__cur_mp.Altis\\init.sqf..., line 3',
    ' 14:02:02 Error in expression <_q = _x select 9;>',
    ' 14:02:02   Error Zero divisor',
    ' 14:02:02 File \\eem\\functions\\fn_pump.sqf [EEM_fnc_pump]..., line 12',
    ' 14:02:03 [EEM] info log repeated key=groupAdopt.adopted n=581'].join('\n');
  const v2 = zipOf(dir, 'v2.zip', {
    'manifest.json': JSON.stringify(man), 'eem/errors.json': JSON.stringify(errors), 'eem/counters.json': JSON.stringify(counters), 'eem/perf.json': JSON.stringify(perf),
    'eem/state.json': JSON.stringify({ role: 'member', connected: true, joined: true, branch: 'main', revision: 412, entities: 812, missingMods: ['@RHSUSAF'] }),
    'eem/unsynced.json': JSON.stringify({ byReason: { 'code-off': 3, denied: 1 } }),
    'eem/mods.json': JSON.stringify([{ name: 'CBA_A3', eemAddon: true }, { name: 'ACE', eemAddon: false }]),
    'logs/rpt/Arma3_x64_a.rpt': rpt,
    'logs/extension.log': '14:00:00.000 INFO disconnected, retry\n14:00:01.000 DROP outbox full (1000), frame kind=op bytes=200 dropped\n'
  });
  const t = rr.triage(rr.readZip(fs.readFileSync(v2)));
  assert.strictEqual(t.layout, 'eem-report/2');
  assert.ok(t.errors.some((e: { what: string; count: number }) => e.what === 'error apply create failed' && e.count === 7), 'ring entries keep their count');
  assert.ok(!t.errors.some((e: { what: string }) => e.what.startsWith('perf')), 'perf lines are not errors');
  assert.ok(t.errors.some((e: { what: string; count: number }) => e.what === '(repeated) groupAdopt.adopted' && e.count === 581), 'rate-limited spam is counted');
  assert.deepStrictEqual(t.engine.map((e: { file: string }) => e.file).sort(), ['\\eem\\functions\\fn_pump.sqf:12', 'mpmissions\\__cur_mp.Altis\\init.sqf:3']);
  assert.strictEqual(t.frames[0].maxMs, 55, 'the worst frame is the capture second');
  assert.strictEqual(t.frames[0].worst, 'drain');
  assert.ok(!t.frames.some((f: { maxMs: number }) => f.maxMs === 99), 'perf.json windows win over RPT window lines');
  assert.strictEqual(t.steps[0].step, 'drain');
  assert.deepStrictEqual(t.queues, { qApply: 300, qIn: 40, qOut: 3 });
  assert.deepStrictEqual(t.refusals[0], { code: 'op-denied', count: 4 });
  assert.ok(t.transport.some((x: { event: string; count: number }) => x.event === 'up' && x.count === 3) && t.transport.some((x: { event: string }) => x.event === 'extension: disconnected, retry'));
  assert.ok(t.drops.some((x: { what: string; count: number }) => x.what === 'queue.overflow.inbox' && x.count === 5) && t.drops.some((x: { what: string }) => /^extension: outbox full/.test(x.what)));
  assert.deepStrictEqual(t.missingMods, ['@RHSUSAF']);
  assert.deepStrictEqual(t.unsynced, ['code-off: 3', 'denied: 1']);
  assert.strictEqual(t.env.mods, '2 loaded, 1 with an EEM addon');
  assert.ok(t.notes.some((n: string) => /over 16 ms caused by EEM work: 2 in 2 minute/.test(n)));
  const text = rr.print(t);
  assert.ok(/max 55 ms \(step drain\)/.test(text) && /Queue peaks: apply 300, inbox 40, outbox 3/.test(text), text);

  // ---- a 0.6 bundle: legacy lines still give errors, refusals, transport and the EEM-PERF batches
  const v1 = zipOf(dir, 'v1.zip', {
    'summary.txt': 'EEM problem report\ncreated: 20261203-151021 (local time)\nbuilt by: eden\n',
    'settings.json': JSON.stringify({ unsynced: 'code-off=2' }),
    'logs/arma/a.rpt': ['[EEM] server error: op-denied role', '[EEM] socket down (timeout)', '[EEM] socket up ()',
      '[EEM-PERF] capture n=20 avgMs=40 maxMs=87 items=1012 backlog=0 debounce=0.25', '[EEM-PERF] capture n=20 avgMs=20 maxMs=50 items=1012 backlog=0 debounce=0.25',
      '[EEM] dockReach: probe failed on ws://x'].join('\n')
  });
  const t1 = rr.triage(rr.readZip(fs.readFileSync(v1)));
  assert.strictEqual(t1.layout, 'eem-report/1');
  assert.deepStrictEqual(t1.refusals, [{ code: 'op-denied', count: 1 }]);
  assert.deepStrictEqual(t1.steps[0], { step: 'capture (EEM-PERF, 40 calls)', avgMs: 30, maxMs: 87 }, 'batches are merged with a weighted average');
  assert.ok(t1.errors.some((e: { what: string }) => e.what === 'legacy dockReach: failed'));
  assert.deepStrictEqual(t1.unsynced, ['settings.json unsynced=code-off=2']);

  // ---- privacy check: every leak shape is found in a raw tree, nothing in its masked form
  const leaky = zipOf(dir, 'leaky.zip', {
    'logs/a.log': ['C:\\Users\\Zorglub\\AppData', 'peer 203.0.113.77:2302', 'steam 76561198012345678', 'password=hunter2', 'tok 0123456789abcdef0123456789abcdef',
      'wss://brave-otter-lamp-sky.trycloudflare.com', 'join code K7QX2P', 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9abc'].join('\n'),
    'dumps/x.mdmp': 'raw 203.0.113.77 not scanned'
  });
  const r1 = capture(() => rr.main(['--redact', leaky]));
  assert.strictEqual(r1.code, 1, r1.out);
  for (const rule of ['user-folder', 'ipv4', 'steam-id', 'secret-value', 'long-hex', 'tunnel-name', 'join-code', 'bearer']) assert.ok(r1.out.includes('LEAK ' + rule + ' '), rule + ' not found:\n' + r1.out);
  assert.ok(!/dumps\/x\.mdmp/.test(r1.out.split('\n').filter((l: string) => l.startsWith('LEAK')).join('\n')), 'raw dumps are not scanned');
  const clean = zipOf(dir, 'clean.zip', {
    'logs/a.log': ['C:\\Users\\%USER%\\AppData', 'peer <public-ip>:2302 local 127.0.0.1:8090 mask 255.255.255.0', 'steam steam:17e6c523', 'password=***', 'tok <hex-masked>',
      'wss://<tunnel>.trycloudflare.com', 'join code ***', 'Authorization: Bearer ***', 'server error: op-denied code world-mismatch', 'zen_ai.pbo - 1.15.1.36', 'VERSIONING:ace=3.21.3.115',
      ' 14:50:08 [EEM] info apply done at=14:50:08.125 n=2'].join('\n')
  });
  const r2 = capture(() => rr.main(['--redact', clean]));
  assert.strictEqual(r2.code, 0, r2.out);
  // Planted literal values are found even where no generic rule would see them.
  const tree = path.join(__dirname, 'fixtures', 'report_tree.json');
  const planted = zipOf(dir, 'planted.zip', { 'eem/state.json': '{"title":"Op Nightfall"}' });
  const r3 = capture(() => rr.main(['--redact', planted, '--planted', tree]));
  assert.strictEqual(r3.code, 1);
  assert.ok(r3.out.includes('LEAK planted  eem/state.json  "Op Nightfall"'), r3.out);

  fs.rmSync(dir, { recursive: true, force: true });
  return 'report_bundle: log grammar, v2 triage (ring, counters, perf windows and capture, engine errors by file:line, refusals, queues, drops, missing mods, unsynced), 0.6 triage, privacy check (8 leak shapes found, masked forms clean, planted values found) OK';
}

module.exports = { test };
