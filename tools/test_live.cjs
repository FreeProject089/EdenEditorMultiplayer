'use strict';
// Live test with the real game: EEM server + a scripted second "Eden" (FakePeer)
// + Arma 3 with @EEM (the production mod, not @EEM-TEST) opened straight in 3DEN.
// Front end: tools\test_live.bat. CI (.github/workflows/e2e.yml) runs it with --dry-run.
//
//   node tools/test_live.cjs                 start everything, wait for you / Arma to exit
//   node tools/test_live.cjs --dry-run       launch NOTHING of Arma: run the same server + peer
//                                            processes against a SimEden standing in for the game
//   options: --port N (default 8090: the address the Eden panel offers; 8181 is refused)
//            --session ID   join this session instead of waiting for a public lobby
//            --arma-dir D   (or EEM_ARMA_DIR)   --duration S  stop after S seconds
//            --step MS      FakePeer step (default 1500)   --no-arma  server + peer only
//
// To check by eye: in Eden, open
// Tools > EEM, host a public lobby on the address printed below; a peer named
// FakePeer must show up, its camera marker circling, its selection highlighted
// and a crate must appear, move, rotate and disappear (then a soldier).
// Everything is torn down on exit: the server, the peer and the scratch data dir.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
// The server is the Rust one (cargo build --release in server-rs), or the binary named in EEM_SERVER_BIN.
const SERVER_BIN = process.env.EEM_SERVER_BIN || path.join(ROOT, 'server-rs', 'target', 'release', 'eem-server' + (process.platform === 'win32' ? '.exe' : ''));
const argv = process.argv.slice(2);
const has = (n) => argv.includes(n);
const val = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const DRY = has('--dry-run');
const NO_ARMA = has('--no-arma') || DRY;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function portFree(p) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.on('error', () => resolve(false));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

