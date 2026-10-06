'use strict';
// TWO-instance test with the REAL game: one EEM server (scratch data), two
// arma3_x64.exe (@EEM, profiles EEMDUO_A / EEMDUO_B, -editor -window), A hosts, B joins,
// a scripted scenario runs in both, and this script tails both RPTs + the server
// and prints a verdict. Front end: tools\test_duo.bat.
//
//   node tools/test_duo.cjs                 start everything, wait for both DONE lines
//   node tools/test_duo.cjs --dry-run       NO Arma: two SimEden stand-ins play A and B and
//                                           write RPT-shaped files; the same verdict code runs
//   node tools/test_duo.cjs --manual        start the server + write the intents, start nothing
//                                           else: you launch the two Arma yourself (instructions)
//   options: --port N (default: a free one; 8181 is refused)  --timeout S (default 300)
//            --arma-dir D (or EEM_ARMA_DIR)  --intent-dir D (default %LOCALAPPDATA%\EEM\intents)
//            --keep-open (leave both Arma running)  --keep-logs (keep the scratch dir)
//            --pos (pass -posX/-posY/-resX/-resY to tile the two windows, default on; --no-pos)
//
// ---------------------------------------------------------------------------
// THE CONTRACT with the addon / launcher (write it down once, here and in docs/TESTING.md)
//
// 1. Launch intent: one JSON file PER PROFILE, <intent-dir>\<profileName>.json, where
//    profileName is SQF `profileName` (= the -name= argument, so EEMDUO_A / EEMDUO_B). Two
//    instances on one PC must NOT share one intent file nor one clientId.
//      { "v":1, "action":"host"|"join", "url":"ws://127.0.0.1:PORT",
//        "sessionId":"<id>",          // join: the session to enter; host: preferred id (hint)
//        "title":"EEM duo xxxx", "visibility":"public", "world":"VR",
//        "name":"EEMDUO_A", "color":"#e8590c", "openEden":true,
//        "scenario":"duo-a"|"duo-b",  // ONLY these two make the addon run the script below
//        "createdAt":<ms>, "ttlSec":600 }
//    "nonce":"<per-run hex>" is echoed by the addon in its [EEM-DUO] lines (nonce=...), the verdict
//    checks it. The addon reader MUST: enforce createdAt+ttlSec, delete the file after reading it,
//    and sanitise profileName (no path separators / ".."). Profile names are EEMDUO_A / EEMDUO_B so
//    this script never touches a real user's intent file.
//    This script deletes both files at start and at exit: a stale intent must never
//    auto-join a later, unrelated launch.
//
// 2. Scenario switch. Only when intent.scenario is 'duo-a' / 'duo-b' the addon runs a short
//    scripted sequence once it is IN the session, and logs one line per event to the RPT:
//        [EEM-DUO] <role>.<event> key=value ...        role = a | b
//    Sequence (uuid U = the entity id the SERVER knows, not the Eden id):
//      both : a.joined sid=<S> me=<clientId> / b.joined sid=<S> me=<clientId>   (right after session.state)
//      both : <r>.saw-presence name=<other profile name>     (the peer showed up in presence.state)
//      A    : a.create uuid=U           (waits for a.saw-presence first; creates a Box_NATO_Ammo_F)
//      B    : b.saw-create uuid=U       (the create from A was applied in B's Eden)
//      B    : b.move uuid=U             (B moves it: set3DENAttribute position, +10 m east)
//      A    : a.saw-move uuid=U         (B's transform was applied in A's Eden)
//      B    : b.moveback uuid=U         (B moves it back)   A: a.saw-moveback uuid=U
//      A    : a.delete uuid=U           (A deletes it)
//      B    : b.saw-delete uuid=U       (the delete was applied in B's Eden)
//      both : <r>.selected uuid=<any>   (each selects something; the peer sees it in presence)
//      both : <r>.DONE ok=1|0           (last line; ok=0 when a step timed out, with <r>.FAIL step=...)
//    Each wait inside the scenario has a 60 s timeout and then logs <r>.FAIL step=<name>.
//
// If the addon does not implement the scenario yet the script still works as a MANUAL
// test: it prints what to do and the verdict then reports "no [EEM-DUO] lines" per
// instance, but the RPT checks (joined, no load errors, no script errors) still run.
// ---------------------------------------------------------------------------
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const has = (n) => argv.includes(n);
const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const DRY = has('--dry-run');
const MANUAL = has('--manual');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TIMEOUT_S = parseInt(val('--timeout', '300'), 10);

