'use strict';
// EEM server entry point: node server/src/index.ts [--port 8090] [--data ./data]
const { createServer }: {
  createServer(opts?: ServerOpts): { httpServer: import('http').Server };
} = require('./server.ts');
import type { ServerOpts } from './server.ts';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return def;
}

const port = parseInt(arg('--port', process.env.EEM_PORT || '8090') || '8090', 10);
const dataDir = arg('--data', process.env.EEM_DATA);
const adminToken = arg('--admin-token', process.env.EEM_ADMIN_TOKEN || '');

const { httpServer } = createServer({ port, dataDir, adminToken });
httpServer.listen(port, () => {
  console.log(`[EEM] listening on :${port} (ws + http fallback)`);
});