function armaExe() {
  const dir = val('--arma-dir', process.env.EEM_ARMA_DIR || 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma 3');
  let exe = path.join(dir, 'arma3_x64.exe');
  if (!fs.existsSync(exe)) exe = path.join(dir, 'arma3.exe');
  return { dir, exe };
}
// The same flags as tools\test_game.bat / rpt_wait.cjs: straight into 3DEN.
function armaArgs() {
  return ['-mod=@EEM', '-noSplash', '-skipIntro', '-world=empty', '-editor', '-noPause', '-noPauseAudio', '-window', '-showScriptErrors'];
}

const children = [];
let scratch = '';
function line(tag, s) { for (const l of String(s).split(/\r?\n/)) if (l.trim()) console.log(`[${tag}] ${l}`); }

function run(tag, args, onLine, exe, env) {
  const c = spawn(exe || process.execPath, args, { cwd: ROOT, env: env || process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  children.push(c);
  const feed = (d) => { line(tag, d); if (onLine) for (const l of String(d).split(/\r?\n/)) if (l) onLine(l); };
  c.stdout.on('data', feed);
  c.stderr.on('data', feed);
  return c;
}

function cleanup() {
  for (const c of children) { try { if (c.exitCode === null) c.kill(); } catch (_) { /* gone */ } }
  if (scratch) { try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (_) { /* best effort */ } }
}
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });

function armaRunning() {
  const t = spawnSync('tasklist', ['/FI', 'IMAGENAME eq arma3_x64.exe'], { encoding: 'utf8' });
  return /arma3_x64\.exe/i.test(t.stdout || '');
}

async function main() {
  if (parseInt(process.version.slice(1), 10) < 22) { console.error('Node >= 22.18 is required'); return 4; }
  let port = parseInt(val('--port', DRY ? '0' : '8090'), 10);
  if (port === 8181) { console.error('port 8181 is refused (it belongs to something else); pick another with --port'); return 4; }
  if (DRY || port === 0) port = await freePort();
  else if (!(await portFree(port))) {
    console.error(`port ${port} is already in use (is another EEM server / launcher running?). Stop it or use --port N`);
    return 4;
  }

  console.log('============================================================================');
  console.log(`  EEM live test${DRY ? '  (DRY RUN: no Arma, a SimEden stands in for the game)' : ''}`);
  console.log('============================================================================');
  const arma = armaExe();
  if (!NO_ARMA) {
    if (!fs.existsSync(arma.exe)) { console.error(`arma3_x64.exe not found under ${arma.dir}\nset EEM_ARMA_DIR or pass --arma-dir`); return 4; }
    if (!fs.existsSync(path.join(arma.dir, '@EEM', 'addons', 'eem.pbo'))) {
      console.error(`@EEM is not installed under ${arma.dir}: run tools\\build.bat first (this test uses the production mod, not @EEM-TEST)`);
      return 4;
    }
    if (!fs.existsSync(path.join(arma.dir, '@EEM', 'EEM_x64.dll'))) {
      console.error(`@EEM has no EEM_x64.dll under ${arma.dir}\\@EEM: the mod ships its extension, run tools\\build.bat first (a copy in the game root is not the supported location)`);
      return 4;
    }
    if (armaRunning()) { console.error('Arma 3 is already running: a second instance ignores -mod. Close it first.'); return 4; }
  }
  const cmd = `"${arma.exe}" ${armaArgs().join(' ')}`;
  if (DRY) console.log('would run: ' + cmd);

  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-live-'));
  // 1. server (scratch data dir, never the real one)
  let listening = false;
  if (!fs.existsSync(SERVER_BIN)) { console.error('no server binary at ' + SERVER_BIN + ': cargo build --release in server-rs, or set EEM_SERVER_BIN'); return 1; }
  const server = run('server', ['--port', String(port), '--data', path.join(scratch, 'data'), '--dedicated'], (l) => { if (/listening on/.test(l)) listening = true; },
    SERVER_BIN, Object.assign({}, process.env, { EEM_HOME: path.join(scratch, 'home') }));
  server.on('exit', (code) => { if (!listening) console.error(`server exited early (code ${code})`); });
  for (let i = 0; i < 100 && !listening; i += 1) await sleep(100);
  if (!listening) { console.error('server did not start'); return 1; }
  console.log(`\nEEM server: ws://127.0.0.1:${port}   (scratch data: ${scratch})`);

  // 2. the peer
  const sid = val('--session', DRY ? 'live_dry' : '');
  const peerArgs = ['tests/e2e/fake_peer.ts', '--port', String(port), '--step', val('--step', DRY ? '250' : '1500'), '--wait', DRY ? '20' : '3600'];
  if (sid) peerArgs.push('--session', sid); else peerArgs.push('--listen');
  if (DRY) peerArgs.push('--duration', '1');
  else if (val('--duration', '')) peerArgs.push('--duration', val('--duration', '0'));
  const seen = { edenOp: false, edenPresence: false, edenLive: false };
  const peer = run('peer', peerArgs, (l) => {
    if (/<- op entity\.create .* by Eden/.test(l)) seen.edenOp = true;
    if (/<- presence Eden /.test(l)) seen.edenPresence = true;
    if (/<- live Eden /.test(l)) seen.edenLive = true;
  });
  const peerDone = new Promise((resolve) => peer.on('exit', (code) => resolve(code)));

  // 3a. dry run: a SimEden plays the game
  if (DRY) {
    const { SimEden, makeOp, newEntId } = require(path.join(ROOT, 'tests', 'helpers.ts'));
    const eden = new SimEden('cli_live_dry', sid);
    await eden.connect(port, 0);
    eden.ws.send({ v: 1, kind: 'lobby.update', name: 'Eden' });
    await sleep(600);
    const mine = newEntId();
    eden.local(makeOp({ sessionId: sid, entityId: mine, type: 'entity.create', payload: { kind: 'Object', class: 'B_Soldier_F', position: [4000, 4000, 0], rotation: [0, 0, 0] } }));
    eden.ws.send({ v: 1, kind: 'presence.update', sessionId: sid, clientId: 'cli_live_dry', name: 'Eden', color: '#00aaff', camera: [[3990, 3990, 20], [0.7, 0.7, -0.2]], selection: [mine], editing: mine });
    // The human's drag, simulated: live.update frames, then the release.
    await sleep(400);
    for (let i = 0; i < 5; i += 1) { eden.ws.send({ v: 1, kind: 'live.update', sessionId: sid, items: [{ entityId: mine, pos: [4000 + i, 4000, 0], rot: [0, 0, 0] }], phase: 'drag' }); await sleep(120); }
    eden.ws.send({ v: 1, kind: 'live.update', sessionId: sid, items: [{ entityId: mine, pos: [4005, 4000, 0], rot: [0, 0, 0] }], phase: 'end' });
    const code = await peerDone;
    await sleep(300);
    const liveGhost = eden.broadcasts.filter((b) => b.kind === 'live.state' && b.name === 'FakePeer');
    const liveDrag = liveGhost.some((b) => b.phase === 'drag');
    const liveEnd = liveGhost.some((b) => b.phase === 'end');
    const created = eden.allOps.filter((o) => o.type === 'entity.create' && o.payload && o.payload.class === 'Box_NATO_Ammo_F').length;
    const del = eden.allOps.filter((o) => o.type === 'entity.delete').length;
    const pres = eden.broadcasts.some((b) => b.kind === 'presence.state' && (b.clients || []).some((c) => c.name === 'FakePeer'));
    eden.close();
    const problems = [];
    if (code !== 0) problems.push(`peer exited ${code}`);
    if (!created) problems.push('the SimEden never received the crate create');
    if (!del) problems.push('the SimEden never received a delete');
    if (!pres) problems.push('the SimEden never saw FakePeer in presence.state');
    if (!seen.edenOp) problems.push('the peer did not print the SimEden create');
    if (!seen.edenPresence) problems.push('the peer did not print the SimEden presence');
    if (!liveDrag || !liveEnd) problems.push(`the SimEden never received FakePeer live.state drag+end (drag=${liveDrag}, end=${liveEnd})`);
    if (!seen.edenLive) problems.push('the peer did not print the SimEden live drag');
    console.log('\n--- dry run verdict ---');
    console.log(`SimEden received: crate creates=${created}, deletes=${del}, FakePeer presence=${pres}`);
    console.log(`peer received from SimEden: op=${seen.edenOp}, presence=${seen.edenPresence}, live=${seen.edenLive}`);
    console.log(`SimEden received FakePeer live.state: ${liveGhost.length} frame(s), drag=${liveDrag}, end=${liveEnd}`);
    console.log(problems.length ? 'FAIL: ' + problems.join('; ') : 'OK: server + peer + game-side loop work; the real Eden is what is left to check by hand.');
    return problems.length ? 1 : 0;
  }

  // 3b. the real thing
  console.log(`
============================ INSTRUCTIONS (in Arma) ==============================
Arma starts with @EEM, straight into the Eden editor.

 1. Tools > EEM. Server address:  ws://127.0.0.1:${port}
 2. ${sid ? `Join / host the session "${sid}".` : 'Sessions tab: host a PUBLIC lobby. FakePeer waits for that lobby and joins it on its own.'}

WHAT YOU SHOULD SEE (FakePeer, in orange):
   - FakePeer in the player list
   - its camera circling around map position ~4000,4000
   - its SELECTION: a halo around the crate it selected
   - a crate (Box_NATO_Ammo_F) that appears, then a soldier
   - for 3 seconds, a GHOST of the crate GLIDING along a path,
     in FakePeer's colour (that is the K7 live stream, not an operation);
     on release the ghost disappears and the crate sits at its final position
   - the crate turns 90 deg then disappears, then the soldier; the cycle starts again

TO TEST THE OTHER WAY (Eden to FakePeer):
   - select an object: the line  "<- presence Eden ... selection=[...]"  shows here at once
   - place / move / delete an object: lines  "<- op ..."
   - hold the mouse to DRAG an object: lines  "<- live Eden drag ..."
     scroll by (~10 a second), then  "<- live Eden end"  on release
   If nothing shows here, the problem is on the Eden side (not the peer).

Ctrl-C here (or closing Arma) stops the peer and the server, and cleans up.
===============================================================================
`);
  if (NO_ARMA) console.log('(--no-arma: start Arma yourself)\n');
  let launched = false;
  if (!NO_ARMA) {
    const child = spawn(arma.exe, armaArgs(), { cwd: arma.dir, detached: true, stdio: 'ignore' });
    child.unref();
    launched = true;
    console.log(`launched: ${cmd}\n`);
  }
  const stopAt = val('--duration', '') ? Date.now() + parseInt(val('--duration', '0'), 10) * 1000 + 5000 : Infinity;
  let peerCode = null;
  peerDone.then((c) => { peerCode = c; });
  let armaSeen = false;
  for (;;) {
    await sleep(2000);
    if (peerCode !== null) { console.log(`peer ended (code ${peerCode})`); break; }
    if (Date.now() > stopAt) break;
    if (launched) {
      const up = armaRunning();
      if (up) armaSeen = true;
      else if (armaSeen) { console.log('Arma exited'); break; }
    }
  }
  return peerCode && peerCode !== 0 ? 1 : 0;
}

main().then((c) => { cleanup(); process.exit(c); }, (e) => { console.error((e && e.stack) || e); cleanup(); process.exit(1); });
