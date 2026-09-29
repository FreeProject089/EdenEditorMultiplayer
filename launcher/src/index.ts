'use strict';
// EEM Launcher — zero-dependency HTTP server that serves the Arma-styled
// desktop UI and proxies the EEM session server's public HTTP API.
//
// The launcher owns NO collaboration state: it only talks to the EEM server
// over /v1/*. Everything it shows is fetched live, nothing is faked.
const http = require('http');
  const path = require('path');
  // The launcher's own log. Required, not imported, because this file is
  // executed directly by Node with type stripping (AGENTS section 3).
  const log = require('./logging.ts');
const fs = require('fs');
const { spawn }: { spawn: typeof import('child_process').spawn } = require('child_process');
const mods: {
  describe(dataDir: string, armaDir: string, eemFolder: string): unknown;
  readState(dataDir: string): LauncherModState;
  writeState(dataDir: string, st: { mods: unknown[]; extraArgs: string[] }): { ok: boolean; error?: string };
  mergeDiscovered(st: LauncherModState, d: unknown[]): LauncherModState;
  entriesFromPreset(mods: unknown[]): unknown[];
  exportPreset(mods: unknown[]): string;
  preset(content: string): { ok: boolean; mods: unknown[]; reason?: string; modCount?: number };
  saveSet(
    st: { mods: unknown[]; extraArgs: string[]; activationSets?: { name: string; keys: string[]; updatedAt: number }[] },
    name: unknown,
    keys: unknown
  ): { ok: true; sets: { name: string; keys: string[]; updatedAt: number }[] } | { ok: false; error: string };
  applySet(
    st: { mods: { enabled: boolean; workshopId?: string; folder?: string; name?: string }[] },
    name: unknown
  ): { ok: true; enabled: string[] } | { ok: false; error: string };
} = require('./mods.ts');
import type { IncomingMessage, ServerResponse } from 'http';

/** Shape the launcher keeps for each known mod. */
interface LauncherMod {
  folder: string;
  name: string;
  workshopId: string;
  source: string;
  enabled: boolean;
}
interface LauncherModState {
  v: 1;
  updatedAt: number;
  mods: LauncherMod[];
  extraArgs: string[];
}

/** Launcher build version, independent from the addon and the server versions. */
const LAUNCHER_VERSION = '0.3.0';

/** Directory holding arma3_x64.exe, derived from the configured path when it
 *  exists, else probed via the installer. Never writes to the game folder. */
