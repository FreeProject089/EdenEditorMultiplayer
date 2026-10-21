'use strict';
// The terminal command line (tools/eem.cjs) against a REAL EEM server and a REAL launcher.
//
// What this proves, end to end:
//   * the command line reaches the same handlers the buttons do: branch new / switch /
//     merge, save, restore, who, versions, sessions, status;
//   * `branch switch` moves only the member it is run for, and presence says so;
//   * a destructive command without --yes changes nothing;
//   * a command that only makes sense inside the game is refused with the way to do it;
//   * `host` / `join` write the launch order for the Eden that is running, and never start Arma;
//   * the --server mode (no launcher) works from the admin API, with the token from the
//     environment only;
//   * no token (admin, CSRF) ever appears in anything the program prints.
process.env.EEM_MOD_SOURCES = 'none';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
import type { SimEdenLike, WsMessage } from '../server/src/types.ts';
const { SimEden, sleep }: { SimEden: new (clientId: string, sessionId: string) => SimEdenLike; sleep(ms: number): Promise<void> } = require('./helpers.ts');
const { createServer }: { createServer(opts?: { dataDir?: string; adminToken?: string }): { httpServer: import('http').Server } } = require('../server/src/server.ts');
const { createLauncher }: {
  createLauncher(opts?: Record<string, unknown>): { httpServer: import('http').Server; csrfToken: string; config: { serverUrl: string } };
} = require('../launcher/src/index.ts');
const cli: {
  main(argv: string[], env: Record<string, string>, out: Sink, err: Sink, stdin: unknown, opts?: Record<string, unknown>): Promise<number>;
  splitArgv(argv: string[]): { opt: Record<string, unknown>; rest: string[]; error?: string };
  lineOf(words: string[]): string;
} = require('../tools/eem.cjs');

interface Sink { write(s: string): void; isTTY: boolean }
const sink = (): Sink & { text: string } => { const s = { text: '', isTTY: false, write(x: string) { s.text += x; } }; return s; };

const ADMIN = 'cli-test-admin-token-0123456789abcdef';

function listen(s: import('http').Server): Promise<number> {
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => { const a = s.address(); resolve(typeof a === 'object' && a ? a.port : 0); }));
}
const closeSrv = (s: import('http').Server): Promise<void> => new Promise<void>((r) => s.close(() => r()));

async function waitBroadcast(cli1: SimEdenLike, kind: string, pred?: (m: WsMessage) => boolean, ms?: number): Promise<WsMessage> {
  const deadline = Date.now() + (ms || 8000);
  for (;;) {
    for (const m of cli1.broadcasts) if (m.kind === kind && (!pred || pred(m))) return m;
    if (Date.now() >= deadline) throw new Error('timeout waiting for ' + kind + '; saw ' + cli1.broadcasts.map((b) => b.kind).join(','));
    await sleep(40);
  }
}

