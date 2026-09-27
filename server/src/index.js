'use strict';
// EEM server entry point: node server/src/index.js [--port 8090] [--data ./data]
const { createServer } = require('./server');

function arg(name, def) {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return def;
}

const port = parseInt(arg('--port', process.env.EEM_PORT || '8090'), 10);
const dataDir = arg('--data', process.env.EEM_DATA || undefined);
const adminToken = arg('--admin-token', process.env.EEM_ADMIN_TOKEN || '');

const { httpServer } = createServer({ port, dataDir, adminToken });
httpServer.listen(port, () => {
  console.log(`[EEM] listening on :${port} (ws + http fallback)`);
});
