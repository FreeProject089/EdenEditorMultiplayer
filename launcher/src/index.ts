'use strict';
// EEM Launcher — zero-dependency HTTP server that serves the Arma-styled
// desktop UI and proxies the EEM session server's public HTTP API.
//
// The launcher owns NO collaboration state: it only talks to the EEM server
// over /v1/*. Everything it shows is fetched live, nothing is faked.
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn }: { spawn: typeof import('child_process').spawn } = require('child_process');
import type { IncomingMessage, ServerResponse } from 'http';

/** Launcher options (all fields optional; see env/CLI defaults). */
interface LauncherOpts {
  /** Port for the launcher UI itself. */
  port?: number;
  /** Base URL of the EEM session server to proxy, e.g. http://127.0.0.1:8090 */
  serverUrl?: string;
  /** Arma 3 executable used by the "launch" action. */
  armaPath?: string;
  /** Folder holding the built @EEM mod (next to the game). */
  modPath?: string;
  /** Admin token for privileged EEM server routes (close, join codes).
   *  Leave empty when the EEM server runs without one (dev default). */
  adminToken?: string;
}

const DEFAULT_ARMA = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma 3\\arma3_x64.exe';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

/** Minimal JSON call to the EEM server. `token` is sent as x-eem-admin. */
function callServer(base: string, method: string, route: string, body?: unknown, token?: string): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const u = new URL(route, base.endsWith('/') ? base : base + '/');
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(payload.length);
    }
    if (token) headers['x-eem-admin'] = token;
    const req = http.request({
      hostname: u.hostname,
      port: u.port || 80,
      path: u.pathname + u.search,
      method: method as import('http').OutgoingHttpHeaders extends never ? string : 'GET',
      headers
    }, (res: IncomingMessage) => {
      let raw = '';
      res.on('data', (c: Buffer) => { raw += c.toString('utf8'); });
      res.on('end', () => {
        let json: unknown = null;
        try { json = raw ? JSON.parse(raw) : null; } catch (_) { json = { error: 'bad-json-from-server', raw: raw.slice(0, 200) }; }
        resolve({ status: res.statusCode || 0, json });
      });
    });
    req.on('error', reject);
    req.setTimeout(8000, () => { req.destroy(new Error('eem-server-unreachable')); });
    if (payload) req.write(payload);
    req.end();
  });
}

/** Fully resolved launcher configuration (no optionals). */
interface LauncherConfig {
  serverUrl: string;
  armaPath: string;
  modPath: string;
  port: number;
  adminToken: string;
}