async function test(): Promise<string> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-cli-'));
  const laSaved = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = path.join(root, 'localappdata');
  const arma = path.join(root, 'Arma 3');
  fs.mkdirSync(arma, { recursive: true });
  fs.writeFileSync(path.join(arma, 'arma3_x64.exe'), 'MZ');

  const eem = createServer({ dataDir: path.join(root, 'server'), adminToken: ADMIN });
  const eemPort = await listen(eem.httpServer);
  let running = true;
  const lch = createLauncher({
    serverUrl: 'http://127.0.0.1:' + eemPort, adminToken: ADMIN, armaPath: path.join(arma, 'arma3_x64.exe'), dataDir: path.join(root, 'launcher'),
    isArmaRunning: () => running, spawn: () => { throw new Error('the command line must never start Arma'); }
  });
  const lchPort = await listen(lch.httpServer);
  const L = ['--launcher', 'http://127.0.0.1:' + lchPort];
  const all: string[] = [];   // everything the program ever printed
  const run = async (argv: string[], env?: Record<string, string>): Promise<{ code: number; out: string; err: string }> => {
    const o = sink(), e = sink();
    const t0 = Date.now();
    const code = await cli.main(argv, env || {}, o, e, null, { isTTY: false, noColor: true });
    if (process.env.EEM_CLI_TRACE) console.log(`[cli ${Date.now() - t0} ms] ${argv.slice(2).join(' ')} -> ${code} ${o.text.trim().slice(0, 120)} ${e.text.trim().slice(0, 160)}`);
    all.push(o.text, e.text);
    return { code, out: o.text, err: e.text };
  };

  const members: SimEdenLike[] = [];
  try {
    // ---- argv handling ------------------------------------------------------------------
    assert.deepStrictEqual(cli.splitArgv(['--launcher', 'x', 'branch', 'new', 'a', '--timeout=900']).rest, ['branch', 'new', 'a']);
    assert.strictEqual(cli.lineOf(['save', 'two words', 'say "hi"']), 'save "two words" "say \\"hi\\""');
    assert.ok(cli.splitArgv(['--timeout', 'soon']).error, 'a bad --timeout is refused');
    let r = await run(['--launcher', 'http://example.com:8181', 'status']);
    assert.strictEqual(r.code, 2); assert.match(r.err, /only reachable from this PC/, 'the launcher must be loopback');
    r = await run(['--launcher', 'http://user:pw@127.0.0.1:1', 'status']);
    assert.strictEqual(r.code, 2); assert.ok(!/pw/.test(r.err + r.out), 'a credential in the address is not echoed');

    // ---- a session with two members, only one of them "the game at this PC" ----------------
    const sid = 'sess_cli_a';
    const H = new SimEden('cli_cliH', sid);
    members.push(H);
    await H.connect(eemPort);
    const E = new SimEden('cli_cliE', sid);
    members.push(E);
    await E.connect(eemPort);
    H.presence([], null); E.presence([], null);

    r = await run([...L, 'status']);
    assert.strictEqual(r.code, 0, r.out + r.err);
    assert.match(r.out, /server\s+http:\/\/127\.0\.0\.1:\d+\s+up/); assert.match(r.out, /token set/);
    assert.match(r.out, /cli_cliH\s+in session sess_cli_a/);

    r = await run([...L, 'sessions']);
    assert.strictEqual(r.code, 0); assert.match(r.out, /sess_cli_a/); assert.match(r.out, /code [A-Z0-9]+/, 'the operator sees the join code');
    const code = /code ([A-Z0-9]+)/.exec(r.out)![1];
    r = await run([...L, 'invite', '--client', 'cli_cliH']);
    assert.strictEqual(r.code, 0); assert.ok(r.out.includes(code), 'invite prints the code');

    // two games connected: it must not guess
    r = await run([...L, 'who']);
    assert.strictEqual(r.code, 1); assert.match(r.err, /Several games are connected/); assert.match(r.err, /--client/);

    // ---- branches: new does not move you, switch moves only the one it is for ----------------
    r = await run([...L, 'branch', 'new', 'wip', '--client', 'cli_cliH']);
    assert.strictEqual(r.code, 0, r.out + r.err);
    await waitBroadcast(H, 'branch.state', (m) => m.branch === 'wip' && m.created === true);
    r = await run([...L, 'branch', 'switch', 'wip', '--client', 'cli_cliE']);
    assert.strictEqual(r.code, 1, 'switch without --yes does nothing'); assert.match(r.err, /--yes/);
    await sleep(200);
    assert.ok(!E.broadcasts.some((b) => b.kind === 'branch.state' && b.switched === true), 'a refused switch moved nobody');
    r = await run([...L, 'branch', 'switch', 'wip', '--yes', '--client', 'cli_cliE']);
    assert.strictEqual(r.code, 0, r.out + r.err); assert.match(r.out, /You now work on "wip"/);
    await waitBroadcast(E, 'branch.state', (m) => m.branch === 'wip' && m.switched === true);
    const pr = await waitBroadcast(H, 'presence.state', (m) => (m.clients as { clientId: string; branch?: string }[]).some((c) => c.clientId === 'cli_cliE' && c.branch === 'wip')) as WsMessage & { clients: { clientId: string; branch?: string }[] };
    assert.strictEqual(pr.clients.find((c) => c.clientId === 'cli_cliH')!.branch, 'main', 'the other member did not move');

    r = await run([...L, 'who', '--client', 'cli_cliH']);
    assert.strictEqual(r.code, 0);
    assert.match(r.out, /cli_cliE\s+editor\s+wip/); assert.match(r.out, /cli_cliH\s+host\s+main\s+<- you/);
    r = await run([...L, 'branch', 'list', '--client', 'cli_cliE']);
    assert.match(r.out, /\* wip/); assert.match(r.out, /  main/);
    r = await run([...L, 'branch', 'list', '--client', 'cli_cliE', '--json']);
    const js = JSON.parse(r.out) as { ok: boolean; data: { current: string; branches: { name: string }[] } };
    assert.strictEqual(js.ok, true); assert.strictEqual(js.data.current, 'wip'); assert.ok(js.data.branches.some((b) => b.name === 'wip'));

    // ---- versions --------------------------------------------------------------------------------------
    r = await run([...L, 'save', 'first', 'idea', '--client', 'cli_cliE']);
    assert.strictEqual(r.code, 0, r.out + r.err); assert.match(r.out, /Version saved/);
    r = await run([...L, 'versions', '--client', 'cli_cliE']);
    assert.match(r.out, /first idea/);
    r = await run([...L, 'restore', 'first idea', '--client', 'cli_cliE']);
    assert.strictEqual(r.code, 1); assert.match(r.err, /--yes/, 'restore asks first');
    r = await run([...L, 'restore', 'no such version', '--yes', '--client', 'cli_cliE']);
    assert.strictEqual(r.code, 1); assert.match(r.err, /No saved version matches/);

    // ---- merge: the target branch's members receive it ---------------------------------------------------
    const { makeOp, newEntId } = require('./helpers.ts') as { makeOp(o: unknown): unknown; newEntId(): string };
    const ent = newEntId();
    const before = E.lastApplied;
    E.local(makeOp({ sessionId: sid, entityId: ent, type: 'entity.create', payload: { kind: 'Object', class: 'C_man_1', position: [5, 5, 5] } }) as never);
    await E.waitForRevision(before + 1, 8000);
    r = await run([...L, 'branch', 'merge', 'wip', 'into', 'main', '--client', 'cli_cliH']);
    assert.strictEqual(r.code, 0, r.out + r.err); assert.match(r.out, /Brought back: wip -> main/);
    const t0 = Date.now();
    while (!H.state.entities[ent] && Date.now() - t0 < 8000) await sleep(40);
    assert.ok(H.state.entities[ent], 'the member on main received the merged object');
    r = await run([...L, 'branch', 'merge', 'wip', 'into', 'main', '--client', 'cli_cliH']);
    assert.strictEqual(r.code, 1); assert.match(r.err, /already-merged/, 'a second merge of the same branch is refused by the server');

    // ---- destructive / in-game-only commands -----------------------------------------------------------------
    r = await run([...L, 'branch', 'delete', 'wip', '--client', 'cli_cliH']);
    assert.strictEqual(r.code, 1); assert.match(r.err, /destructive/);
    for (const g of ['undo', 'redo', 'connect', 'disconnect', 'leave --yes']) {
      r = await run([...L, ...g.split(' ')]);
      assert.strictEqual(r.code, 1, g); assert.match(r.err, /acts on the running game/, g + ' says where it belongs');
    }
    r = await run([...L, 'stauts']);
    assert.strictEqual(r.code, 2); assert.match(r.err, /Did you mean "status"/);
    r = await run([...L, 'join']);
    assert.strictEqual(r.code, 2); assert.match(r.err, /Missing <code>/);
    r = await run([...L, 'help', 'branch', 'merge', '--lang', 'fr']);
    assert.strictEqual(r.code, 0); assert.match(r.out, /Reporte les changements/);

    // ---- host / join reach the running Eden through the launch order; Arma is never started ---------------------
    const intents = path.join(process.env.LOCALAPPDATA as string, 'EEM', 'intents');
    r = await run([...L, 'host', 'Night op', '--private', '--max', '6']);
    assert.strictEqual(r.code, 0, r.out + r.err); assert.match(r.out, /Order sent to the running Eden/);
    const order = JSON.parse(fs.readFileSync(path.join(intents, 'default.json'), 'utf8')) as Record<string, unknown>;
    assert.strictEqual(order.role, 'host'); assert.strictEqual(order.title, 'Night op'); assert.strictEqual(order.visibility, 'private'); assert.strictEqual(order.maxPlayers, 6);
    fs.unlinkSync(path.join(intents, 'default.json'));
    running = false;
    r = await run([...L, 'host', 'x']);
    assert.strictEqual(r.code, 1); assert.match(r.err, /not running/); assert.ok(!fs.existsSync(path.join(intents, 'default.json')), 'no order was written for a game that is not running');
    running = true;

    // ---- the launcher being down is exit 3, not a stack trace --------------------------------------------------------
    r = await run(['--launcher', 'http://127.0.0.1:1', '--timeout', '1500', 'sessions']);
    assert.strictEqual(r.code, 3); assert.match(r.err, /Cannot reach/);

    // ---- no launcher: straight to the server, token from the environment -----------------------------------------------
    const S = ['--server', 'http://127.0.0.1:' + eemPort];
    r = await run([...S, 'sessions'], { EEM_ADMIN_TOKEN: ADMIN });
    assert.strictEqual(r.code, 0, r.out + r.err); assert.match(r.out, /sess_cli_a/);
    r = await run([...S, 'branch', 'list', '--client', 'cli_cliH'], { EEM_ADMIN_TOKEN: ADMIN });
    assert.strictEqual(r.code, 0, r.out + r.err); assert.match(r.out, /wip/);
    r = await run([...S, 'branch', 'new', 'direct', '--client', 'cli_cliH'], { EEM_ADMIN_TOKEN: ADMIN });
    assert.strictEqual(r.code, 0, r.out + r.err);
    r = await run([...S, 'branch', 'switch', 'direct', '--yes', '--client', 'cli_cliE'], { EEM_ADMIN_TOKEN: ADMIN });
    assert.strictEqual(r.code, 0, r.out + r.err);
    await waitBroadcast(E, 'branch.state', (m) => m.branch === 'direct' && m.switched === true);
    r = await run([...S, 'host', 'x'], { EEM_ADMIN_TOKEN: ADMIN });
    assert.strictEqual(r.code, 1); assert.match(r.err, /needs the launcher/);
    r = await run([...S, 'who', '--client', 'cli_cliH'], { EEM_ADMIN_TOKEN: 'wrong' });
    assert.strictEqual(r.code, 1); assert.match(r.err, /admin token/);
    assert.ok(!/wrong/.test(r.err + r.out), 'a wrong token is not echoed back');
    r = await run([...S, 'status'], {});
    assert.match(r.err, /No EEM_ADMIN_TOKEN/);
    r = await run(['--server', 'http://user:secret@127.0.0.1:' + eemPort, 'status'], { EEM_ADMIN_TOKEN: ADMIN });
    assert.strictEqual(r.code, 2); assert.ok(!/secret/.test(r.err + r.out));

    // ---- history as a file: export and import, through the launcher and straight to the server ------------------
    {
      const tmp = fs.mkdtempSync(path.join(root, 'files-'));
      const f1 = path.join(tmp, 'hist.json');
      await sleep(1100);
      r = await run([...L, 'export', 'sess_cli_a', f1]);
      assert.strictEqual(r.code, 0, r.out + r.err); assert.match(r.out, /History saved/);
      const arch = JSON.parse(fs.readFileSync(f1, 'utf8'));
      assert.strictEqual(arch.kind, 'eem.history'); assert.strictEqual(arch.session.id, 'sess_cli_a');
      assert.ok(!fs.readFileSync(f1, 'utf8').includes(ADMIN), 'the archive carries no admin token');
      r = await run([...L, 'export', 'sess_cli_a', f1]);
      assert.strictEqual(r.code, 1); assert.match(r.err, /already exists/);
      await sleep(1100);
      r = await run([...L, 'export', 'sess_cli_a', f1, '--yes', '--format', 'md']);
      assert.strictEqual(r.code, 0, r.out + r.err);
      assert.match(fs.readFileSync(f1, 'utf8'), /^# /);
      r = await run([...L, 'export', '../etc']);
      assert.strictEqual(r.code, 2);
      r = await run([...L, 'export']);
      assert.strictEqual(r.code, 2); assert.match(r.err, /usage/);
      r = await run([...L, 'export', 'sess_cli_a', '--format', 'pdf']);
      assert.strictEqual(r.code, 2);
      await sleep(1100);
      r = await run([...S, 'export', 'sess_cli_a', path.join(tmp, 'direct.json')], { EEM_ADMIN_TOKEN: ADMIN });
      assert.strictEqual(r.code, 0, r.out + r.err);
      await sleep(1100);
      r = await run([...S, 'export', 'sess_cli_a', path.join(tmp, 'denied.json')], { EEM_ADMIN_TOKEN: 'wrong' });
      assert.strictEqual(r.code, 1); assert.match(r.err, /admin token/); assert.ok(!fs.existsSync(path.join(tmp, 'denied.json')));
      // import: a new session from the file
      const f2 = path.join(tmp, 'direct.json');
      r = await run([...L, 'import', f2, '--id', 'sess_cli_copy', '--title', 'Copy']);
      assert.strictEqual(r.code, 0, r.out + r.err); assert.match(r.out, /Session created: sess_cli_copy\. Join code: [A-Z2-9]{4,8}/);
      r = await run([...L, 'import', f2, '--id', 'sess_cli_copy']);
      assert.strictEqual(r.code, 1); assert.match(r.err, /already exists/);
      r = await run([...S, 'import', f2, '--id', 'sess_cli_copy2'], { EEM_ADMIN_TOKEN: ADMIN });
      assert.strictEqual(r.code, 0, r.out + r.err);
      fs.writeFileSync(path.join(tmp, 'junk.json'), '{"kind":"nope"}');
      r = await run([...L, 'import', path.join(tmp, 'junk.json')]);
      assert.strictEqual(r.code, 1); assert.match(r.err, /refused/);
      fs.writeFileSync(path.join(tmp, 'text.json'), 'not json');
      r = await run([...L, 'import', path.join(tmp, 'text.json')]);
      assert.strictEqual(r.code, 1);
      r = await run([...L, 'import']);
      assert.strictEqual(r.code, 2);
      r = await run([...L, 'import', path.join(tmp, 'missing.json')]);
      assert.strictEqual(r.code, 1);
      r = await run([...L, '--json', 'import', f2, '--id', 'sess_cli_copy3']);
      assert.strictEqual(r.code, 0); assert.strictEqual(JSON.parse(r.out).ok, true);
    }

    // ---- at a terminal a destructive command asks, and only a typed "yes" counts -------------------------------------
    const { Readable: Rd } = require('stream');
    const tty = async (answer: string, argv: string[]): Promise<{ code: number; text: string }> => {
      const o = sink(), e = sink();
      const c = await cli.main(argv, {}, o, e, Rd.from([answer]), { isTTY: true, noColor: true });
      all.push(o.text, e.text);
      return { code: c, text: o.text + e.text };
    };
    let t1 = await tty('no\n', [...L, 'branch', 'delete', 'direct', '--client', 'cli_cliH']);
    assert.strictEqual(t1.code, 1); assert.match(t1.text, /Cancelled/);
    t1 = await tty('y\n', [...L, 'branch', 'delete', 'direct', '--client', 'cli_cliH']);
    assert.strictEqual(t1.code, 1, '"y" is not "yes"');
    t1 = await tty('yes\n', [...L, 'branch', 'delete', 'direct', '--client', 'cli_cliH']);
    assert.strictEqual(t1.code, 0, t1.text); assert.match(t1.text, /deleted/);
    await waitBroadcast(E, 'branch.deleted', (m) => m.branch === 'direct');

    // ---- a pipe: one command per line ------------------------------------------------------------------------------------
    const { Readable } = require('stream');
    const o3 = sink(), e3 = sink();
    const code3 = await cli.main([...L, '--client', 'cli_cliH'], {}, o3, e3, Readable.from(['who\nversions\nexit\nwho\n']), { isTTY: false, noColor: true });
    all.push(o3.text, e3.text);
    assert.strictEqual(code3, 0, o3.text + e3.text);
    assert.match(o3.text, /cli_cliH/); assert.match(o3.text, /first idea/);

    // ---- nothing secret was ever printed ---------------------------------------------------------------------------------------
    const everything = all.join('\n');
    assert.ok(!everything.includes(ADMIN), 'the admin token was printed');
    assert.ok(!everything.includes(lch.csrfToken), 'the CSRF token was printed');
    assert.ok(!/x-eem-admin|x-eem-csrf/i.test(everything), 'a header name leaked into the output');

  } finally {
    members.forEach((c) => c.close());
    if (laSaved === undefined) delete process.env.LOCALAPPDATA; else process.env.LOCALAPPDATA = laSaved;
    await closeSrv(lch.httpServer);
    await closeSrv(eem.httpServer);
    try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* tmp */ }
  }
  return 'eem.cjs: launcher and --server transports, branch/save/restore/merge/who, confirmations, game-only refusals, host/join orders, export/import files, no secret printed';
}

module.exports = { test };