const ROLES = [
  { role: 'a', profile: 'EEMDUO_A', scenario: 'duo-a', color: '#e8590c', x: 0 },
  { role: 'b', profile: 'EEMDUO_B', scenario: 'duo-b', color: '#1c7ed6', x: 960 }
];
const NONCE = require('node:crypto').randomBytes(8).toString('hex');
const children = [];
const armaPids = [];
let scratch = '';
let runStart = 0;       // only RPTs written after this belong to this run
let armaMatch = '';     // command-line fragment that identifies OUR arma processes
let intentDir = '';
const intentFiles = [];

function rm(p) { try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) { /* gone */ } }
// Arma may re-spawn / hand off: PIDs go stale, so also match by command line (our scratch profile dir).
function armaByCmdline() {
  if (!armaMatch) return [];
  const q = "Get-CimInstance Win32_Process -Filter \"Name like 'arma3%'\" | Where-Object { $_.CommandLine -like '*" + armaMatch.replace(/'/g, "''") + "*' } | ForEach-Object { $_.ProcessId }";
  const r = spawnSync('powershell', ['-NoProfile', '-Command', q], { encoding: 'utf8' });
  return String(r.stdout || '').split(/s+/).filter(Boolean).map(Number).filter((n) => n > 0);
}
function cleanup() {
  for (const f of intentFiles) rm(f);
  for (const c of children) { try { if (c.exitCode === null) c.kill(); } catch (_) { /* gone */ } }
  if (!has('--keep-open')) {
    for (const pid of armaPids.concat(armaByCmdline())) { try { spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (_) { /* gone */ } }
  }
  if (scratch && !has('--keep-logs')) rm(scratch);
}
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function getJson(port, p) {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout: 2000 }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (_) { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

// ---------------------------------------------------------------------------
// The verdict. Pure: texts in, checks out (so --dry-run exercises the real code).
// ---------------------------------------------------------------------------
function duoEvents(text) {
  const ev = { a: [], b: [] };
  const re = /\[EEM-DUO\]\s+([ab])\.([A-Za-z-]+)((?:\s+[A-Za-z_]+=\S*)*)/g;
  let m;
  while ((m = re.exec(text))) {
    const kv = {};
    String(m[3] || '').replace(/([A-Za-z_]+)=(\S*)/g, (_, k, v) => { kv[k] = v; return ''; });
    ev[m[1]].push({ name: m[2], kv });
  }
  return ev;
}
const SCRIPT_ERR = /Error in expression|Error Undefined variable|Error Type |Error Zero divisor|Error position:|Error Missing ;|Error Generic error|Script .* not found|Cannot load|Error <|Error \w+: Type/;
function verdict(texts, server) {
  // texts: { a, b } RPT text; server: { log, peakPlayers, lobby }
  const ev = { a: duoEvents(texts.a), b: duoEvents(texts.b) };
  const all = duoEvents(texts.a + '\n' + texts.b);
  const first = (r, name) => all[r].find((e) => e.name === name);
  const checks = [];
  const add = (name, ok, detail, soft) => checks.push({ name, ok: !!ok, detail: detail || '', soft: !!soft });
  const hasDuo = all.a.length + all.b.length > 0;

  const ja = first('a', 'joined'); const jb = first('b', 'joined');
  const rptJoined = (t) => /\[EEM\] session\.state rev=/.test(t);
  add('A joined a session', ja || rptJoined(texts.a), ja ? 'sid=' + ja.kv.sid : (rptJoined(texts.a) ? 'session.state in RPT (no [EEM-DUO] line)' : 'no join in the RPT'));
  add('B joined a session', jb || rptJoined(texts.b), jb ? 'sid=' + jb.kv.sid : (rptJoined(texts.b) ? 'session.state in RPT (no [EEM-DUO] line)' : 'no join in the RPT'));
  if (ja && jb) add('A and B are in the SAME session', ja.kv.sid && ja.kv.sid === jb.kv.sid, `${ja.kv.sid} / ${jb.kv.sid}`);
  if (ja && jb) add('A and B have DIFFERENT clientIds', ja.kv.me && jb.kv.me && ja.kv.me !== jb.kv.me, `${ja.kv.me} / ${jb.kv.me}`);
  add('server saw >= 2 players in one session at once', server.peakPlayers >= 2, `peak players=${server.peakPlayers}`);

  const U = (first('a', 'create') || {}).kv;
  const u = U && U.uuid;
  add('A created the crate', u, u ? 'uuid=' + u : 'no a.create');
  const sc = (r, n) => all[r].find((e) => e.name === n && (!u || e.kv.uuid === u));
  add('B applied A\'s create (same uuid)', sc('b', 'saw-create'), u || '');
  add('B moved it', sc('b', 'move'), u || '');
  add('A applied B\'s move (same uuid)', sc('a', 'saw-move'), u || '');
  add('B moved it back; A applied that', sc('b', 'moveback') && sc('a', 'saw-moveback'), u || '');
  add('A deleted it; B applied the delete', sc('a', 'delete') && sc('b', 'saw-delete'), u || '');
  add('presence seen A -> B', all.b.find((e) => e.name === 'saw-presence' && /EEMDUO_A/.test(e.kv.name || '')), '');
  add('presence seen B -> A', all.a.find((e) => e.name === 'saw-presence' && /EEMDUO_B/.test(e.kv.name || '')), '');
  add('both selected something', first('a', 'selected') && first('b', 'selected'), '', true);
  const fa = all.a.find((e) => e.name === 'FAIL'); const fb = all.b.find((e) => e.name === 'FAIL');
  add('no scenario step timed out', !fa && !fb, [fa && 'A:' + fa.kv.step, fb && 'B:' + fb.kv.step].filter(Boolean).join(' '));
  add('both scenarios reached DONE ok=1', all.a.some((e) => e.name === 'DONE' && e.kv.ok === '1') && all.b.some((e) => e.name === 'DONE' && e.kv.ok === '1'), '');

  for (const r of ['a', 'b']) {
    const t = texts[r];
    const nl = (t.match(/could not be loaded/gi) || []).length;
    add(`${r.toUpperCase()}: no "could not be loaded"`, nl === 0, nl ? nl + ' occurrence(s)' : '');
    const se = t.split(/\r?\n/).filter((l) => SCRIPT_ERR.test(l));
    add(`${r.toUpperCase()}: no script error in the RPT`, se.length === 0, se.slice(0, 2).join(' | '));
    add(`${r.toUpperCase()}: no XML parsing error`, !/XML parsing error/.test(t), '');
  }
  add('server listed a session (its own session record)', server.lobbySeen, '');
  if (server.nonce) for (const r of ['a', 'b']) add(`${r.toUpperCase()}: RPT echoes this run's nonce`, texts[r].includes(server.nonce), hasDuo ? '' : 'no scenario in the addon yet', !hasDuo);
  for (const r of ['a', 'b']) add(`${r.toUpperCase()}: Eden/VR loaded (RPT)`, /3DEN|Eden/i.test(texts[r]) && /VR|Stratis|world/i.test(texts[r]), 'unverified marker, adjust once a real RPT is seen', true);
  add('server log: no uncaught error', !/uncaught|unhandled|TypeError|ReferenceError/i.test(server.log || ''), '');
  return { checks, hasDuo };
}
function printVerdict(v) {
  console.log('\n--- verdict ---');
  let bad = 0;
  for (const c of v.checks) {
    const tag = c.ok ? 'ok  ' : (c.soft ? 'warn' : 'FAIL');
    if (!c.ok && !c.soft) bad += 1;
    console.log(`${tag}  ${c.name}${c.detail ? '  [' + c.detail + ']' : ''}`);
  }
  if (!v.hasDuo) console.log('note: no [EEM-DUO] line in either RPT: the addon does not implement the scenario switch (see the contract at the top of tools/test_duo.cjs), only the RPT checks are meaningful.');
  console.log(bad ? `FAIL: ${bad} check(s) failed` : 'OK: both instances shared one session, ops and presence crossed both ways');
  return bad ? 1 : 0;
}

// ---------------------------------------------------------------------------
function armaExe() {
  const dir = val('--arma-dir', process.env.EEM_ARMA_DIR || 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma 3');
  let exe = path.join(dir, 'arma3_x64.exe');
  if (!fs.existsSync(exe)) exe = path.join(dir, 'arma3.exe');
  return { dir, exe };
}
// -profiles gives every instance its OWN profile dir AND its own RPT: that is also what
// stops two instances from sharing profileNamespace (clientId / resume token collisions).
// -posX/-posY/-resX/-resY: tiling is UNVERIFIED (not exercised from here), Arma ignores unknown flags.
// The profile dirs are PERSISTENT (%LOCALAPPDATA%\EEM\duo-profiles\a|b), not scratch: a fresh
// -profiles dir makes Arma show its first-run Welcome/CONTINUE screen, which blocks Eden.
function armaArgs(r, profDir) {
  const a = ['-mod=@EEM', `-name=${r.profile}`, `-profiles=${profDir}`,
    '-noSplash', '-skipIntro', '-world=VR', '-editor', '-noPause', '-noPauseAudio', '-window', '-showScriptErrors'];
  if (!has('--no-pos')) a.push(`-posX=${r.x}`, '-posY=40', '-resX=940', '-resY=700');
  return a;
}
function intentFor(r, port, sid, title) {
  const host = r.role === 'a';
  return { v: 1, role: host ? 'host' : 'join', serverUrl: `ws://127.0.0.1:${port}`, action: host ? 'host' : 'join', url: `ws://127.0.0.1:${port}`, sessionId: sid, title, visibility: 'public',
    world: 'VR', name: r.profile, color: r.color, openEden: true, autoEden: true, scenario: r.scenario, createdAt: Date.now(), ttlSec: 600, nonce: NONCE };
}
function writeIntent(r, obj) {
  fs.mkdirSync(intentDir, { recursive: true });
  const f = path.join(intentDir, r.profile + '.json');
  fs.writeFileSync(f, JSON.stringify(obj, null, 2) + '\n');
  if (!intentFiles.includes(f)) intentFiles.push(f);
  return f;
}
function newestRpt(dir) {
  try {
    const l = fs.readdirSync(dir).filter((f) => /\.rpt$/i.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).filter((x) => x.t >= runStart).sort((x, y) => y.t - x.t);
    return l.length ? path.join(dir, l[0].f) : '';
  } catch (_) { return ''; }
}
function readRpt(dir) { const f = newestRpt(dir); try { return f ? fs.readFileSync(f, 'utf8') : ''; } catch (_) { return ''; } }

// ---------------------------------------------------------------------------
// Dry run: a SimEden plays one role and writes RPT-shaped lines with the same grammar
// the addon is asked to emit. It proves the server leg + the verdict code, nothing of Arma.
async function simRole(r, port, sid, profDir) {
  const { SimEden, makeOp, newEntId } = require(path.join(ROOT, 'tests', 'helpers.ts'));
  fs.mkdirSync(profDir, { recursive: true });
  const rpt = path.join(profDir, 'arma3_x64_sim.rpt');
  const out = (s) => fs.appendFileSync(rpt, s + '\n');
  const other = r.role === 'a' ? 'b' : 'a';
  const otherName = other === 'a' ? 'EEMDUO_A' : 'EEMDUO_B';
  const me = 'cli_duo_' + r.role + '_' + process.pid;
  const eden = new SimEden(me, sid);
  out('[EEM] preInit: defaults ready');
  await eden.connect(port, 0);
  out(`[EEM] session.state rev=0 snapRev=0 ops=0 lastApplied=0`);
  out(`[EEM-DUO] ${r.role}.joined sid=${sid} me=${me} nonce=${NONCE}`);
  eden.ws.send({ v: 1, kind: 'lobby.update', name: r.profile, color: r.color });
  const until = async (fn, step, ms) => {
    const end = Date.now() + (ms || 15000);
    while (Date.now() < end) { const x = fn(); if (x) return x; await sleep(80); }
    out(`[EEM-DUO] ${r.role}.FAIL step=${step}`); throw new Error(`${r.role} step ${step} timed out`);
  };
  const beat = () => eden.ws.send({ v: 1, kind: 'presence.update', sessionId: sid, clientId: me, name: r.profile, color: r.color, camera: [[0, 0, 10], [0, 1, 0]], selection: eden.sel || [], editing: '' });
  const hb = setInterval(beat, 400);
  const sawPeer = () => eden.broadcasts.some((b) => b.kind === 'presence.state' && (b.clients || []).some((c) => c.name === otherName));
  const opOf = (type, ent) => eden.allOps.find((o) => o.type === type && (!ent || o.entityId === ent) && o.clientId !== me);
  try {
    await until(sawPeer, 'presence', 20000);
    out(`[EEM-DUO] ${r.role}.saw-presence name=${otherName}`);
    if (r.role === 'a') {
      const u = newEntId();
      eden.local(makeOp({ sessionId: sid, entityId: u, type: 'entity.create', payload: { kind: 'Object', class: 'Box_NATO_Ammo_F', position: [10, 10, 0], rotation: [0, 0, 0], mod: '' } }));
      out(`[EEM-DUO] a.create uuid=${u}`);
      eden.sel = [u]; out(`[EEM-DUO] a.selected uuid=${u}`);
      await until(() => eden.allOps.filter((o) => o.type === 'entity.transform' && o.entityId === u && o.clientId !== me).length >= 1, 'saw-move', 20000);
      out(`[EEM-DUO] a.saw-move uuid=${u}`);
      await until(() => eden.allOps.filter((o) => o.type === 'entity.transform' && o.entityId === u && o.clientId !== me).length >= 2, 'saw-moveback', 20000);
      out(`[EEM-DUO] a.saw-moveback uuid=${u}`);
      eden.local(makeOp({ sessionId: sid, entityId: u, type: 'entity.delete', payload: {} }));
      out(`[EEM-DUO] a.delete uuid=${u}`);
      await sleep(600);
    } else {
      const c = await until(() => opOf('entity.create'), 'saw-create', 20000);
      const u = c.entityId;
      out(`[EEM-DUO] b.saw-create uuid=${u}`);
      eden.sel = [u]; out(`[EEM-DUO] b.selected uuid=${u}`);
      eden.local(makeOp({ sessionId: sid, entityId: u, type: 'entity.transform', payload: { position: [20, 10, 0] } }));
      out(`[EEM-DUO] b.move uuid=${u}`);
      await sleep(300);
      eden.local(makeOp({ sessionId: sid, entityId: u, type: 'entity.transform', payload: { position: [10, 10, 0] } }));
      out(`[EEM-DUO] b.moveback uuid=${u}`);
      await until(() => opOf('entity.delete', u), 'saw-delete', 20000);
      out(`[EEM-DUO] b.saw-delete uuid=${u}`);
    }
    out(`[EEM-DUO] ${r.role}.DONE ok=1`);
  } catch (e) {
    out(`[EEM-DUO] ${r.role}.DONE ok=0`);
  } finally {
    clearInterval(hb);
    await sleep(300);
    eden.close();
  }
}

// ---------------------------------------------------------------------------
async function main() {
  if (parseInt(process.version.slice(1), 10) < 22) { console.error('Node >= 22.18 is required'); return 4; }
  let port = parseInt(val('--port', '0'), 10);
  if (port === 8181) { console.error('port 8181 is refused (it belongs to the launcher); pick another with --port'); return 4; }
  if (!port) port = await freePort();
  const arma = armaExe();
  const manual = MANUAL;
  intentDir = val('--intent-dir', DRY ? '' : path.join(process.env.LOCALAPPDATA || os.homedir(), 'EEM', 'intents'));

  runStart = Date.now() - 1000;
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-duo-'));
  if (!intentDir) intentDir = path.join(scratch, 'intents');
  const title = 'EEM duo ' + Math.random().toString(16).slice(2, 8);
  const sid = 'duo_' + Math.random().toString(16).slice(2, 10);

  console.log('============================================================================');
  console.log(`  EEM duo test (two instances)${DRY ? '  (DRY RUN: no Arma, two SimEden stand-ins)' : ''}`);
  console.log('============================================================================');
  if (!DRY && !manual) {
    if (!fs.existsSync(arma.exe)) { console.error(`arma3_x64.exe not found under ${arma.dir}\nset EEM_ARMA_DIR or pass --arma-dir`); return 4; }
    if (!fs.existsSync(path.join(arma.dir, '@EEM', 'addons', 'eem.pbo')) || !fs.existsSync(path.join(arma.dir, '@EEM', 'EEM_x64.dll'))) {
      console.error(`@EEM (eem.pbo + EEM_x64.dll) is not installed under ${arma.dir}: run tools\\build.bat first (this test uses @EEM, not @EEM-TEST)`);
      return 4;
    }
    const t = spawnSync('tasklist', ['/FI', 'IMAGENAME eq arma3_x64.exe'], { encoding: 'utf8' });
    if (/arma3_x64\.exe/i.test(t.stdout || '')) { console.error('Arma 3 is already running: close it first (this test owns both instances, and the first one would ignore -mod).'); return 4; }
  }

  // server (scratch data dir, logs kept in the scratch dir)
  const slog = path.join(scratch, 'server.log');
  let listening = false;
  const server = spawn(process.execPath, ['server/src/index.ts', '--port', String(port), '--bind', '127.0.0.1', '--data', path.join(scratch, 'data')], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  children.push(server);
  const feed = (d) => { fs.appendFileSync(slog, d); if (/listening on/.test(String(d))) listening = true; };
  server.stdout.on('data', feed); server.stderr.on('data', feed);
  server.on('exit', (c) => { if (!listening) console.error(`server exited early (code ${c})`); });
  for (let i = 0; i < 100 && !listening; i += 1) await sleep(100);
  if (!listening) { console.error('server did not start'); return 1; }
  console.log(`EEM server : ws://127.0.0.1:${port}   (scratch: ${scratch}${has('--keep-logs') ? ', kept' : ''})`);
  console.log(`server log : ${slog}`);

  const srv = { log: '', peakPlayers: 0, lobbySeen: false, nonce: NONCE };
  const pollServer = async () => {
    const j = await getJson(port, '/v1/sessions');
    if (j && Array.isArray(j.lobbies)) for (const l of j.lobbies) { srv.lobbySeen = true; if ((l.players || 0) > srv.peakPlayers) srv.peakPlayers = l.players; }
    return j;
  };

  const duoBase = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'EEM', 'duo-profiles');
  const rptDirs = DRY ? { a: path.join(scratch, 'prof_a'), b: path.join(scratch, 'prof_b') } : { a: path.join(duoBase, 'a'), b: path.join(duoBase, 'b') };
  armaMatch = DRY ? scratch : duoBase;
  // stale intents from an earlier crashed run must not leak into this one
  for (const r of ROLES) rm(path.join(intentDir, r.profile + '.json'));

  if (DRY) {
    const dryPort = port;
    let simsDone = false;
    const poller = (async () => { while (!simsDone) { await pollServer(); await sleep(150); } })();
    await Promise.all(ROLES.map((r) => simRole(r, dryPort, sid, rptDirs[r.role])));
    simsDone = true; await poller;
  } else {
    const fa = writeIntent(ROLES[0], intentFor(ROLES[0], port, sid, title));
    console.log(`intent A   : ${fa}`);
    if (manual) {
      console.log(`
================ MODE MANUEL ================
Lancez DEUX instances d'Arma vous-meme, une par profil, chacune avec @EEM :
  arma3_x64.exe -mod=@EEM -name=EEMDUO_A -profiles=${rptDirs.a} -world=VR -editor -window
  arma3_x64.exe -mod=@EEM -name=EEMDUO_B -profiles=${rptDirs.b} -world=VR -editor -window
A heberge, B rejoint la session "${title}" (serveur ws://127.0.0.1:${port}).
Sans lecteur d'intent dans l'addon : Outils > EEM, adresse ci-dessus, A heberge un lobby public, B le rejoint.
=============================================`);
    } else {
      fs.mkdirSync(rptDirs.a, { recursive: true }); fs.mkdirSync(rptDirs.b, { recursive: true });
      const firstRun = [rptDirs.a, rptDirs.b].some((d) => { try { return fs.readdirSync(d).length === 0; } catch (_) { return true; } });
      if (firstRun) console.log('NOTE: first run with these profile dirs (' + duoBase + '): Arma shows its Welcome screen once in each window. Click CONTINUE once in each; later runs will not show it.');
      const spawnArma = (r) => {
        const c = spawn(arma.exe, armaArgs(r, rptDirs[r.role]), { cwd: arma.dir, stdio: 'ignore', windowsHide: false });
        children.push(c); armaPids.push(c.pid);
        console.log(`launched ${r.profile}: pid ${c.pid}  ${path.basename(arma.exe)} ${armaArgs(r, rptDirs[r.role]).join(' ')}`);
        return c;
      };
      spawnArma(ROLES[0]);
    }
    // wait for A's lobby, then hand its REAL id to B's intent and start B
    const t0 = Date.now(); let lobby = null;
    while (Date.now() - t0 < Math.min(TIMEOUT_S, 180) * 1000 && !lobby) {
      const j = await pollServer();
      lobby = j && j.lobbies && (j.lobbies.find((l) => l.sessionId === sid || (l.title && l.title === title))
        // the scratch server serves this test only: its single lobby is A's, whatever title the addon gave it
        || (j.lobbies.length === 1 ? j.lobbies[0] : null));
      if (!lobby) await sleep(1500);
    }
    if (!lobby) { console.error(`A never created a lobby "${title}" within the time limit: A did not host (see ${rptDirs.a}, and the server log)`); }
    else {
      console.log(`A hosts   : ${lobby.sessionId} (${lobby.players} player)`);
      const fb = writeIntent(ROLES[1], intentFor(ROLES[1], port, lobby.sessionId, title));
      console.log(`intent B   : ${fb}`);
      if (!manual) {
        // Arma kills a second instance started from the SAME executable name: it
        // dies right after "Initializing stats manager", 54 RPT lines, no error.
        // Measured 2026-10-06. -client survives but runs without an interface.
        // A copy of the exe under another name runs with its full UI.
        const exeB = path.join(arma.dir, 'arma3_x64_eem2.exe');
        try {
          const src = fs.statSync(arma.exe);
          let dst = null; try { dst = fs.statSync(exeB); } catch (_) { /* missing */ }
          if (!dst || dst.size !== src.size || dst.mtimeMs < src.mtimeMs) {
            fs.copyFileSync(arma.exe, exeB);
            console.log(`second instance: copied the game exe to ${exeB} (Arma refuses two instances of the same exe name)`);
          }
        } catch (e) { console.error(`second instance: cannot copy the exe (${e.message}); B will likely exit at startup`); }
        const c = spawn(fs.existsSync(exeB) ? exeB : arma.exe, armaArgs(ROLES[1], rptDirs.b), { cwd: arma.dir, stdio: 'ignore' });
        children.push(c); armaPids.push(c.pid);
        console.log(`launched EEMDUO_B: pid ${c.pid}`);
      }
    }
    // wait for both DONE lines (or timeout / both Arma gone)
    const end = Date.now() + TIMEOUT_S * 1000;
    while (Date.now() < end) {
      await pollServer();
      const ta = readRpt(rptDirs.a); const tb = readRpt(rptDirs.b);
      if (/\[EEM-DUO\] a\.DONE/.test(ta) && /\[EEM-DUO\] b\.DONE/.test(tb)) break;
      if (!manual && armaPids.length && armaByCmdline().length === 0) { console.log('both Arma exited'); break; }
      await sleep(2000);
    }
  }

  try { srv.log = fs.readFileSync(slog, 'utf8'); } catch (_) { /* none */ }
  const texts = { a: readRpt(rptDirs.a), b: readRpt(rptDirs.b) };
  if (!texts.a) console.log(`warning: no RPT found for A under ${rptDirs.a}`);
  if (!texts.b) console.log(`warning: no RPT found for B under ${rptDirs.b}`);
  const code = printVerdict(verdict(texts, srv));
  if (has('--keep-logs')) console.log(`RPTs kept: ${rptDirs.a} , ${rptDirs.b}`);
  return code;
}

if (require.main === module) {
  main().then((c) => { cleanup(); process.exit(c); }, (e) => { console.error((e && e.stack) || e); cleanup(); process.exit(1); });
} else {
  module.exports = { verdict, duoEvents };
}
