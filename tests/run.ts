'use strict';
// Minimal zero-dep test runner. Starts the real server on an ephemeral port,
// runs each *.test.ts, writes tests/RESULTS.md.
const fs = require('fs');
// Module boundary: without an import statement tsc treats this file as a global
// script and its `const fs` collides with the other test files.
import type { Stats } from 'fs';
const path = require('path');
const { createServer }: {
  createServer(opts?: { port?: number; dataDir?: string; adminToken?: string }): { httpServer: import('http').Server };
} = require('../server/src/server.ts');

async function main() {
  // Fresh data dir per run: FileLog persistence must not leak between runs.
  const dataDir = path.join(__dirname, '.tmp-data');
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {}
  const { httpServer } = createServer({ dataDir });
  await new Promise<void>((r) => httpServer.listen(0, () => r()));
  const addr = httpServer.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  console.log(`[EEM tests] server on :${port}`);

  const files = ['sync.test.ts', 'echo_loop.test.ts', 'reconnect.test.ts', 'conflicts.test.ts', 'snapshot.test.ts', 'maintenance.test.ts', 'lobby.test.ts', 'admin.test.ts', 'launcher.test.ts', 'install.test.ts', 'armamods.test.ts', 'pair_harness.test.ts', 'chaos.test.ts', 'gitops.test.ts', 'stress.test.ts'];
  const results: { file: string; ok: boolean; msg: string; ms: number }[] = [];
  let failed = 0;
  for (const f of files) {
    const mod = require(path.join(__dirname, f));
    const t0 = Date.now();
    try {
      const msg = await mod.test(port);
      results.push({ file: f, ok: true, msg, ms: Date.now() - t0 });
      console.log(`PASS ${f}: ${msg}`);
    } catch (e) {
      failed += 1;
      results.push({ file: f, ok: false, msg: String(e instanceof Error ? e.stack || e.message : e), ms: Date.now() - t0 });
      console.log(`FAIL ${f}: ${e instanceof Error ? e.message : e}`);
    }
  }

  // restart.test.ts is self-contained (spawns its own server on :8093 so it
  // can kill it) — run it as a child process and record the outcome.
  {
    const t0 = Date.now();
    const code = await new Promise<number>((resolve) => {
      const child = require('child_process').spawn(
        process.execPath, [path.join(__dirname, 'restart.test.ts')],
        { stdio: 'inherit' }
      );
      child.on('error', () => resolve(2));
      child.on('close', (c: number) => resolve(c));
    });
    if (code === 0) {
      results.push({ file: 'restart.test.ts', ok: true, msg: 'restart recovery OK', ms: Date.now() - t0 });
      console.log('PASS restart.test.ts: restart recovery OK');
    } else {
      failed += 1;
      results.push({ file: 'restart.test.ts', ok: false, msg: `child exit code ${code}`, ms: Date.now() - t0 });
      console.log(`FAIL restart.test.ts: child exit code ${code}`);
    }
  }

  const lines = [
    '# EEM Test Results (generated)',
    '',
    `Date (UTC): ${new Date().toISOString()}`,
    `Server: real server/src over real WebSockets, port ${port}`,
    `SQF status: UNVERIFIED — requires Arma 3 Eden runtime test (see tests/eden_manual/EDEN_MANUAL_TESTS.md)`,
    '',
    ...results.map((r) => `- [${r.ok ? 'PASS' : 'FAIL'}] ${r.file} (${r.ms} ms): ${r.ok ? r.msg : ''}`),
  ];
  if (failed) {
    lines.push('', '## Failures', '');
    for (const r of results.filter((r) => !r.ok)) lines.push(`### ${r.file}`, '```', r.msg, '```');
  }
  lines.push('', failed ? `RESULT: ${failed} failing` : 'RESULT: all protocol-level tests pass');
  fs.writeFileSync(path.join(__dirname, 'RESULTS.md'), lines.join('\n'), 'utf8');

  httpServer.close();
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(2); });
