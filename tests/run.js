'use strict';
// Minimal zero-dep test runner. Starts the real server on an ephemeral port,
// runs each *.test.js, writes tests/RESULTS.md.
const fs = require('fs');
const path = require('path');
const { createServer } = require('../server/src/server');

async function main() {
  // Fresh data dir per run: FileLog persistence must not leak between runs.
  const dataDir = path.join(__dirname, '.tmp-data');
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {}
  const { httpServer } = createServer({ dataDir });
  await new Promise((r) => httpServer.listen(0, r));
  const port = httpServer.address().port;
  console.log(`[EEM tests] server on :${port}`);

  const files = ['sync.test.js', 'echo_loop.test.js', 'reconnect.test.js', 'conflicts.test.js', 'snapshot.test.js', 'maintenance.test.js'];
  const results = [];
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
      results.push({ file: f, ok: false, msg: String(e && e.stack || e), ms: Date.now() - t0 });
      console.log(`FAIL ${f}: ${e && e.message}`);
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