function armaDirFor(config: LauncherConfig): string {
  if (fs.existsSync(config.armaPath)) return path.dirname(config.armaPath);
  try {
    const inst = require('./install.ts');
    const found: { found: string } = inst.findArma();
    if (found && found.found) return found.found;
  } catch (_) { /* fall through */ }
  return path.dirname(config.armaPath);
}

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
        // The server answers with `lobbies` (the discovery projection: public
        // only, no join codes). This launcher keeps its own `sessions` key so
        // the UI contract is unchanged, and adds the fields the new mod/session
        // UI needs.
        let listed: { lobbies?: Record<string, unknown>[]; sessions?: Record<string, unknown>[] } | null = null;
        try {
          const r = await callServer(config.serverUrl, 'GET', '/v1/sessions');
          listed = r.json as { lobbies?: Record<string, unknown>[]; sessions?: Record<string, unknown>[] };
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
          return;
        }
        // Tolerate either shape: a server older than the discovery change
        // answers `sessions`, this one answers `lobbies`.
        const sessions = (listed && (listed.lobbies || listed.sessions)) || [];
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

      // Server -> launcher events, polled. The Eden dialog cannot open a browser
      // itself, so it asks the server, and the server tells us. Opened in the
      // OS default browser, which is the only place the HTML lives.
      if (p === '/api/ui' && req.method === 'GET') {
        const since = String(url.searchParams.get('since') || '0').replace(/\D/g, '').slice(0, 12) || '0';
        try {
          const r = await callServer(config.serverUrl, 'GET', `/v1/ui?since=${since}`);
          const body = (r.json || {}) as { events?: { seq: number; view: string; sessionId: string }[] };
          const events = Array.isArray(body.events) ? body.events : [];
          let opened = 0;
          for (const ev of events) {
            // Only one browser per poll: two clicks in a row should not stack two
            // windows on top of each other.
            if (opened > 0) break;
            opened++;
            const view = /^[a-z0-9_-]{1,24}$/.test(ev.view) ? ev.view : 'git';
            const url2 = `http://127.0.0.1:${config.port || 4871}/#${view}`;
            try {
              const c = spawn('cmd.exe', ['/c', 'start', '', url2], { detached: true, stdio: 'ignore', windowsHide: true });
              c.unref();
            } catch (e) { /* the event is still acknowledged; the URL is in the reply */ }
          }
          json(res, 200, { events, opened, url: `http://127.0.0.1:${config.port || 4871}/` });
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // Put a connected Eden client into a session. The browser decides, the
      // game obeys: the client is already on the wire in listen mode, and this
      // is what tells the server to send it the join. Same convention as the
      // rest of the admin proxy - no token, because a launcher with no admin
      // token already reaches /admin/api/*.
      if (p === '/api/client/join' && req.method === 'POST') {
        const body = (await readBody(req)) as { clientId?: unknown; code?: unknown; sessionId?: unknown };
        const payload: Record<string, unknown> = {};
        if (typeof body.clientId === 'string' && body.clientId) payload.clientId = body.clientId.slice(0, 64);
        if (typeof body.code === 'string' && body.code) payload.code = body.code.trim().slice(0, 16);
        if (typeof body.sessionId === 'string' && body.sessionId) payload.sessionId = body.sessionId.slice(0, 64);
        if (!payload.clientId) { json(res, 400, { error: 'clientId-required' }); return; }
        const qs = config.adminToken ? '?token=' + encodeURIComponent(config.adminToken) : '';
        try {
          const r = await callServer(config.serverUrl, 'POST', '/v1/client/join' + qs, payload);
          json(res, r.status, r.json);
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // Connected Eden clients, and which of them are still listening for a
      // session. The listening ones are the ones you can place.
      if (p === '/api/clients' && req.method === 'GET') {
        if (!config.adminToken) { json(res, 403, { error: 'admin-token-required' }); return; }
        try {
          const r = await callServer(config.serverUrl, 'GET', '/admin/api/clients', undefined, config.adminToken);
          json(res, r.status, r.json);
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // The activity feed and the presence list, same relay as everything else.
      if ((p === '/api/activity' || p === '/api/presence') && req.method === 'GET') {
        const sid = String(url.searchParams.get('sessionId') || '').slice(0, 64);
        if (!sid) { json(res, 400, { error: 'sessionId-required' }); return; }
        if (!config.adminToken) { json(res, 403, { error: 'admin-token-required' }); return; }
        const limit = String(url.searchParams.get('limit') || '80').replace(/\D/g, '').slice(0, 4) || '80';
        try {
          const r = await callServer(
            config.serverUrl, 'GET',
            `${p === '/api/activity' ? '/admin/api/activity' : '/admin/api/presence'}?sessionId=${encodeURIComponent(sid)}&limit=${limit}`,
            undefined, config.adminToken
          );
          json(res, r.status, r.json);
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // Branches and snapshots for a session, for the Git view.
      //
      // Proxied like everything else rather than reimplemented: the launcher
      // holds no mission state, it only relays. A second source of truth here
      // would be a second source of wrong answers.
      if (p === '/api/git' && req.method === 'GET') {
        const sid = String(url.searchParams.get('sessionId') || '').slice(0, 64);
        if (!sid) { json(res, 400, { error: 'sessionId-required' }); return; }
        if (!config.adminToken) { json(res, 403, { error: 'admin-token-required' }); return; }
        try {
          const r = await callServer(
            config.serverUrl, 'GET',
            `/admin/api/git?sessionId=${encodeURIComponent(sid)}`,
            undefined, config.adminToken
          );
          json(res, r.status, r.json);
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // Join, which is not the same thing as create.
      //
      // Both used to post to /api/session, which proxies /v1/session and that
      // endpoint only creates. Joining by code therefore made a brand new empty
      // session, and joining a lobby from the list answered `session-exists` -
      // two broken paths that read like flaky networking. They now have their
      // own route, so the two verbs cannot be confused again.
      if (p === '/api/join' && req.method === 'POST') {
        const body = (await readBody(req)) as { code?: unknown; sessionId?: unknown; password?: unknown };
        const payload: Record<string, unknown> = {};
        if (typeof body.code === 'string' && body.code) payload.code = body.code.trim().slice(0, 16);
        if (typeof body.sessionId === 'string' && body.sessionId) payload.sessionId = body.sessionId.slice(0, 64);
        if (typeof body.password === 'string') payload.password = body.password;
        try {
          const r = await callServer(config.serverUrl, 'POST', '/v1/join', payload);
          json(res, r.status, r.json);
        } catch (e) {
          json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
        }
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

      // ---- version -------------------------------------------------------
      // Client and server versions side by side. The launcher cannot know the
      // SERVER version without asking, and a mismatch is the first thing to
      // check in a bug report, so it is fetched live rather than guessed.
      if (p === '/api/version' && req.method === 'GET') {
        let server: unknown = null;
        let reachable = false;
        try {
          const r = await callServer(config.serverUrl, 'GET', '/v1/version');
          if (r.status === 200) { server = r.json; reachable = true; }
        } catch (_) { /* reported as not reachable */ }
        json(res, 200, { launcher: LAUNCHER_VERSION, server, reachable });
        return;
      }

      // ---- mods ----------------------------------------------------------
      // Everything the mods page needs: local @folders, the persisted
      // enabled-set, and the exact -mod= value that would be used.
      if (p === '/api/mods' && req.method === 'GET') {
        const inst = require('./install.ts');
        const armaDir = armaDirFor(config);
        json(res, 200, mods.describe(inst.serverDataDir(), armaDir, config.modPath));
        return;
      }

      // Toggle one mod, or replace the whole set from a preset.
      if (p === '/api/mods' && req.method === 'POST') {
        const inst = require('./install.ts');
        const dataDir = inst.serverDataDir();
        const body = (await readBody(req)) as {
              preset?: unknown; enable?: unknown; all?: unknown; extraArgs?: unknown;
              key?: unknown; invert?: unknown; saveSet?: unknown; applySet?: unknown; keys?: unknown;
        };
        let st = mods.readState(dataDir);

        if (typeof body.preset === 'string' && body.preset) {
          // Identify by CONTENT, never by file name: the user must be able to
          // drop any export from the Arma launcher, whatever it is called.
          const parsed = mods.preset(body.preset);
          if (!parsed.ok) { json(res, 400, parsed); return; }
          const merged = mods.mergeDiscovered(st, mods.entriesFromPreset(parsed.mods));
          const w = mods.writeState(dataDir, merged);
          if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
          json(res, 200, { ok: true, imported: parsed.mods.length, mods: merged.mods });
          return;
        }

        if (Array.isArray(body.extraArgs)) {
          st.extraArgs = body.extraArgs
            .filter((a: unknown): a is string => typeof a === 'string')
            .map((a: string) => a.trim().slice(0, 64))
            .filter((a: string) => a.length > 0 && !/[;&|`$><]/.test(a))
            .slice(0, 16);
        }
        if (typeof body.all === 'boolean') {
          st.mods = st.mods.map((m) => ({ ...m, enabled: body.all as boolean }));
        } else if (typeof body.key === 'string' && body.key) {
          // Single-mod toggle. The key is matched on workshop id first, then
          // folder, then name, so the UI does not have to know which
          // identifier a given mod happens to have.
          const want = body.enable === true;
          const key = body.key;
          let hits = 0;
          st.mods = st.mods.map((m) => {
            const match = (m.workshopId && m.workshopId === key) ||
              (m.folder && m.folder.toLowerCase() === key.toLowerCase()) ||
              (m.name && m.name === key);
            if (match) { hits += 1; return { ...m, enabled: want }; }
            return m;
          });
          if (hits === 0) { json(res, 404, { error: 'no-such-mod', detail: key }); return; }
        } else if (typeof body.enable === 'boolean') {
          const want = body.enable;
          for (const m of st.mods) m.enabled = want;
        } else if (body.invert === true) {
          // Flip every flag. The practical use is "start from what I have, then
          // swap the half I do not want", which is one click instead of a
          // re-tick of forty checkboxes.
          for (const m of st.mods) m.enabled = !m.enabled;
        } else if (body.saveSet !== undefined || body.applySet !== undefined) {
          // Named activation sets. Separate from the Arma preset above: this
          // stores WHICH mods you use, the preset stores the mods Arma needs.
          if (body.applySet !== undefined) {
            const applied = mods.applySet(st, body.applySet);
            if (!applied.ok) { json(res, 404, { error: 'no-such-set', detail: applied.error }); return; }
            const w = mods.writeState(dataDir, st);
            if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
            json(res, 200, { ok: true, applied: body.applySet, enabledCount: applied.enabled.length, mods: st.mods });
            return;
          }
          const cur = st.mods
            .filter((m: { enabled: boolean }) => m.enabled)
            .map((m: { workshopId: string; folder: string; name: string }) => m.workshopId || m.folder || m.name);
          const saved = mods.saveSet(st, body.saveSet, Array.isArray(body.keys) ? body.keys : cur);
          if (!saved.ok) { json(res, 400, { error: 'bad-set-name', detail: saved.error }); return; }
          const w = mods.writeState(dataDir, st);
          if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
          json(res, 200, { ok: true, name: body.saveSet, size: (saved.sets[0] || { keys: [] }).keys.length, sets: saved.sets });
          return;
        }
        const w = mods.writeState(dataDir, st);
        if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
        json(res, 200, { ok: true, mods: st.mods, extraArgs: st.extraArgs });
        return;
      }

      // Download an Arma-launcher-compatible preset of the current set. The
      // user drags this onto the Arma launcher to import it; we do not try to
      // write into the launcher's undocumented binary store.
      if (p === '/api/mods/preset' && req.method === 'GET') {
        const inst = require('./install.ts');
        const st = mods.readState(inst.serverDataDir());
        const chosen = st.mods.filter((m: { enabled: boolean }) => m.enabled);
        const html = mods.exportPreset(chosen);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          // The file name is advisory for the user; identification is by content.
          'Content-Disposition': 'attachment; filename="eem-preset.html"',
          'Cache-Control': 'no-store'
        });
        res.end(html);
        return;
      }

      // ---- diagnostics ----------------------------------------------------
      // Where every log is, in one answer. Read-only: this stats files and
      // returns bounded tails, and the panel it feeds is the answer to "where
      // does the log save".
      if (p === '/api/diagnostics' && req.method === 'GET') {
        const di = require('./diagnostics.ts');
        const inst2 = require('./install.ts');
        const only = url.searchParams.get('log');
        if (typeof only === 'string' && only) {
          const t = di.readOne(only, inst2.serverDataDir());
          json(res, t && t.error ? 404 : 200, t);
          return;
        }
        json(res, 200, di.collect({
          dataDir: inst2.serverDataDir(),
          armaDir: config.armaPath ? path.dirname(config.armaPath) : '',
          serverUrl: config.serverUrl
        }));
        return;
      }

      // Download any log, for pasting into a bug report. Only the four known
      // names, only whole files, and the filename is ours rather than the
      // request's, so nothing here can be steered at an arbitrary path.
      if (p === '/api/diagnostics/download' && req.method === 'GET') {
        const di = require('./diagnostics.ts');
        const inst3 = require('./install.ts');
        const which = String(url.searchParams.get('log') || 'launcher');
        const info = di.collect({
          dataDir: inst3.serverDataDir(),
          armaDir: '',
          serverUrl: config.serverUrl
        });
        let file = '';
        let name = 'eem-log.txt';
        if (which === 'launcher') { file = info.launcherLog; name = 'eem-launcher.log'; }
        else if (which === 'server') { file = String(info.files[1] ? info.files[1].path : ''); name = 'eem-server.log'; }
        else if (which === 'rpt') { file = String(info.armaRptNewest || ''); name = 'arma-report.rpt'; }
        if (!file || !fs.existsSync(file)) {
          json(res, 404, { error: 'no-such-log', detail: which });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': `attachment; filename="${name}"`,
          'Cache-Control': 'no-store'
        });
        res.end(fs.readFileSync(file, 'utf8'));
        return;
      }

      // Open one of the two KNOWN folders in the file manager.
      //
      // The browser cannot do this and the launcher must not become "open
      // anything on disk": the request chooses between two names that are
      // resolved here, and neither is a path.
      if (p === '/api/diagnostics/open' && req.method === 'POST') {
        const di = require('./diagnostics.ts');
        const inst4 = require('./install.ts');
        const body = (await readBody(req)) as { which?: unknown };
        const which = body.which === 'rpt' ? 'rpt' : 'data';
        const dir = which === 'rpt'
          ? (di.armaRpt() || {}).dir
          : inst4.serverDataDir();
        if (!dir || !fs.existsSync(dir)) {
          json(res, 404, { error: 'no-such-folder', detail: which });
          return;
        }
        try {
          // Explorer.exe with the path as its own argv entry: no shell, so
          // nothing in `dir` can be interpreted as a command.
          spawn('explorer.exe', [String(dir)], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
          log.info('diagnostics.folder_opened', { which, dir });
          json(res, 200, { ok: true, dir });
        } catch (e) {
          json(res, 500, { error: 'open-failed', detail: e instanceof Error ? e.message : String(e) });
        }
        return;
      }

      // ---- docs ----------------------------------------------------------
      // The launcher and the Eden menu both need a way to reach the
      // documentation. Served from the repo so it works offline.
      if (p === '/api/docs' && req.method === 'GET') {
        const repoRoot = path.resolve(__dirname, '..', '..');
        const docsDir = path.join(repoRoot, 'docs');
        const only = typeof url.searchParams.get('doc') === 'string' ? url.searchParams.get('doc') as string : '';
        if (only) {
          const target = path.resolve(docsDir, only.endsWith('.md') ? only : `${only}.md`);
          if (!target.startsWith(path.resolve(docsDir) + path.sep) || !fs.existsSync(target)) {
            json(res, 404, { error: 'no-such-doc', detail: only });
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(fs.readFileSync(target, 'utf8'));
          return;
        }
        let names: string[] = [];
        try {
          names = fs.readdirSync(docsDir).filter((f: string) => f.endsWith('.md')).sort();
        } catch (_) { names = []; }
        json(res, 200, { docs: names });
        return;
      }

      if (p === '/api/docs/open' && req.method === 'POST') {
        // Open a doc in the OS default viewer. Path is resolved inside docs/ and
        // re-checked, so this cannot be turned into "open any file".
        const inst = require('./install.ts');
        const body = (await readBody(req)) as { doc?: unknown };
        const name = typeof body.doc === 'string' ? body.doc : '';
        const repoRoot = path.resolve(__dirname, '..', '..');
        const docsDir = path.join(repoRoot, 'docs');
        const target = path.resolve(docsDir, name.endsWith('.md') ? name : `${name}.md`);
        if (!name || !target.startsWith(path.resolve(docsDir) + path.sep) || !fs.existsSync(target)) {
          json(res, 404, { error: 'no-such-doc', detail: name });
          return;
        }
        try {
          const c = spawn('cmd.exe', ['/c', 'start', '', target], { detached: true, stdio: 'ignore', windowsHide: true });
          c.unref();
          json(res, 200, { ok: true, doc: path.basename(target) });
        } catch (e) {
          json(res, 500, { error: 'open-failed', detail: e instanceof Error ? e.message : String(e) });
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
    // Logging comes first, before anything that can fail. A launcher whose log
    // is initialised after the first route is served has already lost the record
    // of whatever went wrong while starting up.
    const inst = require('./install.ts');
    log.init(inst.serverDataDir());
    log.installCrashHandlers();
    const { httpServer, config } = createLauncher();
    httpServer.listen(port, () => {
      // Through the logger, not console.log: a launcher window that is closed
      // takes stdout with it, and the whole point is being able to read what
      // happened after the fact.
      log.info('launcher.listening', {
        ui: `http://127.0.0.1:${port}`,
        server: config.serverUrl,
        // Whether a token exists is worth recording; the token itself never is.
        // The key is adminTokenState and not adminToken on purpose: the redactor
        // matches on the KEY NAME, so a field called adminToken had its perfectly
        // safe "set"/"absent" value replaced with [redacted], losing the only part
        // that was informative.
        adminTokenState: config.adminToken ? 'set' : 'absent',
        arma: config.armaPath,
        armaFound: fs.existsSync(config.armaPath),
        dataDir: log.dir() || null,
        logFile: log.filePath() || null
      });
      // Still on stdout, because a launcher started from a terminal is usually
      // being watched in one, and hiding the URL would be unhelpful.
      console.log(`[EEM launcher] UI      http://127.0.0.1:${port}`);
      console.log(`[EEM launcher] server  ${config.serverUrl}`);
      console.log(`[EEM launcher] admin   ${config.adminToken ? 'token set' : 'no token (close disabled)'}`);
      console.log(`[EEM launcher] arma    ${config.armaPath}${fs.existsSync(config.armaPath) ? '' : '  (NOT FOUND)'}`);
      console.log(`[EEM launcher] log     ${log.filePath() || '(console only)'}`);
    });
}

module.exports = { createLauncher };