function createLauncher(opts?: LauncherOpts): {
  httpServer: import('http').Server;
  config: LauncherConfig;
} {
  const o = opts || {};
  const config: LauncherConfig = {
    serverUrl: o.serverUrl || arg('--server', process.env.EEM_SERVER || 'http://127.0.0.1:8090') || 'http://127.0.0.1:8090',
    armaPath: o.armaPath || arg('--arma', process.env.EEM_ARMA) || DEFAULT_ARMA,
    modPath: o.modPath || arg('--mod', process.env.EEM_MOD) || '@EEM',
    port: o.port !== undefined ? o.port : 8181,
    adminToken: o.adminToken !== undefined ? o.adminToken : (arg('--admin-token', process.env.EEM_ADMIN_TOKEN) || '')
  };

  function json(res: ServerResponse, status: number, obj: unknown): void {
    const body = JSON.stringify(obj);
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
  }

  function readBody(req: IncomingMessage): Promise<unknown> {
    return new Promise((resolve) => {
      let raw = '';
      req.on('data', (c: Buffer) => { raw += c.toString('utf8'); if (raw.length > 64 * 1024) req.destroy(); });
      req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (_) { resolve({}); } });
      req.on('error', () => resolve({}));
    });
  }

  const httpServer = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      const url = new URL(req.url || '/', 'http://localhost');
      const p = url.pathname;

      // ---- launcher API ----
      if (p === '/api/config' && req.method === 'GET') {
        json(res, 200, {
          serverUrl: config.serverUrl,
          armaPath: config.armaPath,
          modPath: config.modPath,
          adminTokenSet: !!config.adminToken,
          armaExists: fs.existsSync(config.armaPath)
        });
        return;
      }

      // Live session browser, proxied from the EEM server. The public list is
      // deliberately code-free; when an admin token is configured we also ask
      // the token-gated admin overview so join codes become visible.
      if (p === '/api/sessions' && req.method === 'GET') {
        let listed: { sessions?: Record<string, unknown>[] } | null = null;
        try {
          const r = await callServer(config.serverUrl, 'GET', '/v1/sessions');
          listed = r.json as { sessions?: Record<string, unknown>[] };
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
          return;
        }
        const sessions = (listed && listed.sessions) || [];
        let codes: Record<string, string> = {};
        let privileged = false;
        if (config.adminToken) {
          try {
            const ov = await callServer(config.serverUrl, 'GET', '/admin/api/overview', undefined, config.adminToken);
            const o = ov.json as { sessions?: { sessionId: string; code: string }[] };
            if (ov.status === 200 && o && Array.isArray(o.sessions)) {
              privileged = true;
              for (const s of o.sessions) if (s && s.sessionId && s.code) codes[s.sessionId] = s.code;
            }
          } catch (_) { /* codes simply stay hidden */ }
        }
        json(res, 200, { sessions, codes, privileged });
        return;
      }

      // Host flow: create a session, get its join code back.
      if (p === '/api/session' && req.method === 'POST') {
        const body = (await readBody(req)) as { sessionId?: unknown; settings?: unknown };
        const payload: Record<string, unknown> = {};
        if (typeof body.sessionId === 'string' && body.sessionId) payload.sessionId = body.sessionId.slice(0, 64);
        if (body.settings && typeof body.settings === 'object') payload.settings = body.settings;
        try {
          const r = await callServer(config.serverUrl, 'POST', '/v1/session', payload);
          json(res, r.status, r.json);
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // Close a session. There is deliberately no unauthenticated HTTP close on
      // the EEM server (that would be a DoS hole), so this proxies the
      // token-gated admin route and reports the server's real verdict.
      if (p === '/api/close' && req.method === 'POST') {
        const body = (await readBody(req)) as { sessionId?: unknown };
        const sid = typeof body.sessionId === 'string' ? body.sessionId : '';
        if (!sid) { json(res, 400, { error: 'missing-sessionId' }); return; }
        if (!config.adminToken) {
          json(res, 409, { error: 'no-admin-token', detail: 'set EEM_ADMIN_TOKEN (launcher) and --admin-token (server) to enable closing' });
          return;
        }
        try {
          const r = await callServer(config.serverUrl, 'POST', '/admin/api/close', { sessionId: sid }, config.adminToken);
          json(res, r.status, r.json);
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // Launch Arma 3 detached. The executable always comes from config — the
      // request can only choose arguments, never the binary — and the child is
      // spawned with an argv array (no shell), so nothing in `args` can be
      // interpreted as a command.
      if (p === '/api/launch' && req.method === 'POST') {
        const body = (await readBody(req)) as { args?: unknown };
        const argv = Array.isArray(body.args)
          ? body.args.filter((a): a is string => typeof a === 'string').slice(0, 24).map((a) => a.slice(0, 512))
          : [];
        if (!fs.existsSync(config.armaPath)) {
          json(res, 400, { error: 'arma-not-found', detail: config.armaPath });
          return;
        }
        try {
          const child = spawn(config.armaPath, argv, { detached: true, stdio: 'ignore', windowsHide: false });
          child.unref();
          json(res, 200, { ok: true, pid: child.pid || 0, argv });
        } catch (e) {
          json(res, 500, { error: 'spawn-failed', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      if (p === '/api/health' && req.method === 'GET') {
        try {
          const r = await callServer(config.serverUrl, 'GET', '/health');
          json(res, 200, { ok: r.status === 200, eem: r.json });
        } catch (e) {
          json(res, 200, { ok: false, detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // ---- installer -----------------------------------------------------
      // Detect what is installed, and where. Never mutates: a separate
      // /api/install (POST) does the writing, so a status poll is safe.
      if (p === '/api/install/status' && req.method === 'GET') {
        const inst = require('./install.ts');
        const arma = inst.findArma(o.armaPath && fs.existsSync(o.armaPath) ? path.dirname(o.armaPath) : undefined);
        const repoRoot = path.resolve(__dirname, '..', '..');
        const srcPbo = path.join(repoRoot, 'build', '@EEM', 'addons', 'eem.pbo');
        const st = arma.found ? inst.modStatus(arma.found, srcPbo) : { installed: false, outdated: false, installedAt: null };
        json(res, 200, {
          arma: arma.found,
          armaExe: arma.exe,
          steam: inst.findSteamViaRegistry(),
          probed: arma.candidates,
          mod: { name: '@EEM', ...st },
          sourcePbo: srcPbo,
          sourcePboExists: fs.existsSync(srcPbo),
          serverData: inst.serverDataDir()
        });
        return;
      }

      if (p === '/api/install' && req.method === 'POST') {
        const inst = require('./install.ts');
        const body = (await readBody(req)) as { action?: unknown; armaPath?: unknown; modName?: unknown };
        const action = typeof body.action === 'string' ? body.action : '';
        const root = typeof body.armaPath === 'string' && body.armaPath
          ? body.armaPath
          : (inst.findArma().found || '');
        const repoRoot = path.resolve(__dirname, '..', '..');
        const srcPbo = path.join(repoRoot, 'build', '@EEM', 'addons', 'eem.pbo');

        if (action === 'init-data') {
          json(res, 200, inst.initServerData());
          return;
        }
        if (action === 'uninstall') {
          if (!root) { json(res, 400, { error: 'arma-not-found' }); return; }
          json(res, 200, inst.uninstallMod(root, typeof body.modName === 'string' ? body.modName : undefined));
          return;
        }
        if (action === 'install-mod' || action === '') {
          if (!root) { json(res, 400, { error: 'arma-not-found', detail: 'pass armaPath, or set --arma' }); return; }
          const r = inst.installMod(root, srcPbo, typeof body.modName === 'string' ? body.modName : undefined);
          json(res, r.ok ? 200 : 500, r);
          return;
        }
        json(res, 400, { error: 'unknown-action', detail: action });
        return;
      }

      // ---- static UI ----
      // Only files that live in launcher/src/ui are servable; the path is
      // resolved and then re-checked against the ui root so '..' cannot escape.
      if (req.method === 'GET') {
        const uiRoot = path.join(__dirname, 'ui');
        const rel = p === '/' || p === '/index.html' ? 'index.html' : p.replace(/^\/+/, '');
        const file = path.resolve(uiRoot, rel);
        if (file.startsWith(path.resolve(uiRoot) + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
          const type = file.endsWith('.html') ? 'text/html; charset=utf-8'
            : file.endsWith('.css') ? 'text/css; charset=utf-8'
            : file.endsWith('.js') ? 'text/javascript; charset=utf-8'
            : 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
          res.end(fs.readFileSync(file, 'utf8'));
          return;
        }
      }

      json(res, 404, { error: 'not-found' });
    })();
  });

  return { httpServer, config };
}

// Standalone entry: node launcher/src/index.ts [--port 8181] [--server URL]
if (require.main === module) {
  const port = parseInt(arg('--port', process.env.EEM_LAUNCHER_PORT || '8181') || '8181', 10);
  const { httpServer, config } = createLauncher();
  httpServer.listen(port, () => {
    console.log(`[EEM launcher] UI      http://127.0.0.1:${port}`);
    console.log(`[EEM launcher] server  ${config.serverUrl}`);
    console.log(`[EEM launcher] admin   ${config.adminToken ? 'token set' : 'no token (close disabled)'}`);
    console.log(`[EEM launcher] arma    ${config.armaPath}${fs.existsSync(config.armaPath) ? '' : '  (NOT FOUND)'}`);
  });
}

module.exports = { createLauncher };
