'use strict';
// Server restart recovery: ops persist via JSONL, head restored, clients catch up.
// Spawns its own server on port 8093 (own data dir) so it can kill and restart it.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { serverCommand } = require('./server_target.ts') as { serverCommand(): { cmd: string; args: string[] } };
import type { MakeOpOpts } from './helpers.ts';
import type { Op, SimEdenLike } from './lib/types.ts';
const { SimEden, makeOp, newEntId, sleep }: {
  SimEden: new (clientId: string, sessionId: string) => SimEdenLike;
  makeOp(opts: MakeOpOpts): Op;
  newEntId(): string;
  sleep(ms: number): Promise<void>;
} = require('./helpers.ts');

const PORT = Number(process.env.EEM_TEST_PORT) || 8093;

// Resolve once something accepts connections on the port (or reject on timeout).
function waitListening(port: number, ms: number): Promise<void> {
  const net = require('node:net');
  const deadline = Date.now() + ms;
  return new Promise((resolve, reject) => {
    const attempt = (): void => {
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); resolve(); });
      s.once('error', () => {
        s.destroy();
        if (Date.now() > deadline) reject(new Error('server not listening on ' + port));
        else setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

function startServer(dataDir: string): import('child_process').ChildProcess {
  const cmd = serverCommand();
  return spawn(cmd.cmd, cmd.args.concat(['--port', String(PORT), '--data', dataDir]), {
    cwd: path.join(__dirname, '..'), stdio: 'ignore'
  });
}

async function main(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-restart-'));
  let srv = startServer(dataDir);
  await waitListening(PORT, 15000);

  const A = new SimEden('cli_A', 'sess_restart');
  await A.connect(PORT);
  const ent = newEntId();
  A.local(makeOp({ sessionId: 'sess_restart', entityId: ent, type: 'entity.create',
    payload: { kind: 'Object', class: 'B_Soldier_F', position: [1, 1, 0] } }));
  await A.waitForRevision(1, 5000);
  const headBefore = A.lastApplied;
  A.close();

  srv.kill();
  await sleep(1500);
  srv = startServer(dataDir);
  await waitListening(PORT, 15000);

  const B = new SimEden('cli_B', 'sess_restart');
  await B.connect(PORT, 0);
  await B.waitForRevision(headBefore, 8000);
  const rec = B.state.entities[ent];
  const ok = !!rec && !rec.deleted;
  console.log(ok ? 'RESTART-RECOVERY PASS' : 'RESTART-RECOVERY FAIL');
  B.close();
  srv.kill();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {}
  process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error('FAIL:', e.message); process.exit(1); });
