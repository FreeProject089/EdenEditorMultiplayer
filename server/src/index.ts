'use strict';
// EEM server entry point:
//   node server/src/index.ts [--port 8090] [--data DIR] [--admin-token T]
//   node server/src/index.ts --host        LAN/p2p: binds 0.0.0.0, token mandatory, prints addresses
//   node server/src/index.ts --bind ADDR   explicit bind (default 127.0.0.1; a non-loopback bind mints an admin token)
//   --require-password                     refuse session.create without a password
// --data defaults to a per-user directory (%LOCALAPPDATA%/EEM/server) so logs persist.
const { createServer }: {
  createServer(opts?: ServerOpts): { httpServer: import('http').Server };
} = require('./server.ts');
const lan: {
  parseLaunch(argv: string[], env: Record<string, string | undefined>, home: string): LaunchConfig;
  lanAddresses(): string[];
  shareAddresses(cfg: LaunchConfig, addrs: string[]): string[];
} = require('./lan.ts');
import type { ServerOpts } from './server.ts';
import type { LaunchConfig } from './types.ts';

const cfg = lan.parseLaunch(process.argv.slice(2), process.env, require('node:os').homedir());
const { httpServer } = createServer({ port: cfg.port, dataDir: cfg.dataDir, adminToken: cfg.adminToken, mode: cfg.mode, requirePassword: cfg.requirePassword });
httpServer.listen(cfg.port, cfg.bind, () => {
  console.log(`[EEM] listening on ${cfg.bind}:${cfg.port} mode=${cfg.mode} (ws + http fallback)`);
  console.log(`[EEM] data/log dir: ${cfg.dataDir}`);
  if (cfg.mode !== 'local') {
    for (const a of lan.shareAddresses(cfg, lan.lanAddresses())) console.log(`[EEM] share: ${a}`);
    console.log('[EEM] open the firewall for TCP ' + cfg.port + ' if players cannot connect');
    if (cfg.generatedToken) console.log(`[EEM] admin token (generated): ${cfg.adminToken}`);
  }
});
