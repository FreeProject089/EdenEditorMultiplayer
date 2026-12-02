'use strict';
// EEM Launcher: zero-dependency HTTP server that serves the desktop UI and
// proxies the EEM session server's HTTP API. It owns no collaboration state.
//
// Security model (read before adding a route): the launcher can delete folders,
// write into the game directory and start Arma. It listens on loopback only, but
// a page on any origin can still aim requests at 127.0.0.1, so every request is
// checked, in this order:
//
//   1. Host header must be localhost / 127.0.0.1 / [::1] on the port we are
//      really bound to. This is what defeats DNS rebinding: a rebound name
//      arrives with its own name in Host.
//   2. /api/* refuses Sec-Fetch-Site: cross-site.
//   3. Every non-GET must have a same-site Origin (when one is sent), a JSON
//      Content-Type (so a plain <form> or a text/plain fetch cannot reach it
//      without a CORS preflight, which we never grant) and the per-process CSRF
//      token in `x-eem-csrf`. The token is injected into index.html when it is
//      served and is unreadable cross-origin.
//   4. Paths are NEVER taken from a request. The Arma folder, the mod folders
//      and the docs root are resolved here. A request may name a mod, and only
//      as a validated @Folder that sits directly under the resolved Arma dir.
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
// The launcher's own log. Required, not imported, because this file is
// executed directly by Node with type stripping (AGENTS section 3).
const log = require('./logging.ts');
const winfw: { check(port: number, exe: string): Promise<'allowed' | 'blocked' | 'absent' | 'unknown'>; openUi(): boolean } = require('./winfw.ts');
const tunnelMod: { create(o: Record<string, unknown>): { status(): Promise<Record<string, unknown>>; startDownload(): { ok: boolean; error?: string }; start(port: number): Promise<{ ok: boolean; error?: string; detail?: string }>; stop(): boolean; isRunning(): boolean } } = require('./tunnel.ts');
const fs = require('fs');
// Steam first: Steam roots, the Workshop copy of EEM, and the Steam launch (launcher/src/steam.ts).
const steamMod: {
  workshopId(env?: Record<string, string | undefined>): string; workshopUrl(id: string): string; steamRootsFromRegistry(): string[]; steamExe(roots: string[]): string; steamArma(roots: string[]): string;
  chooseEem(o: { steamRoots: string[]; armaDir: string; eemFolder: string; bundledPbo: string; id?: string; prefer?: string }): EemChoice;
  steamRunning(): boolean; launchPlan(o: { mode: string; steamExe: string; second: boolean; blocked: boolean; foreign?: boolean }): { via: 'steam' | 'direct'; why: string }; steamArgs(argv: string[]): string[];
} = require('./steam.ts');
type EemCopyInfo = { kind: 'workshop' | 'local' | 'bundled'; dir: string; pbo: string; hasDll: boolean; version: string; hash: string; signed: boolean };
type EemChoice = { chosen: EemCopyInfo | null; reason: string; copies: EemCopyInfo[]; mismatch: string };
type ModViewT = { kind: string; dir: string; version: string; installed: boolean; outdated: boolean; newer: { version: string; source: string; path: string } | null; differs: boolean; unused: { dir: string; version: string } | null };
const verMod: {
  cmpVersion(a: unknown, b: unknown): number | null; isNewer(a: unknown, b: unknown): boolean;
  modView(o: { choice: EemChoice | null; local: { installed: boolean; outdated: boolean; pboInstalled: boolean; extensionInstalled: boolean; extensionOutdated: boolean }; localDir: string; localVersion: string; buildPbo: string; buildVersion: string }): ModViewT;
} = require('./versions.ts');
type HostingT = {
  v: 1; owner: 'app' | 'game' | ''; pid: number;
  server: { state: 'stopped' | 'starting' | 'running'; port: number; lanAddrs: string[]; tokenFile: string };
  tunnel: { state: 'stopped' | 'starting' | 'up' | 'failed'; url: string; error: string };
  shared: { url: string }; mode: 'lan' | 'tunnel' | 'shared' | ''; session: { id: string; code: string; title: string }; updatedAt: number;
};
const hostingMod: {
  create(o: { dir: string; alive?: (pid: number) => boolean; answers?: (port: number) => Promise<boolean> }): {
    file: string; read(): HostingT; live(): Promise<HostingT & { stale: boolean }>; update(fn: (h: HostingT) => void): HostingT; invite(h?: HostingT): string[];
  };
  invite(h: HostingT): string[]; cleanWsUrl(x: unknown): string;
} = require('./hosting.ts');
const { spawn }: { spawn: typeof import('child_process').spawn } = require('child_process');
const mods: {
  describe(dataDir: string, armaDir: string, eemFolder: string, more?: { steamRoots?: string[]; launcherDir?: string | null }): {
    localMods: { folder: string; name?: string }[]; discovered: { folder: string; name: string; workshopId: string }[]; mods: { folder: string; enabled: boolean }[]; modArg: string; onCommandLine: number; extraArgs: string[];
  };
  readState(dataDir: string): LauncherModState;
  scanTerrains(armaDir: string): { world: string; label: string; source: 'official' | 'mod'; mod: string; dlc: string }[];
  writeState(dataDir: string, st: { mods: unknown[]; extraArgs: string[] }): { ok: boolean; error?: string };
  mergeDiscovered(st: LauncherModState, d: unknown[]): LauncherModState;
  asEntry(d: unknown): unknown;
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
  deleteSet(
    st: { mods: unknown[]; extraArgs: string[]; activationSets?: { name: string; keys: string[]; updatedAt: number }[] },
    name: unknown
  ): { ok: true; sets: { name: string; keys: string[]; updatedAt: number }[] } | { ok: false; error: string };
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
const LAUNCHER_VERSION = '0.6.0';
/** Changes on every process start: a page whose build differs from the process serving it reloads. */
const UI_BUILD = LAUNCHER_VERSION + '-' + Date.now().toString(36);

/** Minimal shape of a spawned child, so tests can inject a recorder. */
interface ChildLike { pid?: number; unref(): void; kill?(): unknown; on?(ev: string, fn: (...a: unknown[]) => void): unknown; exitCode?: number | null }
type SpawnFn = (cmd: string, args: string[], opts: Record<string, unknown>) => ChildLike;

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
  /** Where the launcher keeps its state (mods, settings). Defaults to the EEM data dir. */
  dataDir?: string;
  /** The per-user EEM folder that holds admin.token and .env (default %LOCALAPPDATA%/EEM, ~/.config/eem). */
  adminTokenDir?: string;
  /** Puts text on the clipboard. Tests inject a recorder; production uses clip / pbcopy / xclip. */
  copyText?: (text: string) => boolean;
  /** Where "Report a problem" writes its zip. Default %LOCALAPPDATA%\EEM
eports. */
  reportsDir?: string;
  /** Where the crash marker lives. Default %LOCALAPPDATA%\EEM. */
  eemHome?: string;
  /** Process spawner. Tests inject a recorder; production uses child_process. */
  spawn?: SpawnFn;
  /** Opens a URL in the default browser. Tests inject a recorder. */
  openUrl?: (url: string) => void;
  /** Opens a file or folder in the OS shell. Tests inject a recorder. */
  openPath?: (target: string) => void;
  /** How often the Eden-button poll asks the server, ms. Default 1000. */
  uiPollMs?: number;
  /** Where mods are read from besides the game folder. Tests pass
   *  { launcherDir: null } so the real BI launcher is never read. */
  modSources?: { steamRoots?: string[]; launcherDir?: string | null };
  /** Where Arma writes its RPT files. Tests pass null to skip the real one. */
  rptDir?: string | null;
  /** Every Arma 3 install on the PC. Tests inject fake ones; production scans the drives. */
  armaInstalls?: () => { path: string; drive: string; version: string | null; steamMain: boolean; source: string }[];
  /** Read-only look at the Windows Firewall rules for the server program. Tests inject; production reads the rule store with reg.exe (see winfw.ts). */
  firewallCheck?: (port: number, exe: string) => Promise<'allowed' | 'blocked' | 'absent' | 'unknown'>;
  /** Opens Windows' own "Allow an app through Windows Firewall" page. Tests inject; production starts control.exe. */
  openFirewallUi?: () => boolean;
  /** cloudflared tunnel: tests inject a pin, a fake downloader and a stub process; production uses the real ones. */
  tunnel?: { pin?: { version: string; url: string; sha256: string; approxSizeMB: number } | null; toolsDir?: string; extraDirs?: string[]; download?: (url: string, dest: string, maxBytes: number, onBytes: (n: number) => void) => Promise<void>; spawn?: SpawnFn; platform?: string; startTimeoutMs?: number };
  /** Where the desktop shortcut goes (tests inject a temp folder and so also enable the route from source). */
  desktopDir?: string;
  /** How long the start-up check waits for the server to answer /health, ms. Default 10000. */
  startupMs?: number;
  /** Is arma3_x64.exe already running? Tests inject; production asks the OS. */
  isArmaRunning?: () => boolean;
  /** How often the "Arma closed" watch looks at the game, ms (0 = never). Default 3000. */
  armaWatchMs?: number;
  /** Folder of hosting.json (one server per PC, shared with the game). Default %LOCALAPPDATA%\EEM; tests use a temp dir. */
  hostingDir?: string;
  /** Is this pid alive? Tests inject (a stale hosting.json names a dead pid). */
  isPidAlive?: (pid: number) => boolean;
  /** Can this app bind the port? Tests inject (a foreign process holding it). Production tries to listen. */
  portFree?: (port: number) => Promise<boolean>;
  /** Network interfaces for the "address to share" list. Tests inject. */
  netInterfaces?: () => Record<string, { address: string; family: string | number; internal: boolean }[] | undefined>;
  /** How long to wait for the managed LAN server to answer /health, ms. */
  lanReadyMs?: number;
  /** Test hook: pause between a healthy probe and the "child still alive" check. */
  lanSettleMs?: number;
  /** How long a launch may take to reach the session before the state says so, ms. Default 180000. */
  launchTimeoutMs?: number;
  /** Brings the Arma window to the front (best effort). Tests inject; production uses PowerShell on Windows. */
  focusArma?: (pid: number) => void;
  /** Steam: roots (fake trees in tests), steam.exe, is Steam running, the Workshop item id. Production reads the registry. */
  steam?: { roots?: string[]; exe?: string; running?: () => boolean; workshopId?: string };
}

const DEFAULT_ARMA = 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Arma 3\\arma3_x64.exe';
const ARMA_EXE = 'arma3_x64.exe';

function arg(name: string, def?: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

/** Cap on a response from the EEM server: nothing it says is worth more. */
const MAX_SERVER_REPLY = 4 * 1024 * 1024;

/** Minimal JSON call to the EEM server. `token` is sent as x-eem-admin. */
function callServer(base: string, method: string, route: string, body?: unknown, token?: string, extra?: Record<string, string>): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const u = new URL(route, base.endsWith('/') ? base : base + '/');
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(payload.length);
    }
    if (token) headers['x-eem-admin'] = token;
    if (extra) for (const k of Object.keys(extra)) headers[k] = extra[k];
    const tls = u.protocol === 'https:';
    const req = (tls ? https : http).request({
      hostname: u.hostname,
      port: u.port || (tls ? 443 : 80),
      path: u.pathname + u.search,
      method,
      headers
    }, (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_SERVER_REPLY) { req.destroy(new Error('eem-server-reply-too-large')); return; }
        chunks.push(c);
      });
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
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

/** GET a file from the server as bytes (the history export): not JSON, not capped at 4 MB. */
function fetchServerRaw(base: string, route: string, token?: string): Promise<{ status: number; body: Buffer; type: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(route, base.endsWith('/') ? base : base + '/');
    const headers: Record<string, string> = {};
    if (token) headers['x-eem-admin'] = token;
    const tls = u.protocol === 'https:';
    const req = (tls ? https : http).request({ hostname: u.hostname, port: u.port || (tls ? 443 : 80), path: u.pathname + u.search, method: 'GET', headers }, (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > 40 * 1024 * 1024) { req.destroy(new Error('eem-server-reply-too-large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks), type: String(res.headers['content-type'] || 'application/octet-stream') }));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(new Error('eem-server-unreachable')); });
    req.end();
  });
}

/** Forward one admin-console request to the EEM server with the admin token added here, so the page never holds it. */
function forwardAdmin(base: string, method: string, route: string, body: Buffer | null, token: string, pass: Record<string, string>): Promise<{ status: number; body: Buffer; type: string; disposition: string }> {
  return new Promise((resolve, reject) => {
    const u = new URL(route, base.endsWith('/') ? base : base + '/');
    const headers: Record<string, string> = Object.assign({}, pass);
    if (body) headers['Content-Length'] = String(body.length);
    if (token) headers['x-eem-admin'] = token;
    const tls = u.protocol === 'https:';
    const req = (tls ? https : http).request({ hostname: u.hostname, port: u.port || (tls ? 443 : 80), path: u.pathname + u.search, method, headers }, (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > 40 * 1024 * 1024) { req.destroy(new Error('eem-server-reply-too-large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks), type: String(res.headers['content-type'] || 'application/octet-stream'), disposition: String(res.headers['content-disposition'] || '') }));
    });
    req.on('error', reject);
    req.setTimeout(30000, () => { req.destroy(new Error('eem-server-unreachable')); });
    if (body) req.write(body);
    req.end();
  });
}

/** Fully resolved launcher configuration (no optionals). */
interface LauncherConfig {
  serverUrl: string;
  /** Full path to arma3_x64.exe. Mutable: the UI can change it without a restart. */
  armaPath: string;
  modPath: string;
  port: number;
  adminToken: string;
  dataDir: string;
}

type NetMode = 'local' | 'lan' | 'remote';
/** A saved server (Servers list in settings). `url` keeps the scheme the user typed: ws, wss, http or https. */
interface ServerFav { id: string; name: string; url: string }
const MAX_FAVS = 50;
interface LauncherSettings { armaDir?: string; armaPrompted?: boolean; firewallPrompted?: boolean; autoEden: boolean; edenDirect: boolean; edenWorld: string; windowed: boolean; netMode: NetMode; remoteUrl: string; lanPort: number; servers: ServerFav[]; activeServer: string; publicServerUrl: string; launchVia: LaunchVia; eemCopy: EemPref; edenLang: string; restoreOnArmaExit: boolean }
type LaunchVia = 'auto' | 'steam' | 'direct';
type EemPref = 'auto' | 'local';
/** Languages EEM speaks inside Eden (the addon's string table). '' = follow the game. Adding one = one entry here
 *  plus its table in i18n/strings.json. Sent as `lang` in every launch intent (AGENTS.md 4.25). */
const EDEN_LANGS = ['en', 'fr'];

/** A favourite's URL: ws/wss/http/https (scheme optional = http), no credentials. '' when refused. */
function cleanFavUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const r = raw.trim();
  if (!r || r.length > 200 || /[\u0000-\u001f\u007f\s]/.test(r)) return '';
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(r) ? r : 'http://' + r);
    if (['ws:', 'wss:', 'http:', 'https:'].indexOf(u.protocol) < 0) return '';
    if (u.username || u.password || !u.hostname) return '';
    return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
  } catch (_) { return ''; }
}
/** The shared EEM server (docs/HOSTING.md): ws:// or wss:// ONLY, no credentials, bounded. '' when refused. */
function cleanPublicUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const r = raw.trim();
  if (!r || r.length > 200 || /[\u0000-\u001f\u007f\s]/.test(r)) return '';
  if (!/^wss?:\/\//i.test(r)) return '';
  try {
    const u = new URL(r);
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return '';
    if (u.username || u.password || !u.hostname || u.search || u.hash) return '';
    return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
  } catch (_) { return ''; }
}
/** The http(s) form the launcher and the addon talk to (ws -> http, wss -> https). */
function favHttp(url: string): string { return url.replace(/^ws(s?):/i, 'http$1:'); }

/**
 * The addon's EEM_fnc_urlValid, in TypeScript: the game refuses anything else, and
 * a refused address makes it fall back to 127.0.0.1 without a word. Returns the
 * reason the address cannot be used, or '' when it can. An internationalised host
 * (punycode `xn--` once normalised) is refused on purpose: use an ASCII name or the IP.
 */
function gameUrlProblem(u: string): string {
  if (u.length < 8 || u.length > 200) return 'the server address must be 8 to 200 characters long';
  if (!/^wss?:\/\//.test(u)) return 'the game only talks to ws:// or wss:// addresses';
  if (u.indexOf('+') >= 0) return 'the address contains "+", which the game refuses';
  if (/(^|[./@])xn--/i.test(u.replace(/^wss?:\/\//, '').split('/')[0])) return 'the game refuses internationalised host names; use the IP address or an ASCII name';
  if (!/^[A-Za-z0-9.\-:[\]/_%]+$/.test(u)) return 'the address contains characters the game refuses (only letters, digits and . - : [ ] / _ %)';
  return '';
}

/** Say what a failed call to the EEM server means: a rejected certificate is not "unreachable". */
function netFailure(e: unknown): { error: string; detail: string } {
  const code = String((e && typeof e === 'object' && (e as { code?: unknown }).code) || '');
  const msg = e instanceof Error ? e.message : String(e);
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|SSL/i.test(code) || /certificate/i.test(msg)) {
    return { error: 'certificate-rejected', detail: 'the server answered but its TLS certificate was rejected (' + (code || msg) + '); the address is reachable, fix the certificate or use ws://' };
  }
  return { error: 'eem-server-unreachable', detail: msg };
}

/** Thrown by readBody so the top-level handler can answer 413 / 400. */
class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/**
 * The JS bundle file when the launcher runs as `node eem-launcher.js` (the sidecar of the Tauri app, app/),
 * else ''. The bundle dispatch sets it; the Tauri shell sets EEM_APP_EXE to its own exe (desktop shortcut target).
 */
function bundleFile(): string {
  const f = (globalThis as { __EEM_BUNDLE_FILE?: unknown }).__EEM_BUNDLE_FILE;
  return typeof f === 'string' ? f : '';
}

/** The UI files embedded in the single executable (Node SEA assets), or null when not running as one / not embedded. */
function seaAsset(key: string): Buffer | null {
  if (key.indexOf('..') >= 0) return null;
  try {
    const sea = require('node:sea');
    if (!sea.isSea()) return null;
    return Buffer.from(sea.getAsset(key));
  } catch (_) { return null; }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf'
};

/** Content-Security-Policy for everything the launcher serves. */
const CSP = "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/** Flags /api/launch and /api/play may pass to Arma. Anything else is dropped.
 *  Arma loads code from -mod=, -init=, -par=, -config= and friends, so this is a
 *  closed list, not a filter of bad characters. */
const ALLOWED_FLAGS = new Set([
  '-nosplash', '-skipintro', '-nopause', '-nopauseaudio', '-window', '-showscripterrors',
  '-nologs', '-editor', '-enableht', '-hugepages'
]);
const FLAG_CANON: Record<string, string> = {
  '-nosplash': '-noSplash', '-skipintro': '-skipIntro', '-nopause': '-noPause', '-nopauseaudio': '-noPauseAudio',
  '-window': '-window', '-showscripterrors': '-showScriptErrors', '-nologs': '-noLogs', '-editor': '-editor',
  '-enableht': '-enableHT', '-hugepages': '-hugePages'
};
const WORLD_RE = /^-world=[A-Za-z0-9_]{1,40}$/;
// One EEM server per PC (hosting.ts): the app's LAN mode and the game's Host use the same port and attach to
// whichever is running. 8091 used to be the app's, so the two started side by side with different data.
const DEFAULT_LAN_PORT = 8090;
/** Managed children to stop when the launcher process ends (one listener, many launchers in tests). */
const cleanups = new Set<() => unknown>();
process.on('exit', () => { for (const f of cleanups) { try { f(); } catch (_) { /* best effort */ } } });
/** One start-up check. pending -> ok | fail | action (needs the person) | skipped. */
interface StartupStep { id: 'launcher' | 'firewall' | 'server'; state: 'pending' | 'ok' | 'fail' | 'action' | 'skipped'; detail: string }
/** running: checking. ready: the window may show the app. blocked: a step failed or needs the person. */
interface StartupState { phase: 'idle' | 'running' | 'ready' | 'blocked'; steps: StartupStep[]; forced: boolean }
const DEFAULT_PLAY_FLAGS = ['-noSplash', '-skipIntro', '-noPause', '-world=empty', '-editor'];

function createLauncher(opts?: LauncherOpts): {
  httpServer: import('http').Server;
  config: LauncherConfig;
  uiPoll: UiPoller;
  csrfToken: string;
  stopLan: () => boolean;
  stopTunnel: () => boolean;
  startup: { run: () => Promise<StartupState>; state: () => StartupState };
} {
  const o = opts || {};
  const inst = require('./install.ts');
  const di = require('./diagnostics.ts');
  const spawnFn: SpawnFn = o.spawn || ((cmd, args, so) => spawn(cmd, args, so as import('child_process').SpawnOptions) as unknown as ChildLike);

  const armaGiven = o.armaPath || arg('--arma', process.env.EEM_ARMA) || '';
  const config: LauncherConfig = {
    serverUrl: o.serverUrl || arg('--server', process.env.EEM_SERVER || 'http://127.0.0.1:8090') || 'http://127.0.0.1:8090',
    armaPath: armaGiven || DEFAULT_ARMA,
    modPath: o.modPath || arg('--mod', process.env.EEM_MOD) || '@EEM',
    port: o.port !== undefined ? o.port : 8181,
    adminToken: o.adminToken !== undefined ? o.adminToken : (arg('--admin-token', process.env.EEM_ADMIN_TOKEN) || ''),
    dataDir: o.dataDir || inst.serverDataDir()
  };
  // The admin token. Order: option / --admin-token / EEM_ADMIN_TOKEN, then a .env file, then the
  // per-user admin.token (read here, created only when the launcher starts its own server).
  // The page never sees the full token: copying is done here, by the launcher.
  const envfile = require('../../server/src/envfile.ts');
  let tokenSource = config.adminToken ? 'env' : '';
  const userEnv = (): Record<string, string | undefined> => Object.assign({}, process.env, o.adminTokenDir ? { EEM_HOME: o.adminTokenDir } : {});
  const tokenDirActive = (): boolean => o.adminTokenDir !== undefined || process.env.EEM_MOD_SOURCES !== 'none';
  if (!config.adminToken && o.adminToken === undefined && tokenDirActive()) {
    const e = userEnv();
    const rootEnv = path.resolve(__dirname, '..', '..', '.env');
    envfile.loadEnvFiles(e, [rootEnv, path.join(envfile.appDir(e, os.homedir()), '.env')]);
    if (e.EEM_ADMIN_TOKEN && String(e.EEM_ADMIN_TOKEN).length >= envfile.MIN_TOKEN) { config.adminToken = String(e.EEM_ADMIN_TOKEN); tokenSource = 'dotenv'; }
    else {
      const t = envfile.readTokenFile(e, os.homedir());
      if (t) { config.adminToken = t; tokenSource = 'file'; }
    }
  }
  // Token sent to config.serverUrl. The per-user token (admin.token / .env) belongs to the servers this
  // PC runs (LAN, tunnel): it goes to a loopback server only, never to a remote operator (EEM-S19). A
  // remote server gets the token saved for its origin, or one the user passed explicitly (option / env).
  const adminTokenFile = (): string => path.join(config.dataDir, 'launcher-admin-tokens.json');
  const serverKey = (): string => { try { return new URL(config.serverUrl).origin; } catch (_) { return config.serverUrl; } };
  const serverIsLocal = (): boolean => { try { const h = new URL(config.serverUrl).hostname; return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1'; } catch (_) { return false; } };
  const readAdminTokens = (): Record<string, string> => {
    try { const j = JSON.parse(fs.readFileSync(adminTokenFile(), 'utf8')) as Record<string, unknown>; const out: Record<string, string> = {}; for (const k of Object.keys(j)) if (typeof j[k] === 'string') out[k] = j[k] as string; return out; } catch (_) { return {}; }
  };
  const serverToken = (): string => {
    if (serverIsLocal()) return config.adminToken;
    const st = readAdminTokens()[serverKey()];
    return st || (tokenSource === 'env' ? config.adminToken : '');
  };
  // An Arma path the operator (or a test) named explicitly is never second
  // guessed by autodetection: a bogus explicit path must stay bogus, not quietly
  // become whatever Steam knows about.
  let armaExplicit = !!armaGiven;

  const csrfToken: string = crypto.randomBytes(24).toString('hex');

  /** Extra mod sources: the Steam libraries and the BI launcher data directory. */
  function modSources(): { steamRoots: string[]; launcherDir: string | null } {
    if (o.modSources) return { steamRoots: o.modSources.steamRoots || [], launcherDir: o.modSources.launcherDir || null };
    // EEM_MOD_SOURCES=none: read only the game folder (tests, odd setups).
    if (process.env.EEM_MOD_SOURCES === 'none') return { steamRoots: [], launcherDir: null };
    const roots: string[] = [];
    const reg: string | null = inst.findSteamViaRegistry();
    if (reg) roots.push(reg);
    const la = process.env.LOCALAPPDATA;
    return { steamRoots: roots, launcherDir: la ? path.join(la, 'Arma 3 Launcher') : null };
  }

  // ---- persisted settings --------------------------------------------------
  const settingsFile = (): string => path.join(config.dataDir, 'launcher-settings.json');
  function readSettings(): LauncherSettings {
    const out: LauncherSettings = { autoEden: false, edenDirect: false, edenWorld: '', windowed: false, netMode: 'local', remoteUrl: '', lanPort: DEFAULT_LAN_PORT, servers: [], activeServer: '', publicServerUrl: '', launchVia: 'auto', eemCopy: 'auto', edenLang: '', restoreOnArmaExit: true };
    try {
      const j = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) as Record<string, unknown>;
      // Settings schema: 1 wrote autoEden:true as the old default, 2 honours the stored choice.
      // An old file is migrated once so "Open Eden at start" really starts off for everyone.
      const settingsV = typeof j.v === 'number' ? j.v : 1;
      if (typeof j.armaDir === 'string') out.armaDir = j.armaDir;
      if (j.armaPrompted === true) out.armaPrompted = true;
      if (j.firewallPrompted === true) out.firewallPrompted = true;
      if (settingsV >= 2 && j.autoEden === true) out.autoEden = true;
      // "Start directly in Eden": solo Play goes straight into the editor. OFF unless the person asked.
      if (j.edenDirect === true) out.edenDirect = true;
      if (typeof j.edenWorld === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(j.edenWorld)) out.edenWorld = j.edenWorld;
      if (j.windowed === true) out.windowed = true;
      if (j.launchVia === 'steam' || j.launchVia === 'direct') out.launchVia = j.launchVia;
      if (j.eemCopy === 'local') out.eemCopy = 'local';
      // Bring the app window back when the Arma it follows exits: ON unless the person turned it off.
      if (j.restoreOnArmaExit === false) out.restoreOnArmaExit = false;
      if (typeof j.edenLang === 'string' && EDEN_LANGS.includes(j.edenLang)) out.edenLang = j.edenLang;
      if (j.netMode === 'lan' || j.netMode === 'remote') out.netMode = j.netMode;
      if (typeof j.remoteUrl === 'string') out.remoteUrl = j.remoteUrl;
      if (typeof j.publicServerUrl === 'string') out.publicServerUrl = cleanPublicUrl(j.publicServerUrl);
      if (typeof j.lanPort === 'number' && Number.isInteger(j.lanPort) && j.lanPort >= 1024 && j.lanPort <= 65535) out.lanPort = j.lanPort;
      if (Array.isArray(j.servers)) {
        for (const x of j.servers.slice(0, MAX_FAVS)) {
          const f = x as Record<string, unknown>;
          const url = cleanFavUrl(f && f.url);
          if (f && typeof f.id === 'string' && /^srv_[a-f0-9]{8}$/.test(f.id) && typeof f.name === 'string' && url && !out.servers.some((y) => y.id === f.id)) {
            out.servers.push({ id: f.id, name: f.name.slice(0, 60), url });
          }
        }
      }
      if (typeof j.activeServer === 'string' && out.servers.some((y) => y.id === j.activeServer)) out.activeServer = j.activeServer;
    } catch (_) { /* defaults */ }
    return out;
  }
  /** Merge a patch into the persisted settings (atomic write). */
  function writeSettings(patch: Partial<LauncherSettings>): { ok: boolean; error?: string } {
    try {
      const next = Object.assign(readSettings(), patch);
      fs.mkdirSync(config.dataDir, { recursive: true });
      const tmp = settingsFile() + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ v: 2, armaDir: next.armaDir, armaPrompted: next.armaPrompted, firewallPrompted: next.firewallPrompted, autoEden: next.autoEden, edenDirect: next.edenDirect, edenWorld: next.edenWorld, windowed: next.windowed, netMode: next.netMode, remoteUrl: next.remoteUrl, lanPort: next.lanPort, servers: next.servers, activeServer: next.activeServer, publicServerUrl: next.publicServerUrl, launchVia: next.launchVia, eemCopy: next.eemCopy, edenLang: next.edenLang, restoreOnArmaExit: next.restoreOnArmaExit }, null, 2));
      fs.renameSync(tmp, settingsFile());
      return { ok: true };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  }
  /** A folder is an Arma install when it is a local directory holding the exe. UNC and device paths
   *  (\\host\share, \\?\, \\.\) are refused before any stat: touching one sends the user's NTLM
   *  credentials to that host, and Play would run an exe from it (EEM-S18). */
  function armaDirOk(dir: string): boolean {
    if (/^[\\/]{2}/.test(dir)) return false;
    try {
      return fs.statSync(dir).isDirectory() && fs.statSync(path.join(dir, ARMA_EXE)).isFile();
    } catch (_) { return false; }
  }
  // A folder chosen in the UI survives restarts, but an explicit --arma /
  // EEM_ARMA / option still wins at startup.
  if (!armaExplicit) {
    const saved = readSettings();
    if (saved.armaDir && armaDirOk(saved.armaDir)) {
      config.armaPath = path.join(saved.armaDir, ARMA_EXE);
      armaExplicit = true;
    }
  }

  // ---- identity: who I am in a session (name + pencil colour) --------------
  // Persisted next to the settings. The colour is '#rrggbb' or '#rrggbbaa' EVERYWHERE
  // (contract K6); it is validated here because it ends up in a CSS custom
  // property in every browser that shows this person.
  const identityFile = (): string => path.join(config.dataDir, 'launcher-identity.json');
  const COLOR_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
  function cleanName(x: unknown): string {
    return typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32) : '';
  }
  function readIdentity(): { name: string; color: string } {
    try {
      const j = JSON.parse(fs.readFileSync(identityFile(), 'utf8')) as { name?: unknown; color?: unknown };
      return { name: cleanName(j.name), color: typeof j.color === 'string' && COLOR_RE.test(j.color) ? j.color.toLowerCase() : '' };
    } catch (_) { return { name: '', color: '' }; }
  }
  function writeIdentity(id: { name: string; color: string }): { ok: boolean; error?: string } {
    try {
      fs.mkdirSync(config.dataDir, { recursive: true });
      const tmp = identityFile() + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ v: 1, name: id.name, color: id.color }, null, 2));
      fs.renameSync(tmp, identityFile());
      return { ok: true };
    } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
  }
  /** The default identity, as additive fields of a join (an old server ignores them). */
  function identityFields(): { name?: string; color?: string } {
    const id = readIdentity();
    const out: { name?: string; color?: string } = {};
    if (id.name) out.name = id.name;
    if (id.color) out.color = id.color;
    return out;
  }

  /** The Arma install to act on, resolved here and never from a request. */
  function resolveArma(): { dir: string; exe: string } | null {
    // arma3battleye.exe and arma3launcher.exe start the game WITH BattlEye (or
    // through the BI launcher). Whatever was configured, the game is started
    // through the sibling arma3_x64.exe.
    if (/^arma3(battleye|launcher)\.exe$/i.test(path.basename(config.armaPath))) {
      const sib = path.join(path.dirname(config.armaPath), ARMA_EXE);
      if (fs.existsSync(sib)) return { dir: path.dirname(sib), exe: sib };
    }
    if (fs.existsSync(config.armaPath)) return { dir: path.dirname(config.armaPath), exe: config.armaPath };
    if (!armaExplicit) {
      const found: { found: string | null; exe: string | null } = inst.findArma();
      if (found && found.found && found.exe) return { dir: found.found, exe: found.exe };
    }
    return null;
  }
  /** The directory used for reading (mods, status) even when nothing was found. */
  function armaDirLoose(): string {
    const a = resolveArma();
    return a ? a.dir : path.dirname(config.armaPath);
  }
  /** The EEM mod folder name, validated: it ends up in a command line. */
  function eemFolder(): string {
    return inst.validModName(config.modPath) ? config.modPath : '@EEM';
  }
  const repoRoot = path.resolve(__dirname, '..', '..');
  // Source PBO: dev/build output, bundled app, or the Workshop mod root (bin/../addons/eem.pbo).
  // Steam Publisher forbids PBOs outside root addons/, so the Workshop bundle may not carry the
  // duplicate under bin/build/@EEM; the mod at the workshop root is the source of truth then.
  const srcPboCandidates = [
    path.join(repoRoot, 'build', '@EEM', 'addons', 'eem.pbo'),
    path.join(repoRoot, '..', 'addons', 'eem.pbo'),
    path.join(repoRoot, '..', '..', 'addons', 'eem.pbo')
  ];
  const srcPbo = srcPboCandidates.find((p) => fs.existsSync(p)) || srcPboCandidates[0];
  const srcDll: string = inst.srcDllFor(srcPbo);

  // ---- Steam: where Steam is, which EEM copy the game loads, how the game is started ----------------
  let steamRootsCache: string[] | null = null;
  function steamRoots(): string[] {
    if (o.steam) return (o.steam.roots || []).slice();
    if (process.env.EEM_MOD_SOURCES === 'none') return [];
    if (!steamRootsCache) steamRootsCache = steamMod.steamRootsFromRegistry();
    return steamRootsCache;
  }
  function steamExePath(): string { return o.steam && o.steam.exe !== undefined ? o.steam.exe : steamMod.steamExe(steamRoots()); }
  function steamIsRunning(): boolean {
    if (o.steam) return o.steam.running ? o.steam.running() : false;
    if (process.env.EEM_MOD_SOURCES === 'none') return false;
    return steamMod.steamRunning();
  }
  function wsId(): string { return o.steam && o.steam.workshopId !== undefined ? o.steam.workshopId : steamMod.workshopId(); }
  /** Which EEM copy the game loads (Workshop first), and why, for the UI and for Play. */
  function eemChoice(armaDir: string): EemChoice {
    return steamMod.chooseEem({ steamRoots: steamRoots(), armaDir, eemFolder: eemFolder(), bundledPbo: srcPbo, id: wsId(), prefer: readSettings().eemCopy });
  }
  const docsDir = path.join(repoRoot, 'docs');

  // ---- process / shell helpers ---------------------------------------------
  function run(cmd: string, args: string[], visible: boolean): ChildLike | null {
    try {
      const c = spawnFn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: !visible });
      c.unref();
      return c;
    } catch (e) {
      log.warn('launcher.spawn_failed', { cmd: path.basename(cmd), error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }
  const openUrl: (url: string) => void = o.openUrl || ((url) => {
    // Argv array, no shell: nothing in the URL can be read as a command. The
    // URL is also built here from a validated view name, never from a request.
    if (process.platform === 'win32') run('rundll32.exe', ['url.dll,FileProtocolHandler', url], false);
    else run(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], false);
  });
  const copyText: (text: string) => boolean = o.copyText || ((text) => {
    const cmd = process.platform === 'win32' ? ['clip', []] : process.platform === 'darwin' ? ['pbcopy', []] : ['xclip', ['-selection', 'clipboard']];
    const r = require('child_process').spawnSync(cmd[0] as string, cmd[1] as string[], { input: text, windowsHide: true, timeout: 4000 });
    return r.status === 0;
  });
  const openPath: (target: string) => void = o.openPath || ((target) => {
    if (process.platform === 'win32') run('explorer.exe', [target], false);
    else run(process.platform === 'darwin' ? 'open' : 'xdg-open', [target], false);
  });

  let lastReport = '';
  const eemHomeDir = (): string => o.eemHome || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'EEM');

  // ---- response helpers ------------------------------------------------------
  function json(res: ServerResponse, status: number, obj: unknown): void {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(body);
  }
  function unreachable(res: ServerResponse, e: unknown): void {
    json(res, 502, { error: 'eem-server-unreachable', detail: e instanceof Error ? e.message : String(e) });
  }
  /** Relay a server call verbatim, or answer 502. */
  async function relay(res: ServerResponse, p: Promise<{ status: number; json: unknown }>): Promise<void> {
    try {
      const r = await p;
      json(res, r.status, r.json);
    } catch (e) { unreachable(res, e); }
  }

  /** Read a JSON body with a hard size cap. Over the cap is 413, not a silent {}. */
  function readBody(req: IncomingMessage, limit: number = 64 * 1024): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let over = false;
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > limit) {
          over = true;
          chunks.length = 0;
          // Keep draining so the 413 can be delivered, but never buffer, and cut
          // the connection outright if someone keeps sending.
          if (size > limit + 32 * 1024 * 1024) req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        if (over) { reject(new HttpError(413, 'body-too-large')); return; }
        const raw = Buffer.concat(chunks).toString('utf8');
        if (!raw) { resolve({}); return; }
        try { resolve(JSON.parse(raw)); } catch (_) { reject(new HttpError(400, 'bad-json')); }
      });
      req.on('error', () => reject(new HttpError(400, 'bad-request')));
    });
  }

  // ---- session metadata (contract K1) ---------------------------------------
  /** Terrain names are worldName values: printable, bounded, no markup. */
  function cleanWorld(x: unknown): string {
    const w = typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f<>"'`]/g, '').trim().slice(0, 64) : '';
    // '-world=empty' is a launch flag (an Eden with no terrain), not a terrain:
    // recorded as a session's world, every joiner would refuse the session.
    return w.toLowerCase() === 'empty' ? '' : w;
  }
  /** The terrain as CfgWorlds spells it, from the official list and the @mods' .wrp names. */
  function canonicalWorld(armaDir: string, w: string): { world: string; known: boolean } {
    const hit = mods.scanTerrains(armaDir).find((x: { world: string }) => x.world.toLowerCase() === w.toLowerCase());
    return hit ? { world: hit.world, known: true } : { world: w, known: false };
  }
  /** The game's address for the configured server. The launcher talks http(s), the
   *  addon accepts only ws(s) and falls back to 127.0.0.1 on anything else. */
  function gameUrl(u: string): string {
    // Only scheme://host[:port] goes to the game: a pasted ".../v1/health" would otherwise
    // become the socket path.
    const ws = String(u || '').replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
    const m = /^(wss?:\/\/[^/?#]+)(?:[/?#].*)?$/i.exec(ws);
    return m ? m[1] : ws;
  }
  /** What a create request may carry. Unknown keys are dropped, every value is bounded. */
  function lobbySettings(body: Record<string, unknown>): Record<string, unknown> {
    const src: Record<string, unknown> = Object.assign({}, body, body.settings && typeof body.settings === 'object' ? body.settings : {});
    const out: Record<string, unknown> = {};
    if (typeof src.title === 'string') out.title = src.title.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 64);
    if (src.visibility === 'public' || src.visibility === 'private') out.visibility = src.visibility;
    if (typeof src.password === 'string' && src.password.length <= 128) out.password = src.password;
    if (typeof src.maxPlayers === 'number' && Number.isInteger(src.maxPlayers) && src.maxPlayers >= 1) out.maxPlayers = Math.min(src.maxPlayers, 64);
    const world = cleanWorld(src.world !== undefined ? src.world : src.map);
    // `world` is the contract name; `map` is what the server stores today. Both
    // are sent so either generation of the server keeps the terrain.
    if (world) { out.world = world; out.map = world; }
    if (Array.isArray(src.requiredMods)) {
      out.requiredMods = src.requiredMods.slice(0, 128).map((m: unknown) => {
        const r = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
        const mod = typeof r.mod === 'string' ? r.mod : (typeof r.name === 'string' ? r.name : '');
        const clean = mod.replace(/[\u0000-\u001f\u007f<>"'`]/g, '').trim().slice(0, 128);
        if (!clean) return null;
        const classes = typeof r.classes === 'number' && Number.isInteger(r.classes) && r.classes >= 0 ? Math.min(r.classes, 1000000) : 0;
        return {
          mod: clean, name: clean, classes,
          version: typeof r.version === 'string' ? r.version.slice(0, 32) : '',
          workshopId: typeof r.workshopId === 'string' && /^[0-9]{1,20}$/.test(r.workshopId) ? r.workshopId : ''
        };
      }).filter((m: unknown) => m !== null);
    }
    if (typeof src.topic === 'string') out.topic = src.topic.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 96);
    if (src.permissions && typeof src.permissions === 'object') out.permissions = src.permissions;
    return out;
  }

  // ---- the console: mutations on a session's branches and snapshots --------------
  // The EEM server exposes these as token-gated admin routes; the launcher only
  // maps a small closed set of actions onto them and normalises the answer to
  // { ok:true, data } | { ok:false, error, message } (contract K5). A server that
  // does not know a route answers 404 and the UI is told so in words.
  const BRANCH_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

  // Which mutation routes the connected server really has. A route the server
  // lacks answers 404; the UI then disables the control and says "server too
  // old" instead of letting the user click and read an error. The probe names a
  // session that cannot exist, so a server that HAS the route refuses it
  // (unknown-session) and changes nothing.
  const CAP_ROUTES: Record<string, string> = {
    branch: '/admin/api/branch',
    snapshot: '/admin/api/snapshot',
    snapshotDiff: '/admin/api/snapshot/diff',
    snapshotRestore: '/admin/api/snapshot/restore'
  };
  const CAPS_TTL_MS = 15000;
  let capsCache: { at: number; caps: Record<string, boolean | null> } | null = null;
  async function probeCaps(): Promise<Record<string, boolean | null>> {
    if (capsCache && Date.now() - capsCache.at < CAPS_TTL_MS) return capsCache.caps;
    const caps: Record<string, boolean | null> = {};
    for (const k of Object.keys(CAP_ROUTES)) {
      if (!serverToken()) { caps[k] = null; continue; }
      try {
        const r = await callServer(config.serverUrl, 'POST', CAP_ROUTES[k], { sessionId: '__eem_probe__', action: 'probe' }, serverToken());
        const j = (r.json && typeof r.json === 'object' ? r.json : {}) as Record<string, unknown>;
        caps[k] = r.status === 404 || j.error === 'not-found' ? false : r.status === 403 ? null : true;
      } catch (_) { caps[k] = null; }
    }
    capsCache = { at: Date.now(), caps };
    return caps;
  }

  // Lobbies created from this launcher. Discovery hides private and empty
  // sessions, so a lobby the user just made would not appear in their own
  // Sessions list until somebody joined. The launcher lists it itself.
  const createdHere = new Map<string, Record<string, unknown>>();
  const CREATED_TTL_MS = 24 * 3600 * 1000;
  async function consoleCall(body: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
    const bad = (error: string, message: string, status = 400): { status: number; body: Record<string, unknown> } => ({ status, body: { ok: false, error, message } });
    const action = typeof body.action === 'string' ? body.action : '';
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 64) : '';
    if (!sessionId) return bad('sessionId-required', 'Choose a session first.');
    if (!serverToken()) return bad('admin-token-required', 'Changing a session needs the admin token: start the launcher with EEM_ADMIN_TOKEN.', 403);
    const nameOf = (k: string): string => (typeof body[k] === 'string' ? (body[k] as string) : '');
    let route = '';
    const payload: Record<string, unknown> = { sessionId };
    // Act for one member of the session (the person at this PC) instead of the host.
    // The server checks the client is in the session and falls back to the host if not.
    if (/^[A-Za-z0-9_.:-]{1,64}$/.test(nameOf('clientId'))) payload.clientId = nameOf('clientId');
    switch (action) {
      case 'branch.create': {
        route = '/admin/api/branch';
        if (!BRANCH_NAME_RE.test(nameOf('name'))) return bad('bad-branch-name', 'A branch name is 1-40 letters, digits, dot, dash or underscore.');
        payload.action = 'create'; payload.name = nameOf('name');
        if (nameOf('from')) { if (nameOf('from') !== 'main' && !BRANCH_NAME_RE.test(nameOf('from'))) return bad('bad-branch-name', 'The source branch name is not valid.'); payload.from = nameOf('from'); }
        break;
      }
      case 'branch.switch': {
        route = '/admin/api/branch';
        if (!BRANCH_NAME_RE.test(nameOf('name')) && nameOf('name') !== 'main') return bad('bad-branch-name', 'The branch name is not valid.');
        payload.action = 'switch'; payload.name = nameOf('name');
        break;
      }
      case 'branch.delete': {
        route = '/admin/api/branch';
        if (!BRANCH_NAME_RE.test(nameOf('name'))) return bad('bad-branch-name', 'The branch name is not valid.');
        payload.action = 'delete'; payload.name = nameOf('name');
        break;
      }
      case 'branch.merge': {
        route = '/admin/api/branch';
        const from = nameOf('from');
        const into = nameOf('into') || 'main';
        for (const b of [from, into]) if (b !== 'main' && !BRANCH_NAME_RE.test(b)) return bad('bad-branch-name', 'A branch name is not valid.');
        const strategy = nameOf('strategy') || 'fail';
        if (strategy !== 'fail' && strategy !== 'ours' && strategy !== 'theirs') return bad('bad-strategy', 'The merge strategy is fail, ours or theirs.');
        payload.action = 'merge'; payload.from = from; payload.into = into; payload.strategy = strategy;
        break;
      }
      case 'snapshot.save': {
        route = '/admin/api/snapshot';
        payload.label = nameOf('label').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) || 'launcher';
        break;
      }
      case 'snapshot.diff':
      case 'snapshot.restore': {
        route = action === 'snapshot.diff' ? '/admin/api/snapshot/diff' : '/admin/api/snapshot/restore';
        const rev = typeof body.rev === 'number' && Number.isInteger(body.rev) && body.rev >= 0 ? body.rev : -1;
        if (rev < 0) return bad('bad-revision', 'A snapshot revision is a whole number.');
        payload.rev = rev; payload.revision = rev;
        break;
      }
      default:
        return bad('unknown-action', 'Unknown console action.');
    }
    try {
      const r = await callServer(config.serverUrl, 'POST', route, payload, serverToken());
      const j = (r.json && typeof r.json === 'object' ? r.json : {}) as Record<string, unknown>;
      if (r.status === 404 || j.error === 'not-found') {
        capsCache = null; // the next /api/console/caps re-probes and sees the 404
        return { status: 200, body: { ok: false, error: 'not-supported', message: 'This EEM server has no ' + action + ' route yet (' + route + ').' } };
      }
      if (r.status === 403) return { status: 200, body: { ok: false, error: 'admin-denied', message: 'The server refused the admin token.' } };
      if (j.ok === false || (typeof j.error === 'string' && j.ok !== true)) {
        return { status: 200, body: { ok: false, error: String(j.error || 'refused'), message: String(j.message || j.detail || j.error || 'refused'), data: j.data } };
      }
      // A snapshot is only saved if the server says which revision it took: any
      // other JSON body (an HTML-ish proxy answer, an old server) is not success.
      if (action === 'snapshot.save' && !(j.ok === true && typeof j.revision === 'number' && Number.isInteger(j.revision))) {
        return { status: 200, body: { ok: false, error: 'bad-answer', message: 'The server did not confirm the snapshot (no revision in its answer).' } };
      }
      return { status: 200, body: { ok: true, data: j.data !== undefined ? j.data : j } };
    } catch (e) {
      return { status: 502, body: { ok: false, error: 'eem-server-unreachable', message: e instanceof Error ? e.message : String(e) } };
    }
  }

  // ---- request checks --------------------------------------------------------
  function hostAllowed(hostHeader: string, port: number): boolean {
    const m = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i.exec(hostHeader.trim());
    if (!m) return false;
    return Number(m[2] || 80) === port;
  }
  function originAllowed(origin: string, port: number): boolean {
    try {
      const u = new URL(origin);
      return u.protocol === 'http:' && hostAllowed(u.host, port);
    } catch (_) { return false; }
  }
  function csrfOk(req: IncomingMessage): boolean {
    const got = req.headers['x-eem-csrf'];
    if (typeof got !== 'string' || got.length !== csrfToken.length) return false;
    return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(csrfToken));
  }

  // ---- network mode: local / LAN host (managed server) / remote server --------
  // The URL every later call uses (join, create, intent) follows the mode, so the
  // game and the launcher can never disagree about which server they talk to.
  const baseServerUrl = config.serverUrl;
  let lanChild: ChildLike | null = null;
  let lanToken = '';
  let lanStartedPort = 0;
  /** The server this app uses but does not own (the game's, or one left by an earlier app): attached, never killed. */
  let lanAttached: { owner: string; port: number; pid: number } | null = null;
  /** Why the port differs from the setting ("8090 is used by another program"), shown next to the address. */
  let lanPortNote = '';
  const hostingStore = hostingMod.create({
    // EEM_MOD_SOURCES=none is the tests' "never touch the real machine" switch: the file stays in the data dir.
    dir: o.hostingDir || (process.env.EEM_MOD_SOURCES === 'none' ? path.join(config.dataDir, 'hosting')
      : path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'EEM')),
    alive: o.isPidAlive,
    answers: async (p: number) => (await probeServer('http://127.0.0.1:' + p)).ok
  });
  /** Can this process listen on the port? Both all interfaces (what the LAN server binds) AND loopback: on Windows a
   *  0.0.0.0 bind succeeds next to a program holding 127.0.0.1:port, which would then get every local request. */
  function portFree(port: number): Promise<boolean> {
    if (o.portFree) return o.portFree(port);
    const one = (host: string): Promise<boolean> => new Promise((resolve) => {
      const srv = require('net').createServer();
      srv.once('error', () => resolve(false));
      srv.listen(port, host, () => srv.close(() => resolve(true)));
    });
    return one('127.0.0.1').then((a) => (a ? one('0.0.0.0') : false));
  }
  function lanIps(): string[] {
    const ifs = o.netInterfaces ? o.netInterfaces() : os.networkInterfaces();
    const out: string[] = [];
    for (const name of Object.keys(ifs || {})) for (const a of (ifs[name] || [])) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.push(a.address);
    return out;
  }
  /** Record what this app runs in hosting.json (owner app), or clear it. Never fatal: the file is a view. */
  function publishLan(running: boolean, tokenFile: string): void {
    try {
      hostingStore.update((h) => {
        if (running) {
          h.owner = 'app'; h.pid = process.pid;
          h.server = { state: 'running', port: lanStartedPort, lanAddrs: lanIps(), tokenFile };
          if (!h.mode) h.mode = 'lan';
        } else if (h.owner === 'app' && h.pid === process.pid) {
          h.owner = ''; h.pid = 0;
          h.server = { state: 'stopped', port: 0, lanAddrs: [], tokenFile: '' };
          h.tunnel = { state: 'stopped', url: '', error: '' };
        }
      });
    } catch (e) { log.info('launcher.hosting_write_failed', { error: e instanceof Error ? e.message : String(e) }); }
  }
  /** Last lines the managed server printed (the dashboard shows them). */
  const lanLog: string[] = [];
  const pushLanLog = (chunk: unknown): void => {
    for (const ln of String(chunk).split(/\r?\n/)) {
      if (!ln) continue;
      lanLog.push(ln.length > 400 ? ln.slice(0, 400) + '...' : ln);
      while (lanLog.length > 300) lanLog.shift();
    }
  };

  /** http(s) URL, no credentials, bounded; returns the normalised base or ''. */
  function cleanServerUrl(x: unknown): string {
    if (typeof x !== 'string') return '';
    const raw = x.trim();
    if (!raw || raw.length > 200 || /[\u0000-\u001f\u007f\s]/.test(raw)) return '';
    try {
      // The game's address (ws/wss) and the launcher's (http/https) name the same
      // server, so a pasted ws(s):// address is stored as http(s).
      const norm = raw.replace(/^ws:\/\//i, 'http://').replace(/^wss:\/\//i, 'https://');
      const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(norm) ? norm : 'http://' + norm);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      if (u.username || u.password || !u.hostname) return '';
      return u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
    } catch (_) { return ''; }
  }

  function applyNetMode(): void {
    const s = readSettings();
    // The port really in use (ours, or the game's server we attached to), never just the setting: the Play card,
    // the health check, the share addresses and the launch intent all read config.serverUrl.
    if (s.netMode === 'lan') config.serverUrl = 'http://127.0.0.1:' + (lanStartedPort || (lanAttached && lanAttached.port) || s.lanPort);
    else if (s.netMode === 'remote' && cleanServerUrl(s.remoteUrl)) config.serverUrl = cleanServerUrl(s.remoteUrl);
    // "This PC": the server this PC really runs (ours, or the game's we attached to), else the default address.
    else if (lanChild && lanStartedPort) config.serverUrl = 'http://127.0.0.1:' + lanStartedPort;
    else if (lanAttached) config.serverUrl = 'http://127.0.0.1:' + lanAttached.port;
    else config.serverUrl = baseServerUrl;
  }

  function lanAddresses(port: number): string[] {
    const ifs = o.netInterfaces ? o.netInterfaces() : os.networkInterfaces();
    const out: string[] = [];
    for (const name of Object.keys(ifs || {})) {
      for (const a of (ifs[name] || [])) {
        const v4 = a.family === 'IPv4' || a.family === 4;
        if (v4 && !a.internal) out.push('http://' + a.address + ':' + port);
      }
    }
    return out;
  }

  function lanStatus(): Record<string, unknown> {
    const s = readSettings();
    const running = !!lanChild || !!lanAttached;
    const port = lanChild ? lanStartedPort : lanAttached ? lanAttached.port : s.lanPort;
    // Not forced (a password-less create would then be refused by the server),
    // but never silent: the UI shows these next to the share addresses.
    const warnings: string[] = [];
    if (running) warnings.push('lan-open: anyone on this network can reach the server; give every session a password');
    if (running) warnings.push('plain-http: session passwords travel unencrypted on the LAN');
    if (s.netMode === 'remote' && /^http:\/\//i.test(String(s.remoteUrl)) && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(String(s.remoteUrl))) {
      warnings.push('plain-http: the remote server is not HTTPS, passwords travel unencrypted');
    }
    return {
      warnings,
      mode: s.netMode, running, port, url: 'http://127.0.0.1:' + port,
      share: running ? lanAddresses(port) : [],
      // Who runs the server this app uses: 'app' (this one), 'game' (the game's Host, attached), 'other' (an EEM
      // already on the port), '' (none). portNote says why the port is not the one in the settings.
      owner: lanChild ? 'app' : lanAttached ? lanAttached.owner : '', configuredPort: s.lanPort, portNote: lanPortNote,
      // The program Windows will name in its "Allow access" dialog (node.exe in the app, EEM.exe in a single executable).
      firewallExe: path.basename(process.execPath),
      remoteUrl: s.remoteUrl, serverUrl: config.serverUrl, autoEden: s.autoEden, edenDirect: s.edenDirect, edenWorld: s.edenWorld, windowed: s.windowed, activeServer: s.activeServer,
      // The shared EEM server (empty = none configured), and whether it is the one in use right now.
      publicServerUrl: s.publicServerUrl, publicActive: s.netMode === 'remote' && !s.activeServer && !!s.publicServerUrl && cleanServerUrl(s.remoteUrl) === cleanServerUrl(favHttp(s.publicServerUrl))
    };
  }

  async function probeServer(base: string): Promise<{ ok: boolean; status: number; ms: number; detail: string }> {
    const t0 = Date.now();
    try {
      const r = await callServer(base, 'GET', '/health');
      return { ok: r.status === 200, status: r.status, ms: Date.now() - t0, detail: r.status === 200 ? 'ok' : 'HTTP ' + r.status };
    } catch (e) {
      return { ok: false, status: 0, ms: Date.now() - t0, detail: e instanceof Error ? e.message : String(e) };
    }
  }

  /** /v1/info (version, uptime, sessions) with a /health fallback for older servers. */
  async function probeInfo(base: string): Promise<Record<string, unknown>> {
    const t0 = Date.now();
    try {
      let r = await callServer(base, 'GET', '/v1/info');
      let src = 'info';
      if (r.status !== 200) { r = await callServer(base, 'GET', '/health'); src = 'health'; }
      const ms = Date.now() - t0;
      const j = (r.json && typeof r.json === 'object' ? r.json : {}) as Record<string, unknown>;
      if (r.status !== 200) return { ok: false, status: r.status, ms, detail: 'HTTP ' + r.status };
      return {
        ok: true, status: 200, ms, detail: 'ok', source: src,
        serverVersion: typeof j.serverVersion === 'string' ? j.serverVersion : '',
        sessions: typeof j.sessions === 'number' ? j.sessions : null,
        uptimeSec: typeof j.uptimeSec === 'number' ? j.uptimeSec : null,
        mode: typeof j.mode === 'string' ? j.mode : '',
        auth: j.auth === true,
        requirePassword: typeof j.requirePassword === 'boolean' ? j.requirePassword : null
      };
    } catch (e) {
      return { ok: false, status: 0, ms: Date.now() - t0, detail: e instanceof Error ? e.message : String(e) };
    }
  }

  function stopLan(): boolean {
    const c = lanChild;
    const wasAttached = !!lanAttached;
    lanChild = null;
    lanStartedPort = 0;
    lanAttached = null; // an attached server is someone else's: detach, never kill
    lanPortNote = '';
    if (!c) return wasAttached;
    try { if (typeof c.kill === 'function') c.kill(); } catch (_) { /* already gone */ }
    publishLan(false, '');
    log.info('launcher.lan_stopped', {});
    return true;
  }
  /** Read the token of a server we attach to from the file its owner names (never from hosting.json itself). */
  function adoptToken(file: string): void {
    if (!file || !/[\\/](admin|local-server)\.token$/i.test(file)) return;
    try { const t = fs.readFileSync(file, 'utf8').trim(); if (/^[0-9A-Za-z_-]{12,128}$/.test(t)) config.adminToken = t; } catch (_) { /* keep ours */ }
  }
  cleanups.add(stopLan);

  // ---- cloudflared tunnel ------------------------------------------------------------------------------
  // The pin (version, URL, SHA-256) is installer/bi/setup/cloudflared.json: the SAME file setup/get-cloudflared.ps1
  // reads. Installed: <install>\setup\cloudflared.json (the bundle's __dirname is <install>\launcher\src).
  const tunnelHome = (): string => o.eemHome || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'EEM');
  const appDir = (): string => {
    const exe = process.env.EEM_APP_EXE || process.execPath;
    const d = path.dirname(exe);
    return path.basename(d).toLowerCase() === 'runtime' ? path.dirname(d) : d;
  };
  const tunnelOpts = o.tunnel || {};
  const tunnelCtl = tunnelMod.create({
    pin: tunnelOpts.pin,
    pinFiles: [path.join(repoRoot, 'setup', 'cloudflared.json'), path.join(appDir(), 'setup', 'cloudflared.json'), path.join(repoRoot, 'installer', 'bi', 'setup', 'cloudflared.json')],
    toolsDir: tunnelOpts.toolsDir || path.join(tunnelHome(), 'tools'),
    extraDirs: tunnelOpts.extraDirs || [path.join(appDir(), 'tools')],
    download: tunnelOpts.download, spawn: tunnelOpts.spawn, platform: tunnelOpts.platform, startTimeoutMs: tunnelOpts.startTimeoutMs,
    info: (m: string, d?: Record<string, unknown>) => log.info('launcher.' + m, d || {})
  });
  const stopTunnel = (): boolean => tunnelCtl.stop();
  cleanups.add(stopTunnel);
  /** The port the tunnel exposes: from the launcher's own settings, never from a request. Remote mode has no local server. */
  function tunnelPort(): { ok: true; port: number } | { ok: false; error: string } {
    const s = readSettings();
    if (s.netMode === 'remote') return { ok: false, error: 'remote-mode' };
    // The port the running managed server listens on, not the setting it may have been started under.
    let port = (lanChild && lanStartedPort) ? lanStartedPort : lanAttached ? lanAttached.port : s.lanPort;
    if (s.netMode !== 'lan') { try { port = Number(new URL(config.serverUrl).port); } catch (_) { port = 0; } }
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'no-local-server' };
    return { ok: true, port };
  }
  async function tunnelView(): Promise<Record<string, unknown>> {
    const v = await tunnelCtl.status();
    // hosting.json: what we run is published; what the game runs is shown (the panel and the app are two views).
    let owner = tunnelCtl.isRunning() ? 'app' : '';
    try {
      const h = await hostingStore.live();
      if (owner === 'app') {
        const want = { state: v.state === 'up' ? 'up' : 'starting', url: String(v.address || '') };
        if (h.owner === 'app' && h.pid === process.pid && (h.tunnel.state !== want.state || h.tunnel.url !== want.url)) {
          hostingStore.update((x) => { x.tunnel = { state: want.state as 'up' | 'starting', url: want.url, error: '' }; if (want.state === 'up') x.mode = 'tunnel'; });
        }
      } else if (h.owner && h.owner !== 'app' && h.tunnel.state !== 'stopped') {
        owner = h.owner;
        Object.assign(v, { state: h.tunnel.state === 'up' ? 'up' : h.tunnel.state, address: h.tunnel.url });
      } else if (h.owner === 'app' && h.pid === process.pid && h.tunnel.state !== 'stopped') {
        hostingStore.update((x) => { x.tunnel = { state: 'stopped', url: '', error: '' }; }); // ours ended
      }
    } catch (_) { /* the file is a view */ }
    const warnings: string[] = [];
    const tp = tunnelPort();
    if (v.state === 'up' && tp.ok) {
      const info = await probeInfo('http://127.0.0.1:' + tp.port);
      if (info.ok === true && info.requirePassword === false) warnings.push('no-password: anyone with this address can join a session that has no password');
    }
    return Object.assign(v, { port: tp.ok ? tp.port : 0, portError: tp.ok ? '' : tp.error, warnings, owner });
  }

  /** Start the bundled EEM server as a managed child, bound to the LAN. `onlyPort` = the local address the app already talks to. */
  async function startLan(onlyPort?: number): Promise<{ ok: boolean; error?: string; detail?: string; attached?: string; port?: number }> {
    const wanted = onlyPort === undefined ? readSettings().lanPort : onlyPort;
    let port = wanted;
    // ONE server per PC. The game's Host (or another app) already runs one: use it, start nothing.
    if (!lanChild) {
      const h = await hostingStore.live();
      if (h.owner && h.pid !== process.pid && h.server.state === 'running' && h.server.port) {
        lanAttached = { owner: h.owner, port: h.server.port, pid: h.pid };
        lanPortNote = h.server.port !== wanted ? 'attached-other-port' : '';
        adoptToken(h.server.tokenFile);
        applyNetMode();
        log.info('launcher.lan_attached', { owner: h.owner, port: h.server.port });
        return { ok: true, attached: h.owner, port: h.server.port };
      }
      if (h.stale) { try { hostingStore.update((x) => { x.owner = ''; x.pid = 0; x.server = { state: 'stopped', port: 0, lanAddrs: [], tokenFile: '' }; x.tunnel = { state: 'stopped', url: '', error: '' }; }); } catch (_) { /* a view */ } }
      // Not in hosting.json, but an EEM server answers on the port (left by a closed app or game, or an older
      // version that does not write the file): reuse it instead of dying on EADDRINUSE.
      if (!(await portFree(port))) {
        if ((await probeServer('http://127.0.0.1:' + port)).ok) {
          lanAttached = { owner: 'other', port, pid: 0 };
          lanPortNote = 'attached-existing';
          applyNetMode();
          log.info('launcher.lan_attached', { owner: 'other', port });
          return { ok: true, attached: 'other', port };
        }
        // A program that is not EEM holds it: the next free port, and the UI says so.
        let next = 0;
        for (let p = port + 1; p <= Math.min(port + 10, 65535) && !next; p++) if (await portFree(p)) next = p;
        if (!next) return { ok: false, error: 'lan-no-free-port', detail: 'ports ' + port + '-' + (port + 10) + ' are all used by other programs' };
        lanPortNote = 'moved:' + port;
        log.info('launcher.lan_port_moved', { from: port, to: next });
        port = next;
      }
    }
    // A child already running: reuse it when it is on the requested port (a retry, or the address
    // the app already talks to). A child left on ANOTHER port is moved, or the app would be told
    // "server started" while the address it talks to stays dead.
    if (lanChild) {
      // A child moved off a busy port ("moved:8090") still answers a request for that port.
      const samePort = lanStartedPort === port || lanPortNote === 'moved:' + port;
      const pr0 = await probeServer('http://127.0.0.1:' + lanStartedPort);
      if (samePort) {
        if (pr0.ok) return { ok: true, port: lanStartedPort };
        return waitLanReady(lanChild, lanStartedPort || port);
      }
      stopLan();
    }
    const entry = path.join(repoRoot, 'server', 'src', 'index.ts');
    if (!config.adminToken && tokenDirActive()) {
      // Same file the standalone server uses, so both agree on one token.
      try { const t = envfile.ensureTokenFile(userEnv(), os.homedir()); config.adminToken = t.token; tokenSource = 'file'; } catch (_) { /* fall back to a random one for this run */ }
    }
    lanToken = config.adminToken || crypto.randomBytes(18).toString('hex');
    // The file a party attaching to this server reads the token from (hosting.json names it; never the token).
    let tokenFileForOthers = '';
    try { const f = envfile.tokenFilePath(userEnv(), os.homedir()); if (tokenSource === 'file' && fs.readFileSync(f, 'utf8').trim() === lanToken) tokenFileForOthers = f; } catch (_) { /* none */ }
    let c: ChildLike;
    try {
      // Token via env, not argv: argv is visible to every process on the machine.
      // In a single executable build (eem-launcher.exe) process.execPath is the exe itself,
      // which carries the server too: --eem-server selects it. From source it is `node entry`.
      let isSea = false;
      try { isSea = require('node:sea').isSea() === true; } catch (_) { /* old Node: not a single executable */ }
      // Sidecar of the Tauri app: node.exe + the bundle, which also holds the server behind --eem-server.
      const lead = isSea ? ['--eem-server'] : bundleFile() ? [bundleFile(), '--eem-server'] : [entry];
      c = spawnFn(process.execPath, lead.concat(['--lan', '--port', String(port), '--data', path.join(config.dataDir, 'lan-server')]),
        { cwd: repoRoot, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: Object.assign({}, process.env, { EEM_ADMIN_TOKEN: lanToken, EEM_PORT: String(port) }) });
    } catch (e) {
      return { ok: false, error: 'lan-spawn-failed', detail: e instanceof Error ? e.message : String(e) };
    }
    lanChild = c;
    lanStartedPort = port;
    lanLog.length = 0;
    for (const st of [(c as { stdout?: { on?: (e: string, f: (d: unknown) => void) => void } }).stdout, (c as { stderr?: { on?: (e: string, f: (d: unknown) => void) => void } }).stderr]) {
      if (st && typeof st.on === 'function') st.on('data', pushLanLog);
    }
    if (!config.adminToken) config.adminToken = lanToken;
    if (typeof c.on === 'function') c.on('exit', () => { if (lanChild === c) { lanChild = null; lanStartedPort = 0; publishLan(false, ''); } });
    const r = await waitLanReady(c, port);
    if (r.ok) publishLan(true, tokenFileForOthers);
    return Object.assign(r, { port });
  }

  /** Wait for the LAN server child to answer. Slow on a first run: Windows asks whether to allow it. */
  async function waitLanReady(c: ChildLike, port: number): Promise<{ ok: boolean; error?: string; detail?: string }> {
    const deadline = Date.now() + (o.lanReadyMs || 10000);
    for (;;) {
      const pr = await probeServer('http://127.0.0.1:' + port);
      if (pr.ok) {
        // A foreign or leftover server may already own the port: our child then
        // dies on EADDRINUSE while the probe still succeeds. Let it settle, then
        // require that the child is still alive before calling this a success.
        await new Promise((r) => setTimeout(r, o.lanSettleMs !== undefined ? o.lanSettleMs : 500));
        if (!lanChild || lanChild !== c) return { ok: false, error: 'lan-exited', detail: 'the server process exited: port ' + port + ' is probably used by another server' };
        log.info('launcher.lan_started', { port });
        return { ok: true };
      }
      if (!lanChild) return { ok: false, error: 'lan-exited', detail: 'the server process exited (is port ' + port + ' already in use?)' };
      if (Date.now() > deadline) {
        // The child is alive but silent. On Windows that is almost always the firewall prompt (shown
        // behind other windows, or waiting for an administrator). Keep the child so a retry can just
        // wait again, instead of killing it and showing a raw error.
        if (process.platform === 'win32') return { ok: false, error: 'lan-firewall', detail: 'waiting for the Windows Firewall dialog: click Allow access (port ' + port + ', ' + pr.detail + ')' };
        stopLan();
        return { ok: false, error: 'lan-not-ready', detail: 'no answer on port ' + port + ' (' + pr.detail + ')' };
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  /** Before any server call: in LAN mode the managed server must be up. */
  async function ensureNet(): Promise<{ ok: boolean; error?: string; detail?: string }> {
    applyNetMode();
    if (readSettings().netMode === 'lan' && !lanChild) return startLan();
    return { ok: true };
  }

  /**
   * The web console and the server dashboard need a live server. When the address this app talks to is
   * THIS PC and nothing answers, start the bundled server on that same port, so the console never opens
   * on a dead page. A remote address is never started here: it is not our machine.
   *   -> {ok, started, url} | {ok:false, error, detail}
   */
  async function ensureLocalServer(): Promise<{ ok: boolean; started?: boolean; url?: string; error?: string; detail?: string }> {
    applyNetMode();
    // The game's server (hosting.json) may be on another port than the one this app talks to: attach to it.
    if (!lanChild && !lanAttached && serverIsLocal()) {
      const h = await hostingStore.live();
      if (h.owner && h.pid !== process.pid && h.server.state === 'running') {
        const r = await startLan(h.server.port);
        if (r.ok) return { ok: true, started: false, url: config.serverUrl };
      }
    }
    const pr = await probeServer(config.serverUrl);
    if (pr.ok) {
      // Something already answers on this PC's address: record it as attached (it is not ours to stop), so the
      // app shows it as running with its real port instead of "not running" next to a live server.
      if (!lanChild && !lanAttached && serverIsLocal()) {
        try { const u = new URL(config.serverUrl); const r = await startLan(Number(u.port) || 80); if (r.ok) return { ok: true, started: false, url: config.serverUrl }; } catch (_) { /* keep the plain answer */ }
      }
      return { ok: true, started: false, url: config.serverUrl };
    }
    if (!serverIsLocal()) {
      return { ok: false, error: 'remote-unreachable', detail: 'the server ' + config.serverUrl + ' does not answer' };
    }
    let port = 0;
    try {
      const u = new URL(config.serverUrl);
      port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
    } catch (_) { port = 0; }
    if (!Number.isInteger(port) || port < 1024 || port > 65535) port = readSettings().lanPort;
    const r = await startLan(port);
    if (!r.ok) return { ok: false, error: r.error, detail: r.detail };
    return { ok: true, started: true, url: config.serverUrl };
  }

  // ---- launch intent: how the game learns it must join a session -----------------
  // One file per Arma profile (-name): %LOCALAPPDATA%/EEM/intents/<profile>.json, or
  // default.json for a launch without -name. The extension is given profileName and
  // reads its own file, so two instances on one PC never race for a shared one.
  function intentPath(profile: string): string {
    const la = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const name = /^[A-Za-z0-9_]{1,24}$/.test(profile) ? profile : 'default';
    return path.join(la, 'EEM', 'intents', name + '.json');
  }
  function writeIntent(profile: string, intent: Record<string, unknown>): { ok: boolean; path: string; error?: string } {
    const file = intentPath(profile);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(intent), { mode: 0o600 });
      try { fs.chmodSync(tmp, 0o600); } catch (_) { /* not supported on this FS */ }
      fs.renameSync(tmp, file);
      return { ok: true, path: file };
    } catch (e) { return { ok: false, path: file, error: e instanceof Error ? e.message : String(e) }; }
  }
  function removeIntent(profile: string): void { try { fs.unlinkSync(intentPath(profile)); } catch (_) { /* none */ } }
  /** Push the current server choice to the running Arma addon (default profile) so app and game stay in step. */
  function pushServerToArma(): void {
    if (!armaRunning()) return;
    if (fs.existsSync(intentPath('default'))) return; // don't overwrite a pending join/host intent
    const ws = config.serverUrl.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
    writeIntent('default', { v: 1, role: 'server', serverUrl: ws, autoEden: false, lang: readSettings().edenLang, createdAt: Date.now() });
  }
  // An order lives as long as the extension will read it (15 min by file mtime) and
  // only the extension deletes it, when the game reads it. The launcher never deletes
  // an unread order (a game still loading would lose its join), not even on exit; it
  // only watches: the file disappearing means "the order was read" (see launchState).
  const INTENT_TTL_MS = 15 * 60 * 1000;

  function armaRunning(): boolean {
    if (o.isArmaRunning) return o.isArmaRunning();
    // EEM_MOD_SOURCES=none is the tests' switch for not reading the real machine.
    if (process.platform !== 'win32' || process.env.EEM_MOD_SOURCES === 'none') return false;
    try {
      const out = String(require('child_process').execFileSync('tasklist', ['/FI', 'IMAGENAME eq ' + ARMA_EXE, '/NH', '/FO', 'CSV'], { timeout: 4000, windowsHide: true, encoding: 'utf8' }));
      return out.toLowerCase().indexOf(ARMA_EXE) >= 0;
    } catch (_) { return false; }
  }

  // ---- mod / launch helpers --------------------------------------------------
  function knownModFolders(armaDir: string): Set<string> {
    const d = mods.describe(config.dataDir, armaDir, eemFolder(), modSources());
    const set = new Set<string>();
    for (const m of d.localMods) if (inst.validModName(m.folder)) set.add(m.folder.toLowerCase());
    set.add(eemFolder().toLowerCase());
    return set;
  }

  /**
   * Turn a requested argument list into the argv that is really used.
   * Flags come from a closed allowlist, -world= from a strict pattern, and
   * -mod= entries only if they are folders this launcher discovered. Everything
   * else is reported in `dropped` and never reaches Arma.
   */
  function buildArgv(requested: string[], armaDir: string, forcedMods?: string): { argv: string[]; dropped: string[] } {
    const known = knownModFolders(armaDir);
    const argv: string[] = [];
    const dropped: string[] = [];
    let modArgv = '';
    for (const raw of requested.slice(0, 24)) {
      const a = String(raw).trim();
      if (!a) continue;
      const low = a.toLowerCase();
      if (ALLOWED_FLAGS.has(low)) { argv.push(FLAG_CANON[low]); continue; }
      if (WORLD_RE.test(a)) { argv.push(a); continue; }
      if (low.startsWith('-mod=')) {
        const kept: string[] = [];
        for (const e of a.slice(5).split(';')) {
          const f = e.trim();
          if (inst.validModName(f) && known.has(f.toLowerCase()) && kept.indexOf(f) < 0) kept.push(f);
          else if (f) dropped.push('-mod=' + f);
        }
        modArgv = kept.join(';');
        continue;
      }
      dropped.push(a.slice(0, 80));
    }
    if (forcedMods !== undefined) modArgv = forcedMods;
    if (modArgv) argv.push('-mod=' + modArgv);
    return { argv, dropped };
  }

  /**
   * Start Arma. Steam first (launcher/src/steam.ts): steam.exe -applaunch 107410 -noLauncher <args>, so the
   * overlay and the ownership check work; -noLauncher skips the BI launcher and, without -useBE, BattlEye
   * stays off (the extension is unsigned and BattlEye would block it). Directly (arma3_x64.exe) when Steam
   * is not found, for a second instance, when the setting says so (launchVia), when the request asks for it
   * (`direct`), or when the last RPT showed BattlEye blocking the extension. Never arma3battleye.exe.
   */
  /** True when Steam is found but the Arma folder in use is not the one it installed. */
  function foreignArma(dir: string): boolean {
    const roots = steamRoots();
    if (!roots.length || !dir) return false;
    const sa = steamMod.steamArma(roots);
    return !sa || path.resolve(sa).toLowerCase() !== path.resolve(dir).toLowerCase();
  }

  function startArma(arma: { dir: string; exe: string }, argv: string[], forceDirect: boolean, second?: boolean): { via: 'steam' | 'direct'; pid: number; child: ChildLike | null; why: string } | null {
    // -beservice makes the game wait for BattlEye and -useBE asks the BI launcher for it: never passed.
    const clean = argv.filter((a) => !/^-(beservice|usebe)$/i.test(a));
    const exe = steamExePath();
    const plan = steamMod.launchPlan({ mode: forceDirect ? 'direct' : readSettings().launchVia, steamExe: exe, second: second === true, blocked: !!rptBlockHint(), foreign: foreignArma(arma.dir) });
    if (plan.via === 'steam') {
      // steam.exe hands the arguments to the game and exits at once: there is no game pid to follow here,
      // the launch state follows the intent file, the RPT and the server instead.
      const s = run(exe, steamMod.steamArgs(clean), true);
      if (s) return { via: 'steam', pid: 0, child: null, why: plan.why };
    }
    const c = run(arma.exe, clean, true);
    return c ? { via: 'direct', pid: c.pid || 0, child: c, why: plan.via === 'steam' ? 'Steam could not be started, so the game was started directly' : plan.why } : null;
  }

  type PlayStep = { name: string; ok: boolean; detail: string };
  type PlayBody = { sessionId?: unknown; code?: unknown; password?: unknown; direct?: unknown; editor?: unknown; world?: unknown; autoEden?: unknown; confirmRunning?: unknown; secondInstance?: unknown; profile?: unknown;
    role?: unknown; host?: unknown; title?: unknown; visibility?: unknown; maxPlayers?: unknown; fromOpenEden?: unknown; anyTerrain?: unknown; settings?: unknown; onlyIfRunning?: unknown };

  type PfCheck = { id: string; ok: boolean; level: 'ok' | 'warn' | 'fail'; detail: string; fix: string };

  /** The newest RPT of the real game, tail only. A previous BattlEye block is
   *  the one thing worth telling the user before they press Play again. */
  function rptDirectory(): string | null {
    return o.rptDir !== undefined ? o.rptDir : (process.env.EEM_MOD_SOURCES === 'none' ? null : process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Arma 3') : null);
  }
  function rptBlockHint(): string {
    const dir = rptDirectory();
    if (!dir) return '';
    try {
      const files = (fs.readdirSync(dir) as string[]).filter((f) => /\.rpt$/i.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
      if (!files.length) return '';
      const fd = fs.openSync(path.join(dir, files[0].f), 'r');
      try {
        const size = fs.fstatSync(fd).size;
        const len = Math.min(size, 1024 * 1024);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, size - len);
        const text = buf.toString('utf8');
        if (/Call extension 'EEM' could not be loaded/i.test(text)) {
          return /-beservice/i.test(text) ? 'the last session was started with BattlEye (-beservice) and the extension was blocked' : 'the last session could not load the EEM extension';
        }
      } finally { fs.closeSync(fd); }
    } catch (_) { /* no RPT to read */ }
    return '';
  }

  async function preflight(): Promise<{ ok: boolean; checks: PfCheck[] }> {
    const checks: PfCheck[] = [];
    const arma = resolveArma();
    if (!arma) {
      checks.push({ id: 'arma', ok: false, level: 'fail', detail: 'arma3_x64.exe not found (' + config.armaPath + ')', fix: 'Set the Arma 3 folder in the launcher (Installation), or start the launcher with --arma.' });
    } else {
      checks.push({ id: 'arma', ok: true, level: 'ok', detail: arma.exe, fix: '' });
      const eem = eemFolder();
      const st = inst.modStatus(arma.dir, srcPbo, eem, srcDll) as { installed: boolean; outdated: boolean; pboInstalled: boolean; extensionInstalled: boolean; extensionOutdated: boolean; staleRootDll: string | null };
      const view = modViewFor(arma.dir);
      if (view.kind === 'workshop') {
        // The game loads the Workshop copy as it is: the game-folder copy is not used, so it is not judged.
        const from = view.newer ? ' (a newer EEM ' + view.newer.version + ' is known: ' + view.newer.source + ', ' + view.newer.path + ')' : '';
        checks.push(view.newer
          ? { id: 'mod', ok: false, level: 'warn', detail: 'the Steam Workshop copy is EEM ' + (view.version || '?') + from, fix: 'Steam updates the Workshop copy: restart Steam, or set "EEM copy to load" to the app copy in Settings.' }
          : { id: 'mod', ok: true, level: 'ok', detail: 'the Steam Workshop copy, EEM ' + (view.version || '?') + (view.unused ? '; ' + view.unused.dir + ' (' + (view.unused.version || '?') + ') is not loaded' : ''), fix: '' });
        checks.push(view.installed
          ? { id: 'extension', ok: true, level: 'ok', detail: view.dir + '\\' + inst.EXT_NAME, fix: '' }
          : { id: 'extension', ok: false, level: 'fail', detail: inst.EXT_NAME + ' is missing from the Workshop copy ' + view.dir, fix: 'Let Steam verify the subscribed item (unsubscribe and subscribe again).' });
      } else if (!st.pboInstalled) checks.push({ id: 'mod', ok: false, level: 'fail', detail: eem + ' is not installed', fix: 'Press Install / update (Installation page); Play also does it.' });
      else if (view.newer) checks.push({ id: 'mod', ok: false, level: 'warn', detail: eem + ' is EEM ' + (view.version || '?') + '; EEM ' + view.newer.version + ' is known (' + view.newer.source + ', ' + view.newer.path + ')', fix: 'Press Install / update, or just Play (it refreshes the mod).' });
      else checks.push({ id: 'mod', ok: true, level: 'ok', detail: eem + ' is EEM ' + (view.version || '?') + (st.outdated ? ' (files differ from the build: Play refreshes them)' : ''), fix: '' });
      if (view.kind === 'workshop') { /* reported above */ } else if (!st.extensionInstalled) {
        checks.push({ id: 'extension', ok: false, level: 'fail', detail: inst.EXT_NAME + ' is missing from ' + eem, fix: fs.existsSync(srcDll) ? 'Press Install / update: the extension is copied into ' + eem + '.' : 'Build first (python tools/pack_pbo.py puts ' + inst.EXT_NAME + ' into build/@EEM), then Install / update.' });
      } else if (st.extensionOutdated) {
        checks.push({ id: 'extension', ok: false, level: 'warn', detail: inst.EXT_NAME + ' in ' + eem + ' differs from the build', fix: 'Press Install / update (close Arma first: it locks the DLL).' });
      } else checks.push({ id: 'extension', ok: true, level: 'ok', detail: eem + '\\' + inst.EXT_NAME, fix: '' });
      if (st.staleRootDll) {
        checks.push({ id: 'rootDll', ok: false, level: 'warn', detail: 'stale ' + st.staleRootDll + ' in the game root', fix: 'Delete that file by hand: it may shadow the copy shipped in ' + eem + '. The launcher never deletes it.' });
      }
    }
    const hint = rptBlockHint();
    const plan = steamMod.launchPlan({ mode: readSettings().launchVia, steamExe: steamExePath(), second: false, blocked: !!hint, foreign: arma ? foreignArma(arma.dir) : false });
    const how = plan.via === 'steam' ? 'Play starts the game through Steam with -noLauncher, BattlEye off' : 'Play starts arma3_x64.exe directly, BattlEye off (' + plan.why + ')';
    checks.push(hint
      ? { id: 'battleye', ok: false, level: 'warn', detail: how + '; but ' + hint, fix: 'Start the game with Play, not from the Arma 3 Launcher with BattlEye on. If you start it yourself: untick BattlEye in the Arma 3 Launcher (Parameters > Advanced), or start it from Steam with -noLauncher. See docs/TROUBLESHOOTING.md.' }
      : { id: 'battleye', ok: true, level: 'ok', detail: how, fix: '' });
    if (arma) {
      const ch = eemChoice(arma.dir);
      // Copies that differ are only a problem when the one the game loads is not the newest: an old,
      // unused @EEM next to a current Workshop copy is information, never a reason to block Play.
      const stale = modViewFor(arma.dir).outdated;
      checks.push({ id: 'eem-copy', ok: !!ch.chosen, level: ch.chosen ? (ch.mismatch && stale ? 'warn' : 'ok') : 'fail', detail: ch.reason + (ch.mismatch ? '; ' + ch.mismatch : ''), fix: ch.mismatch && stale ? 'Keep one EEM: unsubscribe the old Workshop item or press Install / update so every copy matches.' : '' });
    }
    try {
      const r = await callServer(config.serverUrl, 'GET', '/health');
      checks.push(r.status === 200
        ? { id: 'server', ok: true, level: 'ok', detail: config.serverUrl, fix: '' }
        : { id: 'server', ok: false, level: 'fail', detail: config.serverUrl + ' answered HTTP ' + r.status, fix: 'Check the EEM server logs; the URL may point at something else.' });
    } catch (e) {
      checks.push({ id: 'server', ok: false, level: 'fail', detail: config.serverUrl + ' unreachable (' + (e instanceof Error ? e.message : String(e)) + ')', fix: 'Start the EEM server (node server/src/index.ts) or fix the URL.' });
    }
    return { ok: checks.every((c) => c.level !== 'fail'), checks };
  }

  // ---- launch progress: what happened to the last Play, step by step ----------------
  // Sources, all read on demand (GET /api/launch/state), nothing polls by itself:
  //   spawned      the process was started (or, with an open Eden, the order written)
  //   intent-read  the order file is gone: the extension read it (it deletes the file)
  //   eden-open    the addon wrote `[EEM] launch: eden-open` in the RPT
  //   joined       the server lists this player in the session, or the addon wrote
  //                `[EEM] launch: in-session <id>`
  //   failed       the addon wrote `[EEM] launch: failed <code> | <text>` (terrain plan,
  //                socket, refused request), the process exited, or nothing happened
  //                within the timeout. A later success still wins over a timeout.
  type LaunchRole = 'join' | 'host' | 'solo' | 'none';
  interface IntentSpec {
    role: 'join' | 'host' | 'solo'; serverUrl: string; sessionId: string; code: string; world: string; autoEden: boolean;
    instance: 'main' | 'second'; title: string; visibility: string; maxPlayers: number; password: string;
  }
  interface LaunchRec {
    profile: string; pid: number; processStart: number; spawnedAt: number; role: LaunchRole; spec: IntentSpec | null;
    intentAt: number; sessionId: string; code: string; world: string; exited: boolean; exitCode: number | null;
    markerSkip: number; viaOpenEden: boolean; shown: string; since: number; body: PlayBody;
    seen: { read: number; eden: number; joined: number; failed: { reason: string; detail: string } | null };
  }
  let launch: LaunchRec | null = null;
  const LAUNCH_TIMEOUT_MS = typeof o.launchTimeoutMs === 'number' && o.launchTimeoutMs > 0 ? o.launchTimeoutMs : 180000;
  const KEEP_OPEN_HINT = 'Keep this launcher open. Click the Arma window and leave it in front until Eden is open (1-2 min).';
  /** Creator tokens of sessions this launcher created over HTTP, so an empty one can be closed. Never sent to a page. */
  const creatorTokens = new Map<string, string>();

  /** The `[EEM] launch: ...` lines of the game's RPT written by this launch. */
  function rptMarkers(L: LaunchRec): string[] {
    const dir = rptDirectory();
    if (!dir) return [];
    try {
      const files = (fs.readdirSync(dir) as string[]).filter((f) => /\.rpt$/i.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).filter((x) => x.t >= L.processStart - 5000).sort((a, b) => b.t - a.t);
      if (!files.length) return [];
      const fd = fs.openSync(path.join(dir, files[0].f), 'r');
      try {
        const size = fs.fstatSync(fd).size;
        const len = Math.min(size, 2 * 1024 * 1024);
        const buf = Buffer.alloc(len);
        fs.readSync(fd, buf, 0, len, size - len);
        const out: string[] = [];
        const re = /\[EEM\] launch: ([^\r\n]{1,300})/g;
        const text = buf.toString('utf8');
        let m: RegExpExecArray | null;
        while ((m = re.exec(text))) out.push(m[1].trim());
        return out.slice(L.markerSkip);
      } finally { fs.closeSync(fd); }
    } catch (_) { return []; }
  }
  function markerCount(L: LaunchRec): number {
    const keep = L.markerSkip;
    L.markerSkip = 0;
    const n = rptMarkers(L).length;
    L.markerSkip = keep;
    return n;
  }

  const FAIL_TEXT: Record<string, string> = {
    timeout: 'Not joined yet. Check Eden: the Arma window may be waiting, or Eden is open but not in the session.',
    'arma-exited': 'Arma closed before the session was joined.',
    'world-ask': 'Eden is open on another terrain and the scenario is not empty, so it was not replaced. Empty the scenario or save it, then press Retry.',
    'world-giveup': 'The terrain could not be switched after two tries. Open Eden on the right terrain, then press Retry.',
    'world-missing': 'The session\'s terrain is not installed on this PC (missing map mod?).',
    'world-switch-failed': 'Eden could not be closed to switch terrain.',
    'server-unreachable': 'The game could not reach the EEM server.',
    refused: 'The server refused the request.',
    'no-answer': 'The server did not answer the join.'
  };

  async function launchState(): Promise<Record<string, unknown>> {
    const L = launch;
    if (!L) return { state: 'idle', since: 0, keepOpen: false, canRetry: false, canCloseSession: false };
    const now = Date.now();
    // 1. The order: its file disappearing is the extension having read it.
    if (L.intentAt && !L.seen.read) {
      const f = intentPath(L.profile);
      if (!fs.existsSync(f)) L.seen.read = now;
      else {
        try {
          const cur = Number((JSON.parse(fs.readFileSync(f, 'utf8')) as { createdAt?: unknown }).createdAt) || 0;
          if (cur && cur !== L.intentAt) L.seen.read = now; // a newer order replaced ours
        } catch (_) { /* being written: not read */ }
      }
    }
    // 2. The game's own words.
    for (const m of rptMarkers(L)) {
      if (m === 'eden-open') { if (!L.seen.eden) L.seen.eden = now; if (!L.seen.read) L.seen.read = now; L.seen.failed = null; }
      else if (m.indexOf('in-session') === 0) {
        if (!L.seen.joined) L.seen.joined = now;
        const sid = m.slice(10).trim();
        if (/^[A-Za-z0-9_-]{1,64}$/.test(sid)) L.sessionId = sid;
        L.seen.failed = null;
      } else if (m.indexOf('failed') === 0) {
        const rest = m.slice(6).trim();
        const bar = rest.indexOf('|');
        const code = (bar >= 0 ? rest.slice(0, bar) : rest).trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'failed';
        const text = bar >= 0 ? rest.slice(bar + 1).trim().slice(0, 240) : '';
        L.seen.failed = { reason: code, detail: text };
        if (!L.seen.read) L.seen.read = now;
      }
    }
    // 3. The server: is this player listed in the session?
    if (!L.seen.joined && (L.role === 'join' || L.role === 'host') && (L.code || L.sessionId)) {
      const nm = readIdentity().name.toLowerCase();
      if (nm) {
        try {
          const q = L.code ? 'code=' + encodeURIComponent(L.code) : 'sessionId=' + encodeURIComponent(L.sessionId);
          const r = await callServer(config.serverUrl, 'GET', '/v1/session/members?' + q);
          const players = ((r.json || {}) as { players?: { name?: unknown }[] }).players || [];
          if (players.some((x) => x && typeof x.name === 'string' && x.name.toLowerCase() === nm)) { L.seen.joined = Date.now(); L.seen.failed = null; }
        } catch (_) { /* the server is the launcher's own concern elsewhere */ }
      }
    }
    // 4. Decide.
    let state = 'spawned';
    let reason = '';
    let detail = '';
    if (L.seen.joined) state = 'joined';
    else if (L.seen.failed) { state = 'failed'; reason = L.seen.failed.reason; detail = L.seen.failed.detail; }
    else if (L.exited) { state = 'failed'; reason = 'arma-exited'; detail = 'exit code ' + String(L.exitCode); }
    else {
      state = L.seen.eden ? 'eden-open' : (L.seen.read ? 'intent-read' : 'spawned');
      const done = L.role === 'none' || (L.role === 'solo' && L.seen.eden);
      if (!done && (now - L.spawnedAt) > LAUNCH_TIMEOUT_MS) { state = 'failed'; reason = 'timeout'; detail = 'not joined yet, check Eden'; }
    }
    const key = state + ':' + reason;
    if (L.shown !== key) { L.shown = key; L.since = now; }
    let message = '';
    if (state === 'failed') message = FAIL_TEXT[reason] || ('The launch failed: ' + reason + (detail ? ' (' + detail + ')' : ''));
    else if (state === 'joined') message = 'In the session' + (L.sessionId ? ' ' + L.sessionId : '') + '.';
    else if (L.role === 'none') message = 'Arma will open on the main menu.';
    else if (state === 'eden-open') message = L.role === 'solo' ? 'Eden is open.' : 'Eden is open; joining the session.';
    else if (state === 'intent-read') message = 'Arma read the launch order; opening Eden.';
    else message = L.viaOpenEden ? 'The order was sent to your open Eden; it picks it up within a few seconds.' : 'Arma is starting (1-2 min). Click the Arma window and leave it alone.';
    const canClose = !!(L.sessionId && creatorTokens.has(L.sessionId));
    return {
      state, reason: reason || undefined, detail: detail || undefined, message, since: L.since,
      role: L.role, sessionId: L.sessionId, code: L.code, world: L.world, pid: L.pid, viaOpenEden: L.viaOpenEden,
      startedAt: L.spawnedAt, elapsedMs: now - L.spawnedAt, timeoutMs: LAUNCH_TIMEOUT_MS,
      steps: { spawned: L.spawnedAt, intentRead: L.seen.read || 0, edenOpen: L.seen.eden || 0, joined: L.seen.joined || 0 },
      keepOpen: state !== 'joined' && L.role !== 'none' && !(L.role === 'solo' && state === 'eden-open'),
      hint: KEEP_OPEN_HINT,
      canRetry: L.role !== 'none' && state !== 'joined',
      canCloseSession: canClose && state !== 'joined'
    };
  }

  /** Best effort: bring the Arma window to the front a few times while the launch is young. */
  function scheduleFocus(L: LaunchRec): void {
    if (!L.pid || L.pid < 1 || !Number.isInteger(L.pid)) return;
    const doFocus: ((pid: number) => void) | null = o.focusArma
      ? o.focusArma
      : (process.platform === 'win32' && !o.spawn && process.env.EEM_MOD_SOURCES !== 'none'
        ? (pid) => { run('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', '(New-Object -ComObject WScript.Shell).AppActivate(' + String(pid) + ') | Out-Null'], false); }
        : null);
    if (!doFocus) return;
    for (const ms of [8000, 25000, 60000]) {
      const t = setTimeout(() => { if (launch === L && !L.seen.joined && !L.exited) { try { doFocus(L.pid); } catch (_) { /* cosmetic */ } } }, ms);
      if (t && typeof (t as { unref?: () => void }).unref === 'function') (t as { unref: () => void }).unref();
    }
  }

  /** Trade a password for a one-shot ticket: the order file never holds the password. */
  async function ticketFor(password: string): Promise<{ ok: boolean; ticket?: string; error?: string; detail?: string }> {
    try {
      const r = await callServer(config.serverUrl, 'POST', '/v1/ticket', { password });
      const t = ((r.json || {}) as { ticket?: unknown }).ticket;
      if (r.status === 200 && typeof t === 'string' && /^tkt_[0-9a-f]{24}$/.test(t)) return { ok: true, ticket: t };
      return { ok: false, error: 'ticket-unsupported', detail: 'this EEM server cannot issue launch tickets (too old?): a session password is never written to disk, so update the server' };
    } catch (e) { const f = netFailure(e); return { ok: false, error: f.error, detail: f.detail }; }
  }

  /** Write the order for a spec. The password, if any, goes in as a ticket. */
  async function writeSpecIntent(spec: IntentSpec, profile: string): Promise<{ ok: boolean; createdAt: number; error?: string; detail?: string }> {
    const idn = readIdentity();
    const now = Date.now();
    // lang: the language of EEM inside Eden, '' = follow the game (the addon reads it; AGENTS.md 4.25).
    const intent: Record<string, unknown> = { v: 1, role: spec.role, name: idn.name, color: idn.color, autoEden: spec.autoEden, world: spec.world, instance: spec.instance, lang: readSettings().edenLang, createdAt: now, expiresAt: now + INTENT_TTL_MS };
    if (spec.role !== 'solo') {
      intent.serverUrl = spec.serverUrl;
      if (spec.sessionId) intent.sessionId = spec.sessionId;
      if (spec.code) intent.code = spec.code;
    } else intent.edenOnly = true;
    if (spec.role === 'host') { intent.title = spec.title; intent.visibility = spec.visibility; intent.maxPlayers = spec.maxPlayers; }
    if (spec.password) {
      const t = await ticketFor(spec.password);
      if (!t.ok) return { ok: false, createdAt: 0, error: t.error, detail: t.detail };
      intent.ticket = t.ticket;
    }
    const w = writeIntent(profile, intent);
    if (!w.ok) return { ok: false, createdAt: 0, error: 'intent-failed', detail: String(w.error) };
    // History for "Report a problem". The order file is deleted by the game when read,
    // so without this line nobody can tell afterwards what the game was told to do.
    // Secrets (ticket, join code) are not written.
    try {
      const keep: Record<string, unknown> = Object.assign({ at: new Date(now).toISOString(), profile }, intent);
      delete keep.ticket; delete keep.code;
      fs.appendFileSync(path.join(config.dataDir, 'launch-intents.log'), JSON.stringify(keep) + '\n');
    } catch (_) { /* history is best effort */ }
    return { ok: true, createdAt: now };
  }

  /** The whole Play pipeline: check -> install -> build -mod= -> start -> report. */
  async function play(body: PlayBody): Promise<{ status: number; body: Record<string, unknown> }> {
    const steps: PlayStep[] = [];
    const fail = (status: number, error: string, extra?: Record<string, unknown>): { status: number; body: Record<string, unknown> } =>
      ({ status, body: Object.assign({ ok: false, error, steps }, extra || {}) });

    const arma = resolveArma();
    if (!arma) {
      steps.push({ name: 'arma', ok: false, detail: 'arma3_x64.exe not found (' + config.armaPath + ')' });
      return fail(400, 'arma-not-found');
    }
    steps.push({ name: 'arma', ok: true, detail: arma.exe });

    const wantsSession = (typeof body.sessionId === 'string' && body.sessionId !== '') || (typeof body.code === 'string' && body.code !== '');
    const isHost = !wantsSession && (body.role === 'host' || body.host === true);
    const role: 'join' | 'host' | 'solo' = wantsSession ? 'join' : (isHost ? 'host' : 'solo');
    const settings = readSettings();
    // A session launch opens Eden when `autoEden` is on. A solo Play opens it only when the person
    // turned on "Start directly in Eden" (edenDirect, off by default) or asked for it in this request.
    const soloEden = role === 'solo' && (settings.edenDirect === true || body.editor === true);
    // "Open Eden directly" is chosen per launch (checkbox, default on). An explicit value in the request
    // wins over the saved default for a session launch; solo keeps its own opt-in.
    const autoEden = body.autoEden !== false && body.editor !== false && (role === 'solo' ? soloEden : (body.autoEden === true ? true : settings.autoEden));

    // A host chooses a concrete terrain: nobody can join a session whose terrain is "whatever".
    const hostSettings = isHost ? lobbySettings(body as Record<string, unknown>) : {};
    const hostWorld = isHost && typeof hostSettings.world === 'string' ? hostSettings.world : '';
    if (isHost && (!hostWorld || !/^[A-Za-z0-9_]{1,40}$/.test(hostWorld)) && autoEden) {
      steps.push({ name: 'world', ok: false, detail: 'a host must choose a terrain' });
      return fail(400, 'world-required', { message: 'Choose the terrain the session is played on before hosting.', suggested: 'Stratis' });
    }

    // 0. The server this launch talks to: the managed LAN server is started now.
    const net = await ensureNet();
    steps.push({ name: 'server', ok: net.ok, detail: net.ok ? config.serverUrl : String(net.detail || net.error) });
    if (!net.ok) return fail(502, String(net.error || 'server-unavailable'));

    // The game refuses an address its own validator refuses, then silently uses 127.0.0.1.
    if (role !== 'solo') {
      const prob = gameUrlProblem(String(config.serverUrl || '').replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://'));
      if (prob) {
        steps.push({ name: 'server', ok: false, detail: prob });
        return fail(400, 'bad-game-url', { message: prob });
      }
    }

    // 1. The session, if one was named. Asked of the real server first, so a wrong
    //    code or password is reported before a two minute game start.
    let joinCode = '';
    let joinSession = '';
    let sessionWorld = '';
    let sessionMods: Record<string, unknown>[] = [];
    if (wantsSession) {
      const payload: Record<string, unknown> = Object.assign({}, identityFields());
      if (typeof body.code === 'string' && body.code) payload.code = body.code.trim().slice(0, 16);
      if (typeof body.sessionId === 'string' && body.sessionId) payload.sessionId = body.sessionId.slice(0, 64);
      if (typeof body.password === 'string') payload.password = body.password;
      try {
        const r = await callServer(config.serverUrl, 'POST', '/v1/join', payload);
        const j = (r.json || {}) as { error?: string; detail?: string; sessionId?: string; code?: string; requiredMods?: unknown };
        if (r.status !== 200 || j.error) {
          steps.push({ name: 'session', ok: false, detail: String(j.detail || j.error || 'HTTP ' + r.status) });
          return fail(r.status === 200 ? 409 : r.status, String(j.error || 'join-refused'));
        }
        joinSession = String(j.sessionId || payload.sessionId || '');
        joinCode = String(j.code || payload.code || '');
        steps.push({ name: 'session', ok: true, detail: joinSession || joinCode });
        // The terrain and the required mods come with the join answer (a private
        // session is not in the public listing, so this is the only source for it).
        const jw = cleanWorld((j as { world?: unknown }).world);
        if (jw) sessionWorld = jw;
        if (Array.isArray(j.requiredMods)) sessionMods = j.requiredMods as Record<string, unknown>[];
        // An older server does not say: the public listing may.
        if (!sessionWorld || !sessionMods.length) {
          try {
            const ls = await callServer(config.serverUrl, 'GET', '/v1/sessions');
            const rows = ((ls.json || {}) as { lobbies?: Record<string, unknown>[]; sessions?: Record<string, unknown>[] });
            const row = (rows.lobbies || rows.sessions || []).find((x) => x && x.sessionId === joinSession);
            if (row) {
              const lw = cleanWorld(row.world !== undefined ? row.world : row.map);
              if (lw && !sessionWorld) sessionWorld = lw;
              if (!sessionMods.length && Array.isArray(row.requiredMods)) sessionMods = row.requiredMods as Record<string, unknown>[];
            }
          } catch (_) { /* the listing is a convenience */ }
        }
      } catch (e) {
        const f = netFailure(e);
        steps.push({ name: 'session', ok: false, detail: f.detail });
        return fail(502, f.error, { message: f.detail });
      }

      // An Eden that is already running and listening is placed in the session,
      // and nothing is launched: a second Arma would be worse than useless.
      if (serverToken()) {
        try {
          const cl = await callServer(config.serverUrl, 'GET', '/admin/api/clients', undefined, serverToken());
          const list = ((cl.json || {}) as { clients?: { clientId?: string; listening?: boolean }[] }).clients || [];
          const target = list.find((c) => c && c.listening && typeof c.clientId === 'string');
          if (target && target.clientId) {
            const placed = await callServer(config.serverUrl, 'POST', '/v1/client/join',
              { clientId: target.clientId, sessionId: joinSession || undefined, code: joinCode || undefined }, serverToken());
            const pj = (placed.json || {}) as { ok?: boolean; error?: string };
            if (placed.status === 200 && pj.ok !== false && !pj.error) {
              steps.push({ name: 'place', ok: true, detail: 'a running Eden client was placed in the session' });
              return { status: 200, body: { ok: true, launched: false, placed: true, sessionId: joinSession, code: joinCode, steps } };
            }
            steps.push({ name: 'place', ok: false, detail: String(pj.error || 'HTTP ' + placed.status) });
            // A refused token is a configuration fault, not "no client": launching a
            // second Arma on top of a running one would hide it.
            if (placed.status === 401 || placed.status === 403 || pj.error === 'admin-denied') {
              return fail(403, 'admin-denied');
            }
          }
        } catch (_) { /* no client to place: fall through to launching */ }
      }
    }

    // Terrain: a joiner opens the session's terrain (the server's word wins over the
    // caller's), a host the one chosen, a solo launch the caller's or the empty world.
    const world = role === 'join' ? (sessionWorld || cleanWorld(body.world)) : (role === 'host' ? hostWorld : (cleanWorld(body.world) || (role === 'solo' && soloEden ? settings.edenWorld : '')));
    let worldOk = /^[A-Za-z0-9_]{1,40}$/.test(world) ? world : '';
    if (world && !worldOk) steps.push({ name: 'world', ok: true, detail: 'ignored: ' + world.slice(0, 40) + ' is not a valid terrain name' });
    // The exact CfgWorlds spelling (altis -> Altis, vr -> VR): what -world= and the intent carry.
    // A terrain this machine does not have (no official class, no @mod with that .wrp) is only
    // playable if one of the session's required mods is installed; otherwise Eden would open on
    // some other map, so a join is refused here with the reason (override: anyTerrain).
    let worldKnown = false;
    if (worldOk) {
      const canon = canonicalWorld(arma.dir, worldOk);
      worldKnown = canon.known;
      if (canon.world !== worldOk) steps.push({ name: 'world', ok: true, detail: 'terrain spelled as the game knows it: ' + worldOk + ' -> ' + canon.world });
      worldOk = canon.world;
      if (!worldKnown) {
        const kn = knownModFolders(arma.dir);
        const haveMod = sessionMods.some((m) => kn.has(String((m && (m.mod || m.name)) || '').toLowerCase()));
        if (!haveMod && role === 'join' && autoEden && body.anyTerrain !== true) {
          steps.push({ name: 'world', ok: false, detail: 'terrain ' + worldOk + ' is not installed and no required mod provides it' });
          return fail(409, 'world-missing', { message: 'The terrain ' + worldOk + ' is not installed on this PC (no official map and no enabled mod provides it). Install or enable the map mod, then join again.', world: worldOk, sessionId: joinSession, code: joinCode });
        }
        steps.push({ name: 'world', ok: true, detail: 'WARNING terrain ' + worldOk + ' not found in the game files or @mods; relying on the session mods' });
      }
    }
    if (role === 'join' && autoEden && !worldOk && body.anyTerrain !== true) {
      steps.push({ name: 'world', ok: false, detail: 'the session does not say which terrain it is played on' });
      return fail(409, 'world-unknown', { message: 'This session does not say which terrain it uses, so Eden cannot be opened on the right one. Ask the host, or start Eden on the terrain yourself and join from there.', sessionId: joinSession, code: joinCode });
    }

    // 1b. A second Arma on top of a running one is never started. The order goes to
    //     the Eden that is already open instead, when the caller asks for that.
    const second = body.secondInstance === true;
    const running = armaRunning();
    // The command line (eem host / eem join) acts on the game that is running and never
    // starts one: a typed command must not open a 2 minute game start by surprise.
    if (body.onlyIfRunning === true && !running) {
      steps.push({ name: 'running', ok: false, detail: 'Arma 3 is not running' });
      return fail(409, 'arma-not-running', { message: 'Arma 3 is not running, so there is no Eden to send this to. Start it from the launcher (Play), or from the command line with --launch.' });
    }
    const toOpenEden = running && !second && body.fromOpenEden === true && role !== 'solo';
    if (running && !second && !toOpenEden) {
      steps.push({ name: 'running', ok: false, detail: 'Arma 3 is already running' });
      return fail(409, 'arma-running', role === 'solo'
        ? { message: 'Arma 3 is already running.' }
        : { offer: 'join-from-open-eden', message: 'Arma 3 is already running. Join from the Eden that is open (nothing is started), or close Arma first.', sessionId: joinSession, code: joinCode });
    }
    const intentProfile = second ? (typeof body.profile === 'string' && /^[A-Za-z0-9_]{1,24}$/.test(body.profile) ? body.profile : 'EEM2') : '';
    if (second && fs.existsSync(intentPath(intentProfile))) {
      // This profile's intent file is read once: launching again would overwrite
      // an order the game has not read yet.
      steps.push({ name: 'running', ok: false, detail: 'the first instance has not read its launch order yet' });
      return fail(409, 'intent-pending');
    }

    // 2. The mod must be installed, COMPLETE (PBO + extension DLL) and current.
    //    Missing extension = every callExtension fails = 'server OFFLINE'.
    const eem = eemFolder();
    const st = inst.modStatus(arma.dir, srcPbo, eem, srcDll) as { installed: boolean; outdated: boolean; extensionInstalled: boolean; staleRootDll: string | null };
    // Steam first: a subscribed Workshop copy is loaded as it is (Steam keeps it current) and the game
    // folder copy is not touched, so only ONE EEM is on the command line.
    const choice = eemChoice(arma.dir);
    const wsCopy = choice.chosen && choice.chosen.kind === 'workshop' ? choice.chosen : null;
    steps.push({ name: 'eem-copy', ok: !!choice.chosen, detail: choice.reason });
    if (choice.mismatch) steps.push({ name: 'eem-copy', ok: true, detail: 'WARNING ' + choice.mismatch });
    if (!toOpenEden && wsCopy) {
      steps.push({ name: 'install', ok: true, detail: 'the Steam Workshop copy is used; ' + eem + ' in the game folder is left as it is' });
    } else if (!toOpenEden) {
      if (!st.installed || st.outdated) {
        if (fs.existsSync(srcPbo)) {
          const r = inst.installMod(arma.dir, srcPbo, eem, srcDll) as { ok: boolean; steps: PlayStep[] };
          for (const s of r.steps) steps.push({ name: 'install.' + s.name, ok: s.ok, detail: s.detail });
          if (!r.ok) return fail(500, 'install-failed');
        } else if (!st.installed) {
          steps.push({ name: 'install', ok: false, detail: eem + ' is not installed (or lacks ' + inst.EXT_NAME + ') and there is no build to install from (' + srcPbo + ')' });
          return fail(409, 'mod-not-installed');
        } else {
          steps.push({ name: 'install', ok: true, detail: eem + ' is older than the build but there is no built PBO to refresh it' });
        }
      } else {
        steps.push({ name: 'install', ok: true, detail: eem + ' is up to date' });
      }
      if (st.staleRootDll) {
        steps.push({ name: 'root-dll', ok: true, detail: 'WARNING a stale ' + st.staleRootDll + ' in the game root may shadow the mod copy; delete it by hand' });
      }
    }

    // 3. -mod= from the enabled set, plus the flags this launcher allows.
    const d = mods.describe(config.dataDir, arma.dir, eem, modSources());
    // Display mode: Arma uses the player's own profile (fullscreen, resolution) unless Windowed is switched on
    // in Settings. A stale -window left in the saved extra arguments is dropped when it is off.
    const windowed = readSettings().windowed === true;
    const wantFlags = DEFAULT_PLAY_FLAGS.filter((f) => f !== '-editor' && !f.startsWith('-world=')).concat((d.extraArgs || []).filter((a: string) => windowed || a.toLowerCase() !== '-window'));
    if (windowed && !wantFlags.some((f: string) => f.toLowerCase() === '-window')) wantFlags.push('-window');
    if (autoEden) { wantFlags.push('-editor'); wantFlags.push('-world=' + (worldOk || 'empty')); }
    // Mods: the enabled set, plus the terrain's mod and the session's required
    // mods that this machine has but the user left off.
    let modArg = d.modArg;
    if (wsCopy) {
      // The Workshop folder replaces the game-folder @EEM; any other entry naming the same folder is dropped.
      const rest = modArg.split(';').filter((x: string) => x && x.toLowerCase() !== eem.toLowerCase() && path.resolve(arma.dir, x).toLowerCase() !== wsCopy.dir.toLowerCase());
      modArg = [wsCopy.dir].concat(rest).join(';');
    }
    const have = new Set<string>(modArg.split(';').map((x) => x.toLowerCase()));
    const addMod = (f: string): void => {
      // EEM is already the first entry (the chosen copy): a session listing @EEM never adds a second one.
      if (/^@eem(?:[-_ ]?test)?$/i.test(f)) return;
      if (f && inst.validModName(f) && !have.has(f.toLowerCase())) { modArg = modArg ? modArg + ';' + f : f; have.add(f.toLowerCase()); steps.push({ name: 'mods', ok: true, detail: 'added ' + f + ' (required by the session)' }); }
    };
    const known = knownModFolders(arma.dir);
    const tr = worldOk ? (mods.scanTerrains(arma.dir).find((x) => x.world.toLowerCase() === worldOk.toLowerCase()) || null) : null;
    if (tr && tr.source === 'mod' && tr.mod) addMod(tr.mod);
    const missing: string[] = [];
    for (const m of sessionMods) {
      const nm = String((m && (m.mod || m.name)) || '');
      if (!nm) continue;
      if (known.has(nm.toLowerCase())) addMod(nm); else missing.push(nm);
    }
    if (missing.length) steps.push({ name: 'mods', ok: true, detail: 'WARNING required mods not found on this machine: ' + missing.slice(0, 8).join(', ') });
    const built = buildArgv(wantFlags, arma.dir, modArg);
    if (second) {
      built.argv.push('-name=' + intentProfile);
    }
    steps.push({ name: 'mods', ok: true, detail: d.onCommandLine + ' enabled mod(s) + ' + eem + ' -> ' + modArg });
    if (built.dropped.length) steps.push({ name: 'flags', ok: true, detail: 'ignored: ' + built.dropped.join(' ') });

    // 3b. The launch order the game reads once at start. Every launch that opens Eden
    //     writes one (solo too: it is what carries Eden past the Welcome screen).
    //     With the setting off and no session there is nothing to ask of the game.
    const writeOrder = role !== 'solo' || autoEden;
    const spec: IntentSpec | null = writeOrder ? {
      role, serverUrl: gameUrl(config.serverUrl), sessionId: joinSession, code: joinCode, world: worldOk, autoEden,
      instance: second ? 'second' : 'main',
      title: typeof hostSettings.title === 'string' ? hostSettings.title.slice(0, 48) : '',
      visibility: hostSettings.visibility === 'private' ? 'private' : 'public',
      maxPlayers: typeof hostSettings.maxPlayers === 'number' ? hostSettings.maxPlayers : 8,
      password: typeof body.password === 'string' && body.password ? body.password : (typeof hostSettings.password === 'string' ? hostSettings.password : '')
    } : null;
    let intentAt = 0;
    if (spec) {
      const w = await writeSpecIntent(spec, intentProfile);
      steps.push({ name: 'intent', ok: w.ok, detail: w.ok ? 'launch order written for the game' : String(w.detail || w.error) });
      if (!w.ok) return fail(w.error === 'intent-failed' ? 500 : 409, String(w.error), { message: w.detail });
      intentAt = w.createdAt;
    } else {
      steps.push({ name: 'intent', ok: true, detail: 'none: Arma will open on the main menu' });
    }

    const rec: LaunchRec = {
      profile: intentProfile, pid: 0, processStart: Date.now(), spawnedAt: Date.now(), role: spec ? spec.role : 'none', spec, intentAt,
      sessionId: joinSession, code: joinCode, world: worldOk, exited: false, exitCode: null, markerSkip: 0, viaOpenEden: toOpenEden,
      shown: '', since: Date.now(), body, seen: { read: 0, eden: 0, joined: 0, failed: null }
    };

    // 4. Start it, or, for an Eden that is already open, leave the order for it.
    if (toOpenEden) {
      launch = rec;
      rec.markerSkip = markerCount(rec);
      steps.push({ name: 'launch', ok: true, detail: 'no new Arma: the order was left for the open Eden' });
      return { status: 200, body: { ok: true, launched: false, viaOpenEden: true, sessionId: joinSession, code: joinCode, world: worldOk || 'empty', autoEden, steps, launch: await launchState() } };
    }
    const started = startArma(arma, built.argv, body.direct === true, second);
    if (!started) {
      steps.push({ name: 'launch', ok: false, detail: 'the process could not be started' });
      if (intentAt) removeIntent(intentProfile);
      return fail(500, 'spawn-failed');
    }
    rec.pid = started.pid;
    rec.processStart = Date.now();
    rec.spawnedAt = rec.processStart;
    launch = rec;
    if (started.child && typeof started.child.on === 'function') {
      started.child.on('exit', (code: unknown) => { rec.exited = true; rec.exitCode = typeof code === 'number' ? code : null; });
    }
    scheduleFocus(rec);
    steps.push({ name: 'launch', ok: true, detail: started.via === 'steam' ? 'through Steam (steam.exe -applaunch 107410 -noLauncher), BattlEye off' : 'directly (' + path.basename(arma.exe) + '), BattlEye off: ' + started.why });
    log.info('launcher.play', { via: started.via, mods: d.onCommandLine, role, session: joinSession ? 'yes' : 'no' });
    const note = spec ? '' : 'Arma will open on the main menu (the "open Eden automatically" setting is off).';
    return { status: 200, body: { ok: true, launched: true, via: started.via, pid: started.pid, argv: built.argv, sessionId: joinSession, code: joinCode, world: worldOk || 'empty', autoEden, role: rec.role, note: note || undefined, hint: spec ? KEEP_OPEN_HINT : undefined, steps, launch: await launchState() } };
  }

  let armaCache = { at: 0, running: false };

  // ---- the Arma this app follows -------------------------------------------------
  // Seen running, then gone on two looks in a row = "Arma closed". Each close bumps `seq`: the desktop shell
  // (app/src/main.rs) polls GET /api/arma/watch and brings its window back when seq moves and the setting
  // allows it; the page shows the state. The app started from the game is not in the game's process tree
  // (extension app.open), so it does not keep Steam's "running" state: this only makes it visible again.
  const armaWatch = { following: false, running: false, misses: 0, closedAt: 0, seq: 0 };
  function armaWatchTick(): void {
    let up = false;
    try { up = armaRunning(); } catch (_) { up = false; }
    armaWatch.running = up;
    armaCache = { at: Date.now(), running: up };
    if (up) { armaWatch.following = true; armaWatch.misses = 0; armaWatch.closedAt = 0; return; }
    if (!armaWatch.following) return;
    if (++armaWatch.misses < 2) return;
    armaWatch.following = false;
    armaWatch.misses = 0;
    armaWatch.closedAt = Date.now();
    armaWatch.seq++;
    log.info('launcher.arma_closed', { seq: armaWatch.seq, restore: readSettings().restoreOnArmaExit });
  }
  async function gameState(): Promise<Record<string, unknown>> {
    const now = Date.now();
    if (now - armaCache.at > 2000) armaCache = { at: now, running: armaRunning() };
    const running = armaCache.running;
    let pendingRole = '';
    let pendingAge = 0;
    try {
      const f = intentPath('default');
      if (fs.existsSync(f)) {
        const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { role?: unknown; createdAt?: unknown; expiresAt?: unknown };
        // An order past its expiresAt is ignored by the extension: it is not waiting for anything.
        const exp = Number(j.expiresAt) || ((Number(j.createdAt) || 0) + INTENT_TTL_MS);
        if (exp > now) {
          pendingRole = typeof j.role === 'string' ? j.role.slice(0, 16) : '?';
          pendingAge = Math.max(0, now - (Number(j.createdAt) || now));
        }
      }
    } catch (_) { pendingRole = '?'; }
    const ls = await launchState();
    const st = String(ls.state || 'idle');
    // Presence on the server: the public lobby list names each session's host.
    let hosting: { sessionId: string; title: string } | null = null;
    const me = readIdentity().name.toLowerCase();
    if (running && me) {
      try {
        const r = await callServer(config.serverUrl, 'GET', '/v1/sessions');
        const lob = (((r.json || {}) as { lobbies?: { sessionId?: unknown; title?: unknown; hostName?: unknown }[] }).lobbies || []);
        const hit = lob.find((x) => x && typeof x.hostName === 'string' && x.hostName.toLowerCase() === me);
        if (hit) hosting = { sessionId: String(hit.sessionId || ''), title: String(hit.title || '') };
      } catch (_) { /* server down: unknown */ }
    }
    const fromLaunch = running && (st === 'joined' || st === 'eden-open' || st === 'intent-read');
    const inSession = running && (st === 'joined' || !!hosting);
    const phase = !running ? (pendingRole ? 'order-waiting' : 'not-running')
      : inSession ? 'in-session'
        : fromLaunch && st === 'eden-open' ? 'in-eden'
          : 'running';
    return {
      phase,
      arma: { running },
      eden: running ? (st === 'eden-open' || st === 'joined' ? 'open' : 'unknown') : 'closed',
      session: inSession ? { sessionId: String(ls.sessionId || (hosting && hosting.sessionId) || ''), title: hosting ? hosting.title : '', how: st === 'joined' ? 'launch' : 'host' } : null,
      intent: pendingRole ? { pending: true, role: pendingRole, ageMs: pendingAge } : { pending: false },
      launch: ls
    };
  }

  /** Retry the last launch: into the open Eden if one is running, else a fresh start. */
  async function retryLaunch(): Promise<{ status: number; body: Record<string, unknown> }> {
    const L = launch;
    if (!L || L.role === 'none') return { status: 404, body: { ok: false, error: 'no-launch', message: 'There is no launch to retry.' } };
    const b: PlayBody = Object.assign({}, L.body);
    // A game that is still running gets the order again (it picks it up in Eden);
    // otherwise the launch starts over.
    if (armaRunning() && !L.exited && L.profile === '') b.fromOpenEden = true;
    return play(b);
  }

  // ---- installed version (best effort) ---------------------------------------
  /** Read versionStr out of a PBO. The config is stored as text in an unbinarised
   *  PBO, so a bounded scan finds it; anything else answers null, never a guess. */
  function pboVersion(file: string): string | null {
    try {
      const st = fs.statSync(file);
      if (!st.isFile() || st.size > 16 * 1024 * 1024) return null;
      const m = /versionStr\s*=\s*"([0-9A-Za-z.\-+]{1,24})"/.exec(fs.readFileSync(file).toString('latin1'));
      return m ? m[1] : null;
    } catch (_) { return null; }
  }
  /** What the app says about the mod: the copy the game loads, its version, and a strictly newer one if known. */
  function modViewFor(armaDir: string): ModViewT {
    const eem = eemFolder();
    const local = inst.modStatus(armaDir, srcPbo, eem, srcDll) as { installed: boolean; outdated: boolean; pboInstalled: boolean; extensionInstalled: boolean; extensionOutdated: boolean };
    const dir = inst.modDirIn(armaDir, eem) || path.join(armaDir, eem);
    let choice: EemChoice | null = null;
    try { choice = eemChoice(armaDir); } catch (_) { /* reported as the local copy */ }
    return verMod.modView({
      choice, local, localDir: dir,
      localVersion: local.pboInstalled ? (pboVersion(path.join(dir, 'addons', 'eem.pbo')) || '') : '',
      buildPbo: srcPbo, buildVersion: fs.existsSync(srcPbo) ? (pboVersion(srcPbo) || '') : ''
    });
  }

  // ---- docs ------------------------------------------------------------------
  const LEGAL_DOCS = ['TERMS', 'PRIVACY', 'TERMS_FR', 'PRIVACY_FR'];
  /** A doc name -> file inside docs/, or null. Never a request-built path. */
  function docFile(nameRaw: string): string | null {
    const name = nameRaw.replace(/\.md$/i, '');
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) return null;
    // The legal texts live in docs/legal/ and are served under a fixed whitelist of names.
    const dir = LEGAL_DOCS.includes(name) ? path.join(docsDir, 'legal') : docsDir;
    const target = path.join(dir, name + '.md');
    try {
      const real = fs.realpathSync(target);
      const root = fs.realpathSync(dir);
      if (path.dirname(real) !== root) return null;
      return real;
    } catch (_) { return null; }
  }

  // ---- static ------------------------------------------------------------------
  const uiRoot = path.join(__dirname, 'ui');
  // The browser copy of the generated translation table lives next to the
  // launcher sources, not in ui/; it is served under one fixed name.
  const fixedStatic: Record<string, string> = { '/i18n.js': path.join(__dirname, 'i18n.js') };

  function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): boolean {
    let file = '';
    if (fixedStatic[pathname]) {
      file = fixedStatic[pathname];
    } else {
      let rel = pathname === '/' || pathname === '/index.html' ? 'index.html' : pathname;
      try { rel = decodeURIComponent(rel); } catch (_) { return false; }
      if (rel.indexOf('\0') >= 0 || rel.indexOf('\\') >= 0) return false;
      rel = rel.replace(/^\/+/, '');
      const cand = path.resolve(uiRoot, rel);
      if (!cand.startsWith(path.resolve(uiRoot) + path.sep)) return false;
      file = cand;
    }
    let data: Buffer | null = null;
    try { const st = fs.statSync(file); if (st.isFile()) data = fs.readFileSync(file); } catch (_) { /* maybe embedded */ }
    if (!data) data = seaAsset(fixedStatic[pathname] ? 'i18n.js' : 'ui/' + decodeURIComponent(pathname === '/' ? '/index.html' : pathname).replace(/^\/+/, ''));
    if (!data) return false;
    const ext = path.extname(file).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    if (path.basename(file) === 'index.html' || path.basename(file) === 'boot.html') {
      // The build id goes in the page and on every local asset URL: nothing cached under an older
      // build can be reused, and the page can compare its build with the process serving it.
      const html = data.toString('utf8').replace('__EEM_CSRF__', csrfToken).replace('__EEM_UI_BUILD__', UI_BUILD)
        .replace(/(\s(?:href|src)=")(\/[^"?#]+\.(?:css|js|svg|png))"/g, '$1$2?v=' + UI_BUILD + '"');
      data = Buffer.from(html, 'utf8');
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': String(data.length),
      'Cache-Control': 'no-store',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer'
    });
    res.end(req.method === 'HEAD' ? undefined : data);
    return true;
  }

  // ---- the request handler ---------------------------------------------------
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', 'http://localhost');
    const p = url.pathname;
    const method = req.method || 'GET';
    const localPort = req.socket.localPort || 0;

    // 1. Host: defeats DNS rebinding.
    if (!hostAllowed(String(req.headers.host || ''), localPort)) {
      json(res, 403, { error: 'bad-host' });
      return;
    }
    // 2. Cross-site fetches never reach the API.
    const site = req.headers['sec-fetch-site'];
    if ((p.startsWith('/api/') || p.startsWith('/admin')) && site === 'cross-site') {
      json(res, 403, { error: 'cross-site-refused' });
      return;
    }
    // 3. Mutations: same-site Origin, JSON, CSRF token.
    if (method !== 'GET' && method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin !== undefined && !originAllowed(String(origin), localPort)) {
        json(res, 403, { error: 'bad-origin' });
        return;
      }
      if (site !== undefined && site !== 'same-origin' && site !== 'none') {
        json(res, 403, { error: 'cross-site-refused' });
        return;
      }
      if (!/^application\/json\s*(;|$)/i.test(String(req.headers['content-type'] || ''))) {
        json(res, 415, { error: 'json-required' });
        return;
      }
      // The proxied admin console cannot know the CSRF token; it must send a same-origin Origin (checked above).
      if (!csrfOk(req) && !(p.startsWith('/admin/api/') && origin !== undefined)) {
        json(res, 403, { error: 'csrf-token-required' });
        return;
      }
    }

    // ---- launcher API ----
    if (p === '/api/config' && method === 'GET') {
      const a = resolveArma();
      json(res, 200, {
        serverUrl: config.serverUrl,
        armaPath: config.armaPath,
        armaDir: a ? a.dir : path.dirname(config.armaPath),
        modPath: config.modPath,
        port: localPort,
        adminTokenSet: !!config.adminToken,
        armaExists: !!a
      });
      return;
    }

    // The admin token: state (first 4 characters only), generate, copy to the clipboard.
    // The full token never travels to the page.
    const tokenState = (): Record<string, unknown> => {
      const e = userEnv();
      return {
        set: !!config.adminToken,
        preview: config.adminToken ? envfile.maskToken(config.adminToken) : '',
        source: tokenSource,
        file: envfile.tokenFilePath(e, os.homedir()),
        dir: envfile.appDir(e, os.homedir()),
        serverRunning: !!lanChild
      };
    };
    if (p === '/api/admin-token' && method === 'GET') { json(res, 200, tokenState()); return; }
    if (p === '/api/admin-token/generate' && method === 'POST') {
      if (!tokenDirActive()) { json(res, 409, { error: 'token-dir-disabled' }); return; }
      try {
        const t = envfile.regenerateTokenFile(userEnv(), os.homedir());
        config.adminToken = t.token;
        tokenSource = 'file';
        log.info('launcher.admin_token_generated', { token: envfile.maskToken(t.token), file: t.file });
        json(res, 200, Object.assign(tokenState(), { generated: true, restartNeeded: !!lanChild }));
      } catch (e) {
        json(res, 500, { error: 'token-write-failed', detail: e instanceof Error ? e.message : String(e) });
      }
      return;
    }
    if (p === '/api/admin-token/copy' && method === 'POST') {
      if (!config.adminToken) { json(res, 404, { error: 'no-token' }); return; }
      let ok = false;
      try { ok = copyText(config.adminToken); } catch (_) { ok = false; }
      if (!ok) { json(res, 500, { error: 'copy-failed' }); return; }
      json(res, 200, { ok: true, copied: envfile.maskToken(config.adminToken) });
      return;
    }

    // The Arma folder: read here, set here, persisted, effective immediately.
    // Steam first: where Steam is, which EEM copy the game loads and why, and how Play starts the game. Read only.
    if (p === '/api/steam' && method === 'GET') {
      const a = resolveArma();
      const roots = steamRoots();
      const exe = steamExePath();
      const ch = a ? eemChoice(a.dir) : null;
      const plan = steamMod.launchPlan({ mode: readSettings().launchVia, steamExe: exe, second: false, blocked: !!rptBlockHint(), foreign: a ? foreignArma(a.dir) : false });
      const steamArma = roots.length ? steamMod.steamArma(roots) : '';
      json(res, 200, {
        steam: { found: roots.length > 0, root: roots[0] || '', exe, running: steamIsRunning() },
        arma: { dir: a ? a.dir : '', fromSteam: !!a && !!steamArma && path.resolve(steamArma).toLowerCase() === path.resolve(a.dir).toLowerCase() },
        workshopId: wsId(),
        workshopUrl: steamMod.workshopUrl(wsId()),
        eem: ch ? { kind: ch.chosen ? ch.chosen.kind : '', dir: ch.chosen ? ch.chosen.dir : '', version: ch.chosen ? ch.chosen.version : '', signed: ch.chosen ? ch.chosen.signed : false, reason: ch.reason, mismatch: ch.mismatch, copies: ch.copies.map((c) => ({ kind: c.kind, dir: c.dir, version: c.version, hash: c.hash, signed: c.signed, hasDll: c.hasDll })) } : null,
        launch: { via: plan.via, why: plan.why, setting: readSettings().launchVia },
        battleye: { blocked: rptBlockHint() }
      });
      return;
    }
    if (p === '/api/settings' && method === 'GET') {
      const a = resolveArma();
      const st = readSettings();
      json(res, 200, { armaDir: a ? a.dir : '', armaExe: a ? a.exe : '', armaExists: !!a, configured: armaExplicit, autoEden: st.autoEden, edenDirect: st.edenDirect, edenWorld: st.edenWorld, windowed: st.windowed, netMode: st.netMode, remoteUrl: st.remoteUrl, lanPort: st.lanPort, publicServerUrl: st.publicServerUrl, launchVia: st.launchVia, eemCopy: st.eemCopy, edenLang: st.edenLang, edenLangs: EDEN_LANGS, restoreOnArmaExit: st.restoreOnArmaExit });
      return;
    }
    if (p === '/api/settings' && method === 'POST') {
      const body = (await readBody(req)) as { armaDir?: unknown; armaPrompted?: unknown; autoEden?: unknown; edenDirect?: unknown; edenWorld?: unknown; windowed?: unknown; netMode?: unknown; remoteUrl?: unknown; lanPort?: unknown; publicServerUrl?: unknown; launchVia?: unknown; eemCopy?: unknown; edenLang?: unknown; restoreOnArmaExit?: unknown };
      // Launch / network preferences: each field is optional and validated alone.
      if (body.armaDir === undefined && (body.armaPrompted !== undefined || body.autoEden !== undefined || body.edenDirect !== undefined || body.edenWorld !== undefined || body.windowed !== undefined || body.netMode !== undefined || body.remoteUrl !== undefined || body.lanPort !== undefined || body.publicServerUrl !== undefined || body.launchVia !== undefined || body.eemCopy !== undefined || body.edenLang !== undefined || body.restoreOnArmaExit !== undefined)) {
        const patch: Partial<LauncherSettings> = {};
        if (body.armaPrompted !== undefined) {
          if (body.armaPrompted !== true) { json(res, 400, { error: 'bad-arma-prompted' }); return; }
          patch.armaPrompted = true; // the one-time "which Arma?" prompt was dismissed
        }
        if (body.autoEden !== undefined) {
          if (typeof body.autoEden !== 'boolean') { json(res, 400, { error: 'bad-auto-eden' }); return; }
          patch.autoEden = body.autoEden;
        }
        if (body.edenDirect !== undefined) {
          if (typeof body.edenDirect !== 'boolean') { json(res, 400, { error: 'bad-eden-direct' }); return; }
          patch.edenDirect = body.edenDirect;
        }
        if (body.edenWorld !== undefined) {
          if (typeof body.edenWorld !== 'string' || (body.edenWorld !== '' && !/^[A-Za-z0-9_]{1,40}$/.test(body.edenWorld))) { json(res, 400, { error: 'bad-eden-world', detail: 'a terrain class name, or empty to let the editor choose' }); return; }
          patch.edenWorld = body.edenWorld;
        }
        if (body.windowed !== undefined) {
          if (typeof body.windowed !== 'boolean') { json(res, 400, { error: 'bad-windowed' }); return; }
          patch.windowed = body.windowed;
        }
        if (body.launchVia !== undefined) {
          if (body.launchVia !== 'auto' && body.launchVia !== 'steam' && body.launchVia !== 'direct') { json(res, 400, { error: 'bad-launch-via' }); return; }
          patch.launchVia = body.launchVia;
        }
        if (body.eemCopy !== undefined) {
          if (body.eemCopy !== 'auto' && body.eemCopy !== 'local') { json(res, 400, { error: 'bad-eem-copy' }); return; }
          patch.eemCopy = body.eemCopy;
        }
        if (body.restoreOnArmaExit !== undefined) {
          if (typeof body.restoreOnArmaExit !== 'boolean') { json(res, 400, { error: 'bad-restore-on-arma-exit' }); return; }
          patch.restoreOnArmaExit = body.restoreOnArmaExit;
        }
        if (body.edenLang !== undefined) {
          if (typeof body.edenLang !== 'string' || (body.edenLang !== '' && !EDEN_LANGS.includes(body.edenLang))) { json(res, 400, { error: 'bad-eden-lang' }); return; }
          patch.edenLang = body.edenLang;
        }
        if (body.remoteUrl !== undefined) {
          const u = body.remoteUrl === '' ? '' : cleanServerUrl(body.remoteUrl);
          if (body.remoteUrl !== '' && !u) { json(res, 400, { error: 'bad-url', detail: 'an http(s) URL without credentials is required' }); return; }
          patch.remoteUrl = u;
          patch.activeServer = ''; // typed by hand: no longer a saved server
        }
        if (body.publicServerUrl !== undefined) {
          const u = body.publicServerUrl === '' ? '' : cleanPublicUrl(body.publicServerUrl);
          if (body.publicServerUrl !== '' && !u) { json(res, 400, { error: 'bad-public-url', detail: 'a ws:// or wss:// address without credentials is required' }); return; }
          patch.publicServerUrl = u;
          // Clearing the address while the shared server is the one in use goes back to this PC.
          const cur = readSettings();
          if (!u && cur.publicServerUrl && cur.netMode === 'remote' && !cur.activeServer && cleanServerUrl(cur.remoteUrl) === cleanServerUrl(favHttp(cur.publicServerUrl))) { patch.netMode = 'local'; patch.remoteUrl = ''; }
        }
        if (body.lanPort !== undefined) {
          const n = Number(body.lanPort);
          if (!Number.isInteger(n) || n < 1024 || n > 65535) { json(res, 400, { error: 'bad-port', detail: 'a port from 1024 to 65535 is required' }); return; }
          patch.lanPort = n;
        }
        if (body.netMode !== undefined) {
          if (body.netMode !== 'local' && body.netMode !== 'lan' && body.netMode !== 'remote') { json(res, 400, { error: 'bad-net-mode' }); return; }
          if (body.netMode === 'remote' && !(patch.remoteUrl || (patch.remoteUrl === undefined && readSettings().remoteUrl))) { json(res, 400, { error: 'remote-url-required', detail: 'enter the server URL first' }); return; }
          patch.netMode = body.netMode;
        }
        const w2 = writeSettings(patch);
        if (!w2.ok) { json(res, 500, { error: 'persist-failed', detail: w2.error }); return; }
        // Leaving LAN mode (or moving its port) stops the managed server.
        const now = readSettings();
        // A server moved off a busy port (lanPortNote "moved:<asked>") is still the one asked for.
        if (now.netMode !== 'lan' || (lanChild && lanStartedPort !== now.lanPort && lanPortNote !== 'moved:' + now.lanPort)) stopLan();
        applyNetMode();
        let lan: { ok: boolean; error?: string; detail?: string } = { ok: true };
        if (now.netMode === 'lan') lan = await startLan();
        pushServerToArma();
        json(res, lan.ok ? 200 : 502, Object.assign({ ok: lan.ok }, lan.ok ? {} : { error: lan.error, detail: lan.detail }, { net: lanStatus() }));
        return;
      }
      let dir = typeof body.armaDir === 'string' ? body.armaDir.trim().replace(/^"+|"+$/g, '') : '';
      if (!dir || dir.length > 400 || dir.indexOf('\0') >= 0 || !path.isAbsolute(dir)) {
        json(res, 400, { error: 'bad-arma-dir', detail: 'an absolute folder path is required' });
        return;
      }
      // Accept the exe itself as well as its folder.
      if (path.basename(dir).toLowerCase() === ARMA_EXE) dir = path.dirname(dir);
      if (!armaDirOk(dir)) {
        json(res, 400, { error: 'not-an-arma-folder', detail: ARMA_EXE + ' was not found in ' + dir });
        return;
      }
      const w = writeSettings({ armaDir: dir, armaPrompted: true });
      if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
      config.armaPath = path.join(dir, ARMA_EXE);
      armaExplicit = true;
      log.info('launcher.arma_dir_set', { dir });
      json(res, 200, { ok: true, armaDir: dir, armaExe: config.armaPath });
      return;
    }

    // The dashboard and the web console need a live server: start the bundled one when the configured
    // address is this PC and silent (POST, body ignored). A remote address is never started.
    if (p === '/api/server/ensure' && method === 'POST') {
      await readBody(req);
      const r = await ensureLocalServer();
      json(res, r.ok ? 200 : 502, Object.assign({ ok: r.ok },
        r.ok ? { started: r.started === true, url: r.url || config.serverUrl, net: lanStatus() } : { error: r.error, detail: r.detail }));
      return;
    }

    // Server dashboard: one call = state of the server this app talks to (status, sessions, users, log).
    if (p === '/api/server' && method === 'GET') {
      const net = lanStatus();
      const info = await probeInfo(config.serverUrl);
      let sessions: Record<string, unknown>[] = [];
      let privileged = false;
      if (info.ok && serverToken()) {
        try {
          const ov = await callServer(config.serverUrl, 'GET', '/admin/api/overview', undefined, serverToken());
          const ovj = ov.json as { sessions?: { sessionId: string; players?: { name?: unknown; connected?: boolean }[]; revision?: number; maxPlayers?: number; hasPassword?: boolean }[] };
          if (ov.status === 200 && ovj && Array.isArray(ovj.sessions)) {
            privileged = true;
            sessions = ovj.sessions.map((x) => ({
              sessionId: String(x.sessionId), revision: x.revision || 0, maxPlayers: x.maxPlayers || 0, hasPassword: !!x.hasPassword,
              users: (Array.isArray(x.players) ? x.players : []).filter((q) => q && q.connected !== false).map((q) => String(q.name || '?').slice(0, 40))
            }));
          }
        } catch (_) { /* dashboard shows the server without detail */ }
      }
      json(res, 200, { net, info, privileged, sessions, log: lanLog.slice(-120), managed: !!lanChild, serverUrl: config.serverUrl });
      return;
    }

    // Network: what the launcher talks to, and the managed LAN server.
    if (p === '/api/net' && method === 'GET') {
      json(res, 200, lanStatus());
      return;
    }
    if (p === '/api/net/lan' && method === 'POST') {
      const body = (await readBody(req)) as { action?: unknown };
      if (body.action === 'stop') { stopLan(); json(res, 200, { ok: true, net: lanStatus() }); return; }
      if (body.action !== 'start') { json(res, 400, { error: 'unknown-action' }); return; }
      // Start on the address this app talks to when it is this PC (local mode = 8090, LAN mode = lanPort),
      // so the dashboard never shows a running server next to a dead address. A remote address is not
      // ours to start: starting a local one would leave the app talking to the dead remote address.
      const rr = await ensureLocalServer();
      if (!rr.ok && rr.error === 'remote-unreachable') {
        json(res, 409, { ok: false, error: 'remote-mode', detail: 'this app talks to ' + config.serverUrl + ', which is not on this PC: choose "This PC" or "Remote" in the settings first', net: lanStatus() });
        return;
      }
      if (rr.ok) pushServerToArma();
      json(res, rr.ok ? 200 : 502, Object.assign({ ok: rr.ok }, rr.ok ? { net: lanStatus() } : { error: rr.error, detail: rr.detail, net: lanStatus() }));
      return;
    }
    // Saved servers. Probing only ever targets a STORED favourite (by id), never a URL
    // sent in the request, so this route cannot be used to scan arbitrary hosts.
    if (p === '/api/servers' && method === 'GET') {
      const st = readSettings();
      json(res, 200, { servers: st.servers, active: st.activeServer });
      return;
    }
    if (p === '/api/servers' && method === 'POST') {
      const body = (await readBody(req)) as { action?: unknown; id?: unknown; name?: unknown; url?: unknown };
      const st = readSettings();
      if (body.action === 'add') {
        const url = cleanFavUrl(body.url);
        const name = typeof body.name === 'string' ? body.name.trim().replace(/[\u0000-\u001f\u007f]/g, '') : '';
        if (!url) { json(res, 400, { error: 'bad-url', detail: 'a ws, wss, http or https URL without credentials is required' }); return; }
        if (!name || name.length > 60) { json(res, 400, { error: 'bad-name', detail: 'a name of 1 to 60 characters is required' }); return; }
        if (st.servers.length >= MAX_FAVS) { json(res, 400, { error: 'too-many', detail: 'at most ' + MAX_FAVS + ' saved servers' }); return; }
        if (st.servers.some((y) => y.url === url)) { json(res, 409, { error: 'duplicate', detail: 'this server is already saved' }); return; }
        let id = '';
        do { id = 'srv_' + crypto.randomBytes(4).toString('hex'); } while (st.servers.some((y) => y.id === id));
        const servers = st.servers.concat([{ id, name, url }]);
        const w = writeSettings({ servers });
        if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
        json(res, 200, { ok: true, id, servers, active: st.activeServer });
        return;
      }
      if (body.action === 'remove') {
        if (!st.servers.some((y) => y.id === body.id)) { json(res, 404, { error: 'unknown-server' }); return; }
        const servers = st.servers.filter((y) => y.id !== body.id);
        const wasActive = st.activeServer === body.id;
        const w = writeSettings({ servers, activeServer: wasActive ? '' : st.activeServer });
        if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
        json(res, 200, { ok: true, servers, active: wasActive ? '' : st.activeServer });
        return;
      }
      if (body.action === 'select' && body.id === '__public') {
        // The shared EEM server of this install (Settings > Network > Shared server). Never a URL from the request.
        if (!st.publicServerUrl) { json(res, 409, { error: 'no-public-server', detail: 'no shared server address is set' }); return; }
        const w = writeSettings({ activeServer: '', netMode: 'remote', remoteUrl: favHttp(st.publicServerUrl) });
        if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
        stopLan(); applyNetMode();
        pushServerToArma();
        json(res, 200, { ok: true, active: '', net: lanStatus() });
        return;
      }
      if (body.action === 'select') {
        // '' goes back to the local server. A favourite becomes THE server for Play / Host / Join.
        if (body.id === '' || body.id === undefined) {
          const w = writeSettings({ activeServer: '', netMode: 'local' });
          if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
          stopLan(); applyNetMode();
          pushServerToArma();
          json(res, 200, { ok: true, active: '', net: lanStatus() });
          return;
        }
        const fav = st.servers.find((y) => y.id === body.id);
        if (!fav) { json(res, 404, { error: 'unknown-server' }); return; }
        const w = writeSettings({ activeServer: fav.id, netMode: 'remote', remoteUrl: favHttp(fav.url) });
        if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
        stopLan(); applyNetMode();
        json(res, 200, { ok: true, active: fav.id, net: lanStatus() });
        return;
      }
      json(res, 400, { error: 'unknown-action' });
      return;
    }
    if (p === '/api/servers/probe' && method === 'POST') {
      const body = (await readBody(req)) as { id?: unknown };
      const st = readSettings();
      const targets = body.id === undefined ? st.servers : st.servers.filter((y) => y.id === body.id);
      if (body.id !== undefined && !targets.length) { json(res, 404, { error: 'unknown-server' }); return; }
      const results = await Promise.all(targets.map(async (f) => Object.assign({ id: f.id, url: f.url }, await probeInfo(favHttp(f.url)))));
      json(res, 200, { results });
      return;
    }
    if (p === '/api/net/probe' && method === 'POST') {
      const body = (await readBody(req)) as { url?: unknown };
      const u = cleanServerUrl(body.url);
      if (!u) { json(res, 400, { error: 'bad-url', detail: 'an http(s) URL without credentials is required' }); return; }
      json(res, 200, Object.assign({ url: u }, await probeServer(u)));
      return;
    }

    // Live session browser, proxied from the EEM server. The public list is
    // deliberately code-free; when an admin token is configured we also ask
    // the token-gated admin overview so join codes become visible.
    if (p === '/api/sessions' && method === 'GET') {
      // The server answers with `lobbies` (the discovery projection: public
      // only, no join codes). This launcher keeps its own `sessions` key so
      // the UI contract is unchanged.
      let listed: { lobbies?: Record<string, unknown>[]; sessions?: Record<string, unknown>[] } | null = null;
      try {
        const r = await callServer(config.serverUrl, 'GET', '/v1/sessions');
        listed = r.json as { lobbies?: Record<string, unknown>[]; sessions?: Record<string, unknown>[] };
      } catch (e) { unreachable(res, e); return; }
      const sessions = ((listed && (listed.lobbies || listed.sessions)) || []).slice();
      const codes: Record<string, string> = {};
      const managed: Record<string, unknown>[] = [];
      let privileged = false;
      if (serverToken()) {
        try {
          const ov = await callServer(config.serverUrl, 'GET', '/admin/api/overview', undefined, serverToken());
          const ovj = ov.json as { sessions?: { sessionId: string; code: string; players?: unknown[]; maxPlayers?: number; revision?: number; hasPassword?: boolean; host?: string | null }[] };
          if (ov.status === 200 && ovj && Array.isArray(ovj.sessions)) {
            privileged = true;
            for (const s of ovj.sessions) {
              if (s && s.sessionId && s.code) codes[s.sessionId] = s.code;
              // Everything the operator can manage, listed or not: discovery hides
              // private and empty sessions, and those are exactly the ones a
              // console user needs to reach.
              if (s && s.sessionId) {
                const pub = sessions.find((x) => x.sessionId === s.sessionId);
                managed.push({
                  sessionId: s.sessionId,
                  title: pub && typeof pub.title === 'string' && pub.title ? pub.title : s.sessionId,
                  players: Array.isArray(s.players) ? s.players.filter((p) => p && (p as { connected?: boolean }).connected !== false).length : 0,
                  maxPlayers: s.maxPlayers || 0,
                  revision: s.revision || 0,
                  hasPassword: !!s.hasPassword,
                  host: s.host || ''
                });
              }
            }
          }
        } catch (_) { /* codes simply stay hidden */ }
      }
      // Our own just-created lobbies that discovery does not list (private, or
      // empty). With the admin overview we can tell which ones are gone.
      const liveIds = new Set<string>(managed.map((m) => String(m.sessionId)));
      for (const [sid, row] of createdHere) {
        if (Date.now() - Number(row.createdAt) > CREATED_TTL_MS || (privileged && !liveIds.has(sid))) { createdHere.delete(sid); continue; }
        if (sessions.some((x) => x.sessionId === sid)) continue;
        const { code, ...pub } = row as Record<string, unknown>;
        sessions.push(pub);
        if (typeof code === 'string' && code && !codes[sid]) codes[sid] = code;
      }
      json(res, 200, { sessions, codes, privileged, managed });
      return;
    }

    // Server -> launcher events, read-only. Opening a browser is the poll loop's
    // job (makeUiPoller owns the cursor): a GET must not spawn a process.
    if (p === '/api/ui' && method === 'GET') {
      const since = String(url.searchParams.get('since') || '0').replace(/\D/g, '').slice(0, 12) || '0';
      try {
        const r = await callServer(config.serverUrl, 'GET', `/v1/ui?since=${since}`);
        const body = (r.json || {}) as { events?: unknown[] };
        json(res, 200, { events: Array.isArray(body.events) ? body.events : [], url: `http://127.0.0.1:${localPort}/` });
      } catch (e) { unreachable(res, e); }
      return;
    }

    // Put a connected Eden client into a session. The admin token travels in the
    // x-eem-admin header, never in the URL. The default identity rides along.
    if (p === '/api/client/join' && method === 'POST') {
      const body = (await readBody(req)) as { clientId?: unknown; code?: unknown; sessionId?: unknown };
      const payload: Record<string, unknown> = Object.assign({}, identityFields());
      if (typeof body.clientId === 'string' && body.clientId) payload.clientId = body.clientId.slice(0, 64);
      if (typeof body.code === 'string' && body.code) payload.code = body.code.trim().slice(0, 16);
      if (typeof body.sessionId === 'string' && body.sessionId) payload.sessionId = body.sessionId.slice(0, 64);
      if (!payload.clientId) { json(res, 400, { error: 'clientId-required' }); return; }
      await relay(res, callServer(config.serverUrl, 'POST', '/v1/client/join', payload, serverToken() || undefined));
      return;
    }

    // Connected Eden clients, and which of them are still listening.
    if (p === '/api/clients' && method === 'GET') {
      if (!serverToken()) { json(res, 403, { error: 'admin-token-required' }); return; }
      await relay(res, callServer(config.serverUrl, 'GET', '/admin/api/clients', undefined, serverToken()));
      return;
    }

    // The activity feed, the presence list and the branch/snapshot view. Read-only
    // relays. The admin token opens them all; without one, a session that has no
    // password can still be read by whoever holds its join code (the server's own
    // rule, sent as x-eem-code), so a player who joined through the launcher does
    // not need to be an operator to see the feed.
    if ((p === '/api/activity' || p === '/api/presence' || p === '/api/git') && method === 'GET') {
      const sid = String(url.searchParams.get('sessionId') || '').slice(0, 64);
      if (!sid) { json(res, 400, { error: 'sessionId-required' }); return; }
      const code = String(url.searchParams.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16);
      if (!serverToken() && !code) { json(res, 403, { error: 'admin-token-required' }); return; }
      const limit = String(url.searchParams.get('limit') || '80').replace(/\D/g, '').slice(0, 4) || '80';
      const upstream = p === '/api/git' ? `/admin/api/git?sessionId=${encodeURIComponent(sid)}`
        : `${p === '/api/activity' ? '/admin/api/activity' : '/admin/api/presence'}?sessionId=${encodeURIComponent(sid)}&limit=${limit}`;
      await relay(res, callServer(config.serverUrl, 'GET', upstream, undefined, serverToken() || undefined, code && !serverToken() ? { 'x-eem-code': code } : undefined));
      return;
    }

    // History export: the "git" of a session as a file (json archive, markdown or html summary).
    // Needs the admin token: it is the server that decides, the launcher only relays the bytes and
    // names the file. GET, so a page cannot be tricked into a download by another site
    // (Sec-Fetch-Site: cross-site is refused above).
    if (p === '/api/export' && method === 'GET') {
      const sid = String(url.searchParams.get('sessionId') || '');
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(sid)) { json(res, 400, { error: 'bad-session-id' }); return; }
      const fmt = String(url.searchParams.get('format') || 'json');
      if (fmt !== 'json' && fmt !== 'md' && fmt !== 'html') { json(res, 400, { error: 'bad-format' }); return; }
      if (!serverToken()) { json(res, 403, { error: 'admin-token-required' }); return; }
      try {
        const r = await fetchServerRaw(config.serverUrl, `/v1/session/${sid}/export?format=${fmt}`, serverToken());
        if (r.status !== 200) { json(res, r.status === 403 ? 403 : (r.status || 502), { error: 'export-refused', status: r.status }); return; }
        const d = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
        res.writeHead(200, {
          'Content-Type': r.type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': `attachment; filename="EEM_${sid}_${d}.${fmt}"`, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"
        });
        res.end(r.body);
      } catch (e) { unreachable(res, e); }
      return;
    }
    // History import: the archive is the body (up to 33 MB); the server validates it and answers
    // with the new session id and its join code. Admin token only, relayed as is.
    if (p === '/api/import' && method === 'POST') {
      if (!serverToken()) { json(res, 403, { error: 'admin-token-required' }); return; }
      const body = await readBody(req, 33 * 1024 * 1024);
      await relay(res, callServer(config.serverUrl, 'POST', '/admin/api/import', body, serverToken()));
      return;
    }

    // Change a session: branches and snapshots. Mapped, not proxied: see consoleCall.
    if (p === '/api/console/caps' && method === 'GET') {
      json(res, 200, { caps: await probeCaps(), tokenSet: !!serverToken() });
      return;
    }
    if (p === '/api/console' && method === 'POST') {
      const r = await consoleCall((await readBody(req)) as Record<string, unknown>);
      json(res, r.status, r.body);
      return;
    }

    // Who I am: name and colour, kept here and sent along with every join.
    if (p === '/api/identity' && method === 'GET') {
      let suggested = '';
      try { suggested = cleanName(require('os').userInfo().username); } catch (_) { /* no user name */ }
      json(res, 200, Object.assign({ name: '', color: '', suggested }, readIdentity()));
      return;
    }
    if (p === '/api/identity' && method === 'POST') {
      const body = (await readBody(req)) as { name?: unknown; color?: unknown };
      const name = cleanName(body.name);
      if (typeof body.color !== 'string' || !COLOR_RE.test(body.color)) { json(res, 400, { error: 'bad-color', detail: 'a colour is #rrggbb or #rrggbbaa' }); return; }
      if (!name) { json(res, 400, { error: 'bad-name', detail: 'a name is 1 to 32 printable characters' }); return; }
      const id = { name, color: body.color.toLowerCase() };
      const w = writeIdentity(id);
      if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
      log.info('launcher.identity_set', { nameLen: name.length });
      json(res, 200, Object.assign({ ok: true }, id));
      return;
    }

    // Terrains on this machine: the official ones and the ones the @mod folders add.
    if (p === '/api/terrains' && method === 'GET') {
      json(res, 200, { terrains: mods.scanTerrains(armaDirLoose()) });
      return;
    }

    // Join, which is not the same thing as create.
    if (p === '/api/join' && method === 'POST') {
      const body = (await readBody(req)) as { code?: unknown; sessionId?: unknown; password?: unknown };
      const payload: Record<string, unknown> = Object.assign({}, identityFields());
      if (typeof body.code === 'string' && body.code) payload.code = body.code.trim().slice(0, 16);
      if (typeof body.sessionId === 'string' && body.sessionId) payload.sessionId = body.sessionId.slice(0, 64);
      if (typeof body.password === 'string') payload.password = body.password;
      await relay(res, callServer(config.serverUrl, 'POST', '/v1/join', payload));
      return;
    }

    // Host flow: create a session, get its join code back. The K1 metadata (title,
    // visibility, password, maxPlayers, world, requiredMods) is accepted at the top
    // level or under `settings`, bounded, and forwarded.
    if (p === '/api/session' && method === 'POST') {
      const body = (await readBody(req)) as Record<string, unknown>;
      const payload: Record<string, unknown> = {};
      if (typeof body.sessionId === 'string' && body.sessionId) payload.sessionId = body.sessionId.slice(0, 64);
      const settings = lobbySettings(body);
      if (Object.keys(settings).length) payload.settings = settings;
      const net0 = await ensureNet();
      if (!net0.ok) { json(res, 502, { error: net0.error, detail: net0.detail }); return; }
      try {
        const r = await callServer(config.serverUrl, 'POST', '/v1/session', payload);
        const rj = (r.json && typeof r.json === 'object' ? r.json : {}) as Record<string, unknown>;
        const sid = typeof rj.sessionId === 'string' ? rj.sessionId : typeof payload.sessionId === 'string' ? payload.sessionId : '';
        if (r.status >= 200 && r.status < 300 && sid && !rj.error) {
          if (typeof rj.creatorToken === 'string' && rj.creatorToken) { creatorTokens.set(sid, rj.creatorToken); if (creatorTokens.size > 64) creatorTokens.delete(creatorTokens.keys().next().value as string); }
          createdHere.set(sid, {
            sessionId: sid,
            title: typeof settings.title === 'string' && settings.title ? settings.title : sid,
            visibility: settings.visibility === 'private' ? 'private' : 'public',
            hasPassword: typeof settings.password === 'string' && settings.password.length > 0,
            maxPlayers: typeof settings.maxPlayers === 'number' ? settings.maxPlayers : 0,
            world: typeof settings.world === 'string' ? settings.world : '',
            map: typeof settings.world === 'string' ? settings.world : '',
            requiredMods: Array.isArray(settings.requiredMods) ? settings.requiredMods : [],
            players: 0, hostName: '', topic: '', revision: 0, branches: 0,
            createdAt: Date.now(), local: true
          });
          if (typeof rj.code === 'string' && rj.code) (createdHere.get(sid) as Record<string, unknown>).code = rj.code;
          if (createdHere.size > 64) createdHere.delete(createdHere.keys().next().value as string);
        }
        json(res, r.status, r.json);
      } catch (e) { unreachable(res, e); }
      return;
    }

    // Close a session. There is deliberately no unauthenticated HTTP close on
    // the EEM server, so this proxies the token-gated admin route.
    if (p === '/api/close' && method === 'POST') {
      const body = (await readBody(req)) as { sessionId?: unknown };
      const sid = typeof body.sessionId === 'string' ? body.sessionId : '';
      if (!sid) { json(res, 400, { error: 'missing-sessionId' }); return; }
      if (!serverToken()) {
        json(res, 409, { error: 'no-admin-token', detail: 'set EEM_ADMIN_TOKEN (launcher) and --admin-token (server) to enable closing' });
        return;
      }
      createdHere.delete(sid);
      await relay(res, callServer(config.serverUrl, 'POST', '/admin/api/close', { sessionId: sid }, serverToken()));
      return;
    }

    // Launch Arma 3 detached. The executable comes from config, the flags from a
    // closed allowlist, and -mod= only lists folders this launcher discovered.
    if (p === '/api/launch' && method === 'POST') {
      const body = (await readBody(req)) as { args?: unknown; direct?: unknown };
      const requested = Array.isArray(body.args) ? body.args.filter((a): a is string => typeof a === 'string').map((a) => a.slice(0, 512)) : [];
      if (!fs.existsSync(config.armaPath)) {
        json(res, 400, { error: 'arma-not-found', detail: config.armaPath });
        return;
      }
      const arma = { dir: path.dirname(config.armaPath), exe: config.armaPath };
      const built = buildArgv(requested, arma.dir);
      const started = startArma(arma, built.argv, body.direct === true);
      if (!started) { json(res, 500, { error: 'spawn-failed' }); return; }
      json(res, 200, { ok: true, pid: started.pid, via: started.via, argv: built.argv, dropped: built.dropped });
      return;
    }

    // The live state of the game, for the app's status strip, from what already exists: is Arma running,
    // is a launch order waiting for it, what the last Play reached (intent file, RPT markers, server
    // members), and whether the server lists this player as the host of a session. Read only; works the
    // same for a game started from the app, from Steam or from the Arma 3 Launcher (then only the
    // process and the server presence are known).
    if (p === '/api/game' && method === 'GET') {
      json(res, 200, await gameState());
      return;
    }

    // What happened to the last Play: spawned -> intent-read -> eden-open -> joined,
    // or failed with a reason. Read on demand; the page polls it.
    if (p === '/api/launch/state' && method === 'GET') {
      json(res, 200, await launchState());
      return;
    }
    // Retry the last launch: the open Eden gets the order again, otherwise Arma starts over.
    if (p === '/api/launch/retry' && method === 'POST') {
      await readBody(req);
      const r = await retryLaunch();
      json(res, r.status, r.body);
      return;
    }
    // Forget the last launch (the page dismissed its progress card).
    if (p === '/api/launch/dismiss' && method === 'POST') {
      await readBody(req);
      launch = null;
      json(res, 200, { ok: true });
      return;
    }
    // The host never connected: delete the empty session this launcher created.
    if (p === '/api/session/close-empty' && method === 'POST') {
      const body = (await readBody(req)) as { sessionId?: unknown };
      const sid = typeof body.sessionId === 'string' && body.sessionId ? body.sessionId : (launch ? launch.sessionId : '');
      const tok = creatorTokens.get(sid);
      if (!sid || !tok) { json(res, 409, { error: 'not-created-here', detail: 'only a session this launcher created can be closed without the admin token' }); return; }
      try {
        const r = await callServer(config.serverUrl, 'POST', '/v1/session/close-empty', { sessionId: sid, creatorToken: tok });
        const rj = (r.json || {}) as { ok?: boolean; error?: string };
        if (rj.ok) { creatorTokens.delete(sid); createdHere.delete(sid); }
        json(res, r.status === 200 && rj.ok ? 200 : (r.status === 200 ? 409 : r.status), r.json);
      } catch (e) { unreachable(res, e); }
      return;
    }

    // Play: check the install, build -mod= from the enabled set, start Arma,
    // and say what happened step by step.
    if (p === '/api/play' && method === 'POST') {
      const body = (await readBody(req)) as PlayBody;
      const r = await play(body);
      json(res, r.status, r.body);
      return;
    }

    // Pre-flight for the Play screen: every item says what is wrong AND how to fix it.
    if (p === '/api/preflight' && method === 'GET') {
      json(res, 200, await preflight());
      return;
    }

    if (p === '/api/health' && method === 'GET') {
      try {
        const r = await callServer(config.serverUrl, 'GET', '/health');
        json(res, 200, { ok: r.status === 200, eem: r.json });
      } catch (e) {
        json(res, 200, { ok: false, detail: e instanceof Error ? e.message : String(e) });
      }
      return;
    }

    // The Arma watch (see armaWatchTick). Read only, no OS call here: the timer does the looking.
    // restore = the desktop shell should bring its window back for this seq (the setting, read now).
    // The hosting state of this PC (hosting.json after the liveness check) and the invite, built the same way as
    // the extension's hosting.invite: what the game started shows here, what the app started shows in the panel.
    if (p === '/api/hosting' && method === 'GET') {
      const h = await hostingStore.live();
      const view = Object.assign({}, h, { server: Object.assign({}, h.server, { tokenFile: h.server.tokenFile ? 'set' : '' }) });
      json(res, 200, { hosting: view, invite: hostingMod.invite(h), me: { pid: process.pid, runs: !!lanChild, attached: lanAttached ? lanAttached.owner : '', portNote: lanPortNote } });
      return;
    }
    if (p === '/api/arma/watch' && method === 'GET') {
      json(res, 200, { running: armaWatch.running, following: armaWatch.following, closedAt: armaWatch.closedAt || null, seq: armaWatch.seq, restore: readSettings().restoreOnArmaExit });
      return;
    }
    // Cheap liveness for the app window and for a second EEM.exe: no upstream call, answers at once.
    if (p === '/api/ping' && method === 'GET') {
      json(res, 200, { ok: true, launcher: LAUNCHER_VERSION, ui: UI_BUILD, pid: process.pid });
      return;
    }
    // ---- version -------------------------------------------------------
    if (p === '/api/version' && method === 'GET') {
      let server: unknown = null;
      let reachable = false;
      try {
        const r = await callServer(config.serverUrl, 'GET', '/v1/version');
        if (r.status === 200) { server = r.json; reachable = true; }
      } catch (_) { /* reported as not reachable */ }
      // app = the desktop shell's own version (EEM.exe passes it to its sidecar), null outside the shell.
      const appV = typeof process.env.EEM_APP_VERSION === 'string' && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(process.env.EEM_APP_VERSION) ? process.env.EEM_APP_VERSION : null;
      json(res, 200, { launcher: LAUNCHER_VERSION, app: appV, server, reachable, pid: process.pid, ui: UI_BUILD });
      return;
    }
    // Desktop shortcut for the packaged EEM.exe (Windows .lnk, Linux .desktop). Loopback + CSRF checked above.
    if (p === '/api/desktop-shortcut' && method === 'GET') {
      json(res, 200, desktopShortcutState());
      return;
    }
    if (p === '/api/desktop-shortcut' && method === 'POST') {
      const r = createDesktopShortcut();
      json(res, r.ok ? 200 : 400, r.ok ? { ok: true, path: r.path } : { error: r.error });
      return;
    }
    // A newer EEM.exe asks an older running one to leave (same version means: reuse it). Loopback + CSRF checked above.
    if (p === '/api/quit' && method === 'POST') {
      json(res, 200, { ok: true });
      log.info('launcher.quit_requested', {});
      setTimeout(() => { try { stopLan(); } catch (_) { /* exiting */ } process.exit(0); }, 150);
      return;
    }

    // ---- mods ----------------------------------------------------------
    if (p === '/api/mods' && method === 'GET') {
      json(res, 200, mods.describe(config.dataDir, armaDirLoose(), config.modPath, modSources()));
      return;
    }

    // Toggle one mod, or replace the whole set from a preset. A preset is an
    // Arma-launcher export and can be large: this route alone gets 10 MiB.
    if (p === '/api/mods' && method === 'POST') {
      const dataDir = config.dataDir;
      const body = (await readBody(req, 10 * 1024 * 1024)) as {
        preset?: unknown; enable?: unknown; all?: unknown; extraArgs?: unknown;
        key?: unknown; invert?: unknown; saveSet?: unknown; applySet?: unknown; deleteSet?: unknown; keys?: unknown;
      };
      // Merge discovered @folders before any toggle: describe() shows them without
      // persisting, so a never-saved local mod would otherwise be no-such-mod.
      const seen = mods.describe(dataDir, armaDirLoose(), config.modPath, modSources()).discovered;
      const st = mods.mergeDiscovered(mods.readState(dataDir), seen.map((m) => mods.asEntry(m)));

      if (typeof body.preset === 'string' && body.preset) {
        // Identify by CONTENT, never by file name.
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
      const mv = (body as { move?: { key?: unknown; dir?: unknown } }).move;
      if (mv && typeof mv.key === 'string' && (mv.dir === 'up' || mv.dir === 'down' || mv.dir === 'top')) {
        // Load order = the order of the enabled mods in the saved state (it is the order of -mod=).
        const hit = (m: { workshopId?: string; folder?: string; name?: string }): boolean => !!((m.workshopId && m.workshopId === mv.key) || (m.folder && m.folder.toLowerCase() === String(mv.key).toLowerCase()) || (m.name && m.name === mv.key));
        const i = st.mods.findIndex(hit);
        if (i < 0) { json(res, 404, { error: 'no-such-mod', detail: mv.key }); return; }
        let j = i;
        if (mv.dir === 'top') { j = st.mods.findIndex((m: { enabled: boolean }) => m.enabled); if (j < 0) j = 0; }
        else { j = i + (mv.dir === 'up' ? -1 : 1); while (j >= 0 && j < st.mods.length && !st.mods[j].enabled) j += mv.dir === 'up' ? -1 : 1; }
        if (j >= 0 && j < st.mods.length && j !== i) {
          if (mv.dir === 'top') { const [x] = st.mods.splice(i, 1); st.mods.splice(j, 0, x); }
          else { const x = st.mods[i]; st.mods[i] = st.mods[j]; st.mods[j] = x; }
        }
      } else if (typeof body.all === 'boolean') {
        st.mods = st.mods.map((m) => ({ ...m, enabled: body.all as boolean }));
      } else if (typeof body.key === 'string' && body.key) {
        // Single-mod toggle, matched on workshop id, then folder, then name.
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
        for (const m of st.mods) m.enabled = !m.enabled;
      } else if (body.deleteSet !== undefined) {
        // A real delete: the set is removed, the mod flags are left alone.
        const del = mods.deleteSet(st, body.deleteSet);
        if (!del.ok) { json(res, 404, { error: 'no-such-set', detail: del.error }); return; }
        const w = mods.writeState(dataDir, st);
        if (!w.ok) { json(res, 500, { error: 'persist-failed', detail: w.error }); return; }
        json(res, 200, { ok: true, deleted: body.deleteSet, sets: del.sets });
        return;
      } else if (body.saveSet !== undefined || body.applySet !== undefined) {
        // Named activation sets: WHICH mods you use, not what Arma needs.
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

    // Download an Arma-launcher-compatible preset of the current set.
    if (p === '/api/mods/preset' && method === 'GET') {
      const st = mods.readState(config.dataDir);
      const chosen = st.mods.filter((m: { enabled: boolean }) => m.enabled);
      const html = mods.exportPreset(chosen);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': 'attachment; filename="eem-preset.html"',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'X-Content-Type-Options': 'nosniff'
      });
      res.end(html);
      return;
    }

    // ---- diagnostics ----------------------------------------------------
    if (p === '/api/diagnostics' && method === 'GET') {
      const only = url.searchParams.get('log');
      if (typeof only === 'string' && only) {
        const t = di.readOne(only, config.dataDir);
        json(res, t && t.error ? 404 : 200, t);
        return;
      }
      json(res, 200, di.collect({
        dataDir: config.dataDir,
        armaDir: armaDirLoose(),
        serverUrl: config.serverUrl
      }));
      return;
    }

    // Download a log. Only the three known names, and the file is resolved here.
    if (p === '/api/diagnostics/download' && method === 'GET') {
      const which = String(url.searchParams.get('log') || 'launcher');
      const info = di.collect({ dataDir: config.dataDir, armaDir: '', serverUrl: config.serverUrl });
      let file = '';
      let name = 'eem-log.txt';
      if (which === 'launcher') { file = info.launcherLog; name = 'eem-launcher.log'; }
      else if (which === 'server') {
        // By id, not by position: the order of `files` is not a contract.
        const row = (info.files as { id?: string; path?: string }[]).find((f) => f.id === 'server');
        file = String(row && row.path ? row.path : '');
        name = 'eem-server.log';
      }
      else if (which === 'rpt') { file = String(info.armaRptNewest || ''); name = 'arma-report.rpt'; }
      if (!file || !fs.existsSync(file)) {
        json(res, 404, { error: 'no-such-log', detail: which });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      });
      const stream = fs.createReadStream(file);
      stream.on('error', () => { res.end(); });
      stream.pipe(res);
      return;
    }

    // Open one of the KNOWN folders in the file manager. The request picks a
    // name; the path is resolved here and is never taken from the request.
    if ((p === '/api/diagnostics/open' || p === '/api/open') && method === 'POST') {
      const body = (await readBody(req)) as { which?: unknown; target?: unknown };
      const which = String(p === '/api/open' ? body.target : body.which);
      let dir = '';
      if (which === 'game') dir = armaDirLoose();
      else if (which === 'mod') {
        const md = inst.modDirIn(armaDirLoose(), eemFolder());
        dir = md && fs.existsSync(md) ? md : armaDirLoose();
      }
      else if (which === 'rpt') dir = String((di.armaRpt() || {}).dir || '');
      else if (which === 'data') dir = config.dataDir;
      else if (which === 'admin') { dir = envfile.appDir(userEnv(), os.homedir()); try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* reported below */ } }
      else if (p === '/api/diagnostics/open') dir = config.dataDir;
      else { json(res, 400, { error: 'unknown-target', detail: which.slice(0, 20) }); return; }
      if (!dir || !fs.existsSync(dir)) {
        json(res, 404, { error: 'no-such-folder', detail: which.slice(0, 20) });
        return;
      }
      try {
        openPath(dir);
        log.info('launcher.folder_opened', { which, dir });
        json(res, 200, { ok: true, dir });
      } catch (e) {
        json(res, 500, { error: 'open-failed', detail: e instanceof Error ? e.message : String(e) });
      }
      return;
    }

    // ---- report a problem: one zip with the logs, secrets masked ---------------------
    // The request never names a path: the zip goes to one folder, resolved here.
    if (p === '/api/report/build' && method === 'POST') {
      const body = (await readBody(req)) as { includeDumps?: unknown };
      const rep = require('./report.ts');
      const st = mods.readState(config.dataDir);
      const modLines: string[] = [];
      try {
        for (const m of (st.mods || []) as { name?: string; folder?: string; workshopId?: string; enabled?: boolean }[]) modLines.push(`${m.enabled ? '[x]' : '[ ]'} ${m.name || m.folder || '?'} ${m.workshopId || ''}`.trim());
      } catch (_) { /* no mod state */ }
      const r = rep.build({
        outDir: o.reportsDir, dataDir: config.dataDir, rptDir: rptDirectory() || (o.reportsDir ? path.join(o.reportsDir, 'no-arma') : undefined),
        localAppData: o.eemHome ? path.dirname(o.eemHome) : undefined,
        includeDumps: body.includeDumps === true, source: 'app', mods: modLines, startup: startupState
      });
      if (!r.ok) { json(res, 500, { error: 'report-failed', detail: String(r.error) }); return; }
      lastReport = r.path;
      log.info('launcher.report_built', { name: r.name, size: r.size });
      let ver = '';
      try { ver = JSON.parse(fs.readFileSync(path.join(repoRoot, 'version.json'), 'utf8')).addon; } catch (_) { /* not shipped */ }
      json(res, 200, { ok: true, name: r.name, path: r.path, dir: path.dirname(r.path), size: r.size, entries: r.entries, redactions: r.redactions, issueUrl: rep.issueUrl(rep.REPO_URL, { version: ver, reportName: r.name }) });
      return;
    }
    if (p === '/api/report/open' && method === 'POST') {
      const body = (await readBody(req)) as { target?: unknown };
      const rep = require('./report.ts');
      const dir = o.reportsDir || rep.reportsDir();
      if (!fs.existsSync(dir)) { json(res, 404, { error: 'no-such-folder' }); return; }
      if (body.target === 'file' && lastReport && fs.existsSync(lastReport) && process.platform === 'win32') {
        // Explorer with the zip selected. The path was produced by build() above.
        run('explorer.exe', ['/select,' + lastReport], false);
      } else openPath(dir);
      json(res, 200, { ok: true, dir });
      return;
    }
    if (p === '/api/report/copy' && method === 'POST') {
      if (!lastReport) { json(res, 404, { error: 'no-report-yet' }); return; }
      let ok = false;
      try { ok = copyText(lastReport); } catch (_) { ok = false; }
      json(res, ok ? 200 : 500, { ok, path: lastReport });
      return;
    }
    if (p === '/api/report/issue' && method === 'POST') {
      const rep = require('./report.ts');
      let ver = '';
      try { ver = JSON.parse(fs.readFileSync(path.join(repoRoot, 'version.json'), 'utf8')).addon; } catch (_) { /* not shipped */ }
      const url = rep.issueUrl(rep.REPO_URL, { version: ver, reportName: lastReport ? path.basename(lastReport) : '' });
      openUrl(url);
      json(res, 200, { ok: true });
      return;
    }
    // Discord: the invite is DISCORD_URL in report.ts. If it is not a valid invite NOTHING is opened and the
    // page shows its own "no Discord for now" modal.
    // "Get the mod": the EEM item's Steam Workshop page, built from the one id (steam.ts WORKSHOP_ID). The page
    // never carries the URL; no id = nothing opens and the answer says so.
    if (p === '/api/workshop/open' && method === 'POST') {
      const u = steamMod.workshopUrl(wsId());
      if (!u) { json(res, 200, { ok: false, error: 'no-workshop-id' }); return; }
      openUrl(u);
      json(res, 200, { ok: true });
      return;
    }
    if (p === '/api/discord/open' && method === 'POST') {
      const rep = require('./report.ts');
      if (!rep.discordReady()) { json(res, 200, { ok: false, placeholder: true }); return; }
      openUrl(rep.DISCORD_URL);
      json(res, 200, { ok: true });
      return;
    }
    // The extension leaves crash-pending.txt when the last game session did not end cleanly.
    if (p === '/api/report/crash' && method === 'GET') {
      let info = '';
      try { info = String(fs.readFileSync(path.join(eemHomeDir(), 'crash-pending.txt'), 'utf8')).slice(0, 2000); } catch (_) { info = ''; }
      json(res, 200, { pending: info !== '', info });
      return;
    }
    if (p === '/api/report/crash/ack' && method === 'POST') {
      try { fs.unlinkSync(path.join(eemHomeDir(), 'crash-pending.txt')); } catch (_) { /* already gone */ }
      json(res, 200, { ok: true });
      return;
    }

    // ---- docs ----------------------------------------------------------
    // Only files that sit directly inside docs/ and are named [A-Za-z0-9_-]+.md.
    if (p === '/api/docs' && method === 'GET') {
      const only = url.searchParams.get('doc') || '';
      if (only) {
        const target = docFile(only);
        if (!target) { json(res, 404, { error: 'no-such-doc', detail: only.slice(0, 64) }); return; }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(fs.readFileSync(target));
        return;
      }
      let names: string[] = [];
      try {
        names = fs.readdirSync(docsDir).filter((f: string) => /^[A-Za-z0-9_-]{1,64}\.md$/.test(f)).sort();
      } catch (_) { names = []; }
      for (const n of LEGAL_DOCS) if (docFile(n)) names.push(n + '.md');
      json(res, 200, { docs: names });
      return;
    }

    if (p === '/api/docs/open' && method === 'POST') {
      const body = (await readBody(req)) as { doc?: unknown };
      const name = typeof body.doc === 'string' ? body.doc : '';
      const target = name ? docFile(name) : null;
      if (!target) { json(res, 404, { error: 'no-such-doc', detail: name.slice(0, 64) }); return; }
      try {
        openPath(target);
        json(res, 200, { ok: true, doc: path.basename(target) });
      } catch (e) {
        json(res, 500, { error: 'open-failed', detail: e instanceof Error ? e.message : String(e) });
      }
      return;
    }

    // ---- installer -----------------------------------------------------
    // Never mutates: a separate POST does the writing, so a status poll is safe.
    // Every Arma 3 found (path, drive, version, Steam main, source) so the page can offer a choice. Read only.
    if (p === '/api/arma/installs' && method === 'GET') {
      const list = (o.armaInstalls ? o.armaInstalls() : inst.findArmaAll()) as { path: string }[];
      const st = readSettings();
      const cur = (st.armaDir || '').toLowerCase();
      const installs = list.map((x) => Object.assign({}, x, { chosen: !!cur && x.path.toLowerCase() === cur }));
      // First run: several installs, none chosen, nothing forced on the command line, not asked before.
      const needsChoice = list.length > 1 && !st.armaDir && !armaGiven && !st.armaPrompted;
      json(res, 200, { installs, chosen: st.armaDir || '', needsChoice });
      return;
    }
    if (p === '/api/install/status' && method === 'GET') {
      const a = resolveArma();
      const eem = eemFolder();
      const st = a ? inst.modStatus(a.dir, srcPbo, eem, srcDll) : { installed: false, outdated: false, installedAt: null, pboInstalled: false, extensionInstalled: false, extensionOutdated: false, staleRootDll: null };
      // Everything shown about "the mod" describes the copy the GAME LOADS (the Workshop copy when subscribed),
      // and "outdated" only means a strictly newer version is known (versions.ts).
      const view = a ? modViewFor(a.dir) : null;
      json(res, 200, {
        arma: a ? a.dir : null,
        armaExe: a ? a.exe : null,
        steam: inst.findSteamViaRegistry(),
        probed: inst.findArma().candidates,
        mod: {
          name: eem,
          installed: view ? view.installed : st.installed, outdated: view ? view.outdated : false, installedAt: st.installedAt,
          // The game-folder DLL's date says nothing about a Workshop copy the game loads instead.
          pboInstalled: st.pboInstalled, extensionInstalled: st.extensionInstalled, extensionOutdated: view && view.kind === 'workshop' ? false : st.extensionOutdated,
          staleRootDll: st.staleRootDll,
          version: view && view.version ? view.version : null,
          builtVersion: pboVersion(srcPbo),
          loaded: view ? { kind: view.kind, dir: view.dir } : null,
          newer: view ? view.newer : null,
          differs: view ? view.differs : false,
          unused: view ? view.unused : null
        },
        sourcePbo: srcPbo,
        sourcePboExists: fs.existsSync(srcPbo),
        sourceDll: srcDll,
        sourceDllExists: fs.existsSync(srcDll),
        serverData: config.dataDir
      });
      return;
    }

    if (p === '/api/install' && method === 'POST') {
      // armaPath in the body is IGNORED on purpose: the game folder is resolved
      // by this process. modName is honoured only as a validated @Folder.
      const body = (await readBody(req)) as { action?: unknown; modName?: unknown };
      const action = typeof body.action === 'string' ? body.action : '';
      let modName = eemFolder();
      if (body.modName !== undefined && body.modName !== null && body.modName !== '') {
        if (!inst.validModName(body.modName)) {
          json(res, 400, { error: 'invalid-mod-name', detail: 'expected @Folder made of letters, digits, . _ -' });
          return;
        }
        modName = String(body.modName);
      }

      if (action === 'init-data') {
        json(res, 200, inst.initServerData(config.dataDir));
        return;
      }
      const a = resolveArma();
      if (action === 'uninstall') {
        if (!a) { json(res, 400, { error: 'arma-not-found' }); return; }
        const dir = inst.modDirIn(a.dir, modName);
        // Only an EEM install is removed here: this route is not a way to delete
        // some other mod's folder because its name was valid.
        if (dir && fs.existsSync(dir) && !fs.existsSync(path.join(dir, 'addons', 'eem.pbo'))) {
          json(res, 409, { error: 'not-an-eem-mod', detail: modName });
          return;
        }
        const r = inst.uninstallMod(a.dir, modName) as { ok: boolean; detail: string };
        log.info('launcher.uninstall', { mod: modName, ok: r.ok });
        json(res, r.ok ? 200 : 500, r);
        return;
      }
      if (action === 'install-mod' || action === '') {
        if (!a) { json(res, 400, { error: 'arma-not-found', detail: 'set the Arma folder in the launcher, or pass --arma' }); return; }
        const r = inst.installMod(a.dir, srcPbo, modName, srcDll) as { ok: boolean; steps: PlayStep[] };
        log.info('launcher.install', { mod: modName, ok: r.ok });
        json(res, r.ok ? 200 : 500, r);
        return;
      }
      json(res, 400, { error: 'unknown-action', detail: action.slice(0, 32) });
      return;
    }


    // ---- start-up gate (boot.html polls this; the app window opens only when it is ready) -------
    if (p === '/api/startup' && method === 'GET') {
      if (startupState.phase === 'idle') void runStartup();
      json(res, 200, startupState);
      return;
    }
    if (p === '/api/startup/retry' && method === 'POST') {
      startupState.forced = false;
      await runStartup();
      json(res, 200, startupState);
      return;
    }
    if (p === '/api/startup/continue' && method === 'POST') {
      startupState.forced = true;
      startupState.phase = 'ready';
      json(res, 200, startupState);
      return;
    }
    // Windows Firewall: read-only status, and a button that opens Windows' own settings page. EEM never adds a rule.
    if (p === '/api/firewall/status' && method === 'GET') {
      const s0 = readSettings();
      const port = lanStartedPort || s0.lanPort;
      let state: 'allowed' | 'blocked' | 'absent' | 'unknown' = 'unknown';
      try { state = await firewallCheck(port, process.execPath); } catch (_) { /* unknown */ }
      json(res, 200, { exe: path.basename(process.execPath), port, state, lan: !!lanChild });
      return;
    }
    if (p === '/api/firewall/open' && method === 'POST') {
      await readBody(req); // drained and ignored: nothing in the request decides what opens
      json(res, 200, { ok: openFirewallUi() });
      return;
    }

    // ---- cloudflared tunnel (no URL, path or argument is ever read from these requests) ----
    if (p === '/api/tunnel/status' && method === 'GET') { json(res, 200, await tunnelView()); return; }
    if (p === '/api/tunnel/download' && method === 'POST') {
      await readBody(req);
      const r = tunnelCtl.startDownload();
      json(res, r.ok ? 200 : 409, Object.assign({ ok: r.ok }, r.ok ? {} : { error: r.error }, { tunnel: await tunnelView() }));
      return;
    }
    if (p === '/api/tunnel/start' && method === 'POST') {
      await readBody(req);
      // One owner per PC: the game's tunnel is used as is; a server the game owns gets its tunnel from the game.
      const hh = await hostingStore.live();
      if (hh.owner === 'game' && hh.tunnel.state !== 'stopped') { json(res, 200, { ok: true, attached: 'game', tunnel: await tunnelView() }); return; }
      if (hh.owner === 'game' && hh.server.state === 'running') { json(res, 409, { ok: false, error: 'not-owner', detail: 'the game runs this server: start the tunnel from the EEM panel in Eden', tunnel: await tunnelView() }); return; }
      const tp = tunnelPort();
      if (!tp.ok) { json(res, 409, { ok: false, error: tp.error, tunnel: await tunnelView() }); return; }
      const pr = await probeServer('http://127.0.0.1:' + tp.port);
      if (!pr.ok) { json(res, 409, { ok: false, error: 'server-not-running', detail: 'nothing answers on 127.0.0.1:' + tp.port, tunnel: await tunnelView() }); return; }
      // A tunnel reaches the server from 127.0.0.1. A server with no admin token treats that as its operator
      // (older servers fully; current ones only if the request is "really local"), so it is never exposed.
      // The server the launcher starts always has a token (startLan mints one): this is a standalone one.
      const ti = await probeInfo('http://127.0.0.1:' + tp.port);
      if (ti.ok === true && ti.auth !== true) { json(res, 409, { ok: false, error: 'server-no-admin-token', detail: 'the server on 127.0.0.1:' + tp.port + ' has no admin token', tunnel: await tunnelView() }); return; }
      const r = await tunnelCtl.start(tp.port);
      json(res, r.ok ? 200 : 502, Object.assign({ ok: r.ok }, r.ok ? {} : { error: r.error, detail: r.detail }, { tunnel: await tunnelView() }));
      return;
    }
    if (p === '/api/tunnel/stop' && method === 'POST') {
      await readBody(req);
      const hs = await hostingStore.live();
      if (!tunnelCtl.isRunning() && hs.owner === 'game' && hs.tunnel.state !== 'stopped') { json(res, 409, { ok: false, error: 'not-owner', detail: 'the game runs this tunnel: stop it from the EEM panel in Eden', tunnel: await tunnelView() }); return; }
      tunnelCtl.stop();
      try { hostingStore.update((x) => { if (x.owner === 'app' && x.pid === process.pid) x.tunnel = { state: 'stopped', url: '', error: '' }; }); } catch (_) { /* a view */ }
      json(res, 200, { ok: true, tunnel: await tunnelView() });
      return;
    }

    // ---- admin console, proxied: the token is added here and never reaches the page, the URL or the logs ----
    // Only a loopback server's admin page is proxied: the proxied page runs on the launcher's origin and can
    // call its API, so a remote server's HTML is never served from here. A remote console opens on the
    // server's own origin, in the browser (EEM-S18).
    const consoleUrl = (): string => serverIsLocal() ? '/admin-console/' : favHttp(serverKey()) + '/admin/';
    if (p === '/api/admin-console' && method === 'GET') {
      json(res, 200, { local: serverIsLocal(), server: serverKey(), tokenSet: !!serverToken(), url: consoleUrl() });
      return;
    }
    if (p === '/api/admin-console/token' && method === 'POST') {
      const body = (await readBody(req)) as { token?: unknown };
      const tk = typeof body.token === 'string' ? body.token.trim() : '';
      if (tk.length < 12 || tk.length > 256 || /[\u0000-\u001f\u007f\s]/.test(tk)) { json(res, 400, { error: 'bad-token', detail: 'at least 12 characters, no spaces' }); return; }
      try {
        const chk = await callServer(config.serverUrl, 'GET', '/admin/api/overview', undefined, tk);
        if (chk.status === 401 || chk.status === 403) { json(res, 200, { ok: false, error: 'admin-denied' }); return; }
      } catch (_) { json(res, 502, { error: 'server-unreachable' }); return; }
      try {
        const all = readAdminTokens(); all[serverKey()] = tk;
        fs.mkdirSync(config.dataDir, { recursive: true });
        fs.writeFileSync(adminTokenFile(), JSON.stringify(all), { mode: 0o600 });
      } catch (e) { json(res, 500, { error: 'token-write-failed', detail: e instanceof Error ? e.message : String(e) }); return; }
      json(res, 200, { ok: true });
      return;
    }
    if (p === '/api/admin-console/open' && method === 'POST') {
      const cu = consoleUrl();
      if (!/^https?:\/\//i.test(cu) && !cu.startsWith('/')) { json(res, 400, { error: 'bad-server-url' }); return; }
      openUrl(cu.startsWith('/') ? `http://127.0.0.1:${localPort}${cu}` : cu);
      json(res, 200, { ok: true });
      return;
    }
    if (p === '/admin-console' && method === 'GET') { res.writeHead(302, { Location: '/admin-console/' }); res.end(); return; }
    if ((p === '/admin-console/' || p.startsWith('/admin/api/')) && !serverIsLocal()) { json(res, 403, { error: 'remote-admin-not-proxied', url: consoleUrl() }); return; }
    if (p === '/admin-console/' && method === 'GET') {
      try {
        const r = await fetchServerRaw(config.serverUrl, '/admin/');
        if (r.status !== 200) { json(res, 502, { error: 'server-refused', status: r.status }); return; }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(r.body.length), 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer'
        });
        res.end(r.body);
      } catch (_) { json(res, 502, { error: 'server-unreachable' }); }
      return;
    }
    if (p.startsWith('/admin/api/')) {
      const pass: Record<string, string> = {};
      const ct = req.headers['content-type']; if (typeof ct === 'string') pass['Content-Type'] = ct;
      const code = req.headers['x-eem-code']; if (typeof code === 'string') pass['x-eem-code'] = code;
      let bodyBuf: Buffer | null = null;
      if (method !== 'GET' && method !== 'HEAD') {
        const chunks: Buffer[] = []; let n = 0;
        for await (const c of req) { n += (c as Buffer).length; if (n > 256 * 1024) { json(res, 413, { error: 'body-too-large' }); return; } chunks.push(c as Buffer); }
        bodyBuf = Buffer.concat(chunks);
      }
      const qs = new URLSearchParams(url.search); qs.delete('token'); // a token in the URL is never forwarded
      const qstr = qs.toString();
      try {
        const r = await forwardAdmin(config.serverUrl, method, p + (qstr ? '?' + qstr : ''), bodyBuf, serverToken(), pass);
        const h: Record<string, string> = { 'Content-Type': r.type, 'Content-Length': String(r.body.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
        if (r.disposition) h['Content-Disposition'] = r.disposition;
        res.writeHead(r.status, h);
        res.end(r.body);
      } catch (_) { json(res, 502, { error: 'server-unreachable' }); }
      return;
    }

    // ---- static UI ----
    if ((method === 'GET' || method === 'HEAD') && serveStatic(req, res, p)) return;

    json(res, 404, { error: 'not-found' });
  }



  // ---- desktop shortcut -----------------------------------------------------------------------
  const isPackaged = (): boolean => { if (process.env.EEM_APP_EXE || bundleFile()) return true; try { return require('node:sea').isSea() === true; } catch (_) { return false; } };
  function desktopDir(): string {
    if (o.desktopDir) return o.desktopDir;
    if (process.platform === 'win32') return path.join(process.env.USERPROFILE || os.homedir(), 'Desktop');
    return process.env.XDG_DESKTOP_DIR || path.join(os.homedir(), 'Desktop');
  }
  function desktopShortcutFile(): string { return path.join(desktopDir(), process.platform === 'win32' ? 'EEM.lnk' : 'EEM.desktop'); }
  function desktopShortcutState(): { supported: boolean; exists: boolean } {
    const supported = (isPackaged() || !!o.desktopDir) && (process.platform === 'win32' || process.platform === 'linux');
    return { supported, exists: supported && fs.existsSync(desktopShortcutFile()) };
  }
  function createDesktopShortcut(): { ok: boolean; error?: string; path?: string } {
    const st = desktopShortcutState();
    if (!st.supported) return { ok: false, error: 'not-supported' };
    // The Tauri shell tells its own exe through EEM_APP_EXE: node.exe (the sidecar) is not what the shortcut opens.
    const exe = process.env.EEM_APP_EXE || process.execPath;
    const target = desktopShortcutFile();
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (process.platform === 'win32') {
        // WScript.Shell writes the .lnk; the icon is EEM.exe's own. Paths go through single-quoted PowerShell strings.
        const q = (x: string): string => "'" + x.replace(/'/g, "''") + "'";
        const ps = '$s=(New-Object -ComObject WScript.Shell).CreateShortcut(' + q(target) + ');$s.TargetPath=' + q(exe) + ';$s.WorkingDirectory=' + q(path.dirname(exe)) + ';$s.IconLocation=' + q(exe + ',0') + ";$s.Description='EEM - Eden Editor Multiplayer';$s.Save()";
        if (!o.desktopDir) require('child_process').execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 20000 });
        else fs.writeFileSync(target, 'lnk:' + exe);
      } else {
        // The icon is the embedded favicon, written next to the user's data so the entry survives moving the binary.
        const data = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
        const iconPath = path.join(data, 'EEM', 'eem.png');
        const png = seaAsset('ui/assets/favicon.png');
        if (png) { fs.mkdirSync(path.dirname(iconPath), { recursive: true }); fs.writeFileSync(iconPath, png); }
        const body = '[Desktop Entry]\nType=Application\nName=EEM\nComment=Eden Editor Multiplayer\nExec="' + exe.replace(/(["`$\\])/g, '\\$1') + '"\nIcon=' + (png ? iconPath : 'applications-games') + '\nTerminal=false\nCategories=Game;\n';
        fs.writeFileSync(target, body, { mode: 0o755 });
        try { fs.chmodSync(target, 0o755); } catch (_) { /* best effort */ }
      }
      log.info('launcher.desktop_shortcut', { target });
      return { ok: true, path: target };
    } catch (e) {
      log.warn('launcher.desktop_shortcut_failed', { error: e instanceof Error ? e.message : String(e) });
      return { ok: false, error: 'create-failed' };
    }
  }

  // ---- start-up gate: the app window opens only when these checks pass ----------------------
  let startupState: StartupState = { phase: 'idle', steps: [], forced: false };
  let startupRun: Promise<StartupState> | null = null;
  const startupMs = o.startupMs || 10000;

  const firewallCheck = o.firewallCheck || ((port: number, exe: string) => winfw.check(port, exe));
  const openFirewallUi = o.openFirewallUi || (() => winfw.openUi());

  function setStep(id: StartupStep['id'], state: StartupStep['state'], detail: string): void {
    const st = startupState.steps.find((x) => x.id === id);
    if (st) { st.state = state; st.detail = detail; } else startupState.steps.push({ id, state, detail });
  }

  /** The checks, in order. Never throws: a failed step is recorded with its reason. */
  async function runStartupChecks(): Promise<StartupState> {
    const s = readSettings();
    startupState = { phase: 'running', steps: [], forced: startupState.forced };
    setStep('launcher', 'ok', 'http://127.0.0.1:' + config.port);
    setStep('firewall', 'pending', '');
    setStep('server', 'pending', '');
    // 1. Firewall: informational only, never blocks the window. EEM adds no rule: when the LAN server first listens,
    //    Windows shows its own "Allow access" dialog. A rule check only explains a dialog that never came.
    const port = s.netMode === 'lan' ? s.lanPort : 8090;
    const exeName = path.basename(process.execPath);
    if (process.platform !== 'win32' && !o.firewallCheck) setStep('firewall', 'skipped', 'not applicable');
    else if (s.netMode !== 'lan') setStep('firewall', 'skipped', 'not needed: only hosting for other PCs on this network uses it');
    else {
      let fw: 'allowed' | 'blocked' | 'absent' | 'unknown' = 'unknown';
      try { fw = await firewallCheck(port, process.execPath); } catch (_) { /* unknown */ }
      if (fw === 'allowed') setStep('firewall', 'ok', 'Windows already allows ' + exeName);
      else if (fw === 'blocked') setStep('firewall', 'skipped', 'a Windows Firewall rule BLOCKS ' + exeName + ' (a Cancel earlier): other PCs cannot join. Settings > Network > Open Windows Firewall settings');
      else setStep('firewall', 'skipped', 'Windows will ask "Allow access" for ' + exeName + ': click Allow access');
    }
    // 2. Server: start the managed one in LAN mode, then wait for /health in every mode.
    let startErr = '';
    if (s.netMode === 'lan') {
      const r = await startLan();
      if (!r.ok) startErr = (r.error || 'lan-start-failed') + (r.detail ? ': ' + r.detail : '');
    }
    const end = Date.now() + startupMs;
    let pr = await probeServer(config.serverUrl);
    while (!pr.ok && !startErr && Date.now() < end) {
      await new Promise((res) => setTimeout(res, 250));
      pr = await probeServer(config.serverUrl);
    }
    if (pr.ok) setStep('server', 'ok', config.serverUrl + ' answers /v1/health in ' + pr.ms + ' ms');
    else setStep('server', 'fail', (startErr || 'No answer from ' + config.serverUrl + ' (' + pr.detail + ')') + (s.netMode === 'local' ? '. Start the server, or switch Settings > Network to "Host on this PC".' : ''));
    const bad = startupState.steps.some((x) => x.state === 'fail' || x.state === 'action');
    startupState.phase = bad && !startupState.forced ? 'blocked' : 'ready';
    log.info('launcher.startup', { phase: startupState.phase, steps: startupState.steps.map((x) => x.id + ':' + x.state) });
    return startupState;
  }
  function runStartup(): Promise<StartupState> {
    if (!startupRun) startupRun = runStartupChecks().finally(() => { startupRun = null; });
    return startupRun;
  }

  const httpServer = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((e: unknown) => {
      if (res.headersSent) { try { res.end(); } catch (_) { /* gone */ } return; }
      if (e instanceof HttpError) { json(res, e.status, { error: e.code }); return; }
      log.error('launcher.handler_failed', { error: e instanceof Error ? e.message : String(e) });
      json(res, 500, { error: 'internal-error' });
    });
  });

  const uiPoll = makeUiPoller({
    getServerUrl: () => config.serverUrl,
    getPort: () => {
      const a = httpServer.address();
      return a && typeof a === 'object' ? a.port : config.port;
    },
    openUrl,
    intervalMs: o.uiPollMs || 1000
  });
  // The Arma watch runs while this launcher serves (the desktop shell and the page read it).
  let armaWatchTimer: ReturnType<typeof setInterval> | null = null;
  const armaWatchMs = o.armaWatchMs === undefined ? 3000 : o.armaWatchMs;
  httpServer.on('listening', () => {
    if (armaWatchMs > 0 && !armaWatchTimer) { armaWatchTimer = setInterval(armaWatchTick, armaWatchMs); armaWatchTimer.unref(); }
  });
  httpServer.on('close', () => { if (armaWatchTimer) clearInterval(armaWatchTimer); armaWatchTimer = null; uiPoll.stop(); stopLan(); stopTunnel(); cleanups.delete(stopLan); cleanups.delete(stopTunnel); });
  applyNetMode();

  return { httpServer, config, uiPoll, csrfToken, stopLan: () => stopLan(), stopTunnel: () => stopTunnel(), startup: { run: runStartup, state: () => startupState } };
}

/** What the Eden button needs from the launcher process. */
interface UiPoller {
  /** Begin polling. Idempotent. */
  start(): void;
  stop(): void;
  /** One poll. Exposed so a test can drive it without timers. */
  tick(): Promise<{ opened: number; cursor: number | null }>;
  cursor(): number | null;
}

/**
 * Polls the EEM server's /v1/ui queue (the Eden "open control window" button)
 * and opens the browser.
 *
 * The cursor starts at the current maximum, so clicks made before the launcher
 * started are not replayed, and every event is acted on once. If the server
 * stops answering, the cursor is dropped and re-initialised on reconnect, which
 * also covers a server restart (its counter starts over).
 *
 * The URL is built here from the port the launcher is REALLY bound to and a
 * view name matching [a-z0-9_-]{1,24}; nothing else from the event is used.
 */
function makeUiPoller(cfg: {
  getServerUrl: () => string;
  getPort: () => number;
  openUrl: (url: string) => void;
  intervalMs: number;
}): UiPoller {
  let cursor: number | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let busy = false;

  async function tick(): Promise<{ opened: number; cursor: number | null }> {
    if (busy) return { opened: 0, cursor };
    busy = true;
    try {
      const since = cursor === null ? 0 : cursor;
      const r = await callServer(cfg.getServerUrl(), 'GET', `/v1/ui?since=${since}`);
      if (r.status !== 200) { cursor = null; return { opened: 0, cursor }; }
      const raw = ((r.json || {}) as { events?: { seq?: unknown; view?: unknown }[] }).events;
      const events = (Array.isArray(raw) ? raw : []).filter((e) => e && typeof e.seq === 'number' && isFinite(e.seq)) as { seq: number; view?: unknown }[];
      const max = events.reduce((m, e) => Math.max(m, e.seq), cursor === null ? 0 : cursor);
      if (cursor === null) {
        // First contact: adopt the current position, replay nothing.
        cursor = max;
        return { opened: 0, cursor };
      }
      const fresh = events.filter((e) => e.seq > (cursor as number));
      cursor = max;
      const views: string[] = [];
      for (const e of fresh.sort((a, b) => a.seq - b.seq)) {
        const v = typeof e.view === 'string' && /^[a-z0-9_-]{1,24}$/.test(e.view) ? e.view : 'git';
        if (views.indexOf(v) < 0) views.push(v);
      }
      // One window per distinct view: two clicks in a row must not stack two
      // identical windows.
      for (const v of views) {
        try { cfg.openUrl(`http://127.0.0.1:${cfg.getPort()}/#${v}`); }
        catch (e) { log.warn('launcher.ui_open_failed', { error: e instanceof Error ? e.message : String(e) }); }
      }
      return { opened: views.length, cursor };
    } catch (_) {
      cursor = null;
      return { opened: 0, cursor };
    } finally {
      busy = false;
    }
  }

  return {
    start() {
      if (timer) return;
      void tick();
      timer = setInterval(() => { void tick(); }, cfg.intervalMs);
      if (timer && typeof (timer as { unref?: () => void }).unref === 'function') (timer as { unref: () => void }).unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    tick,
    cursor: () => cursor
  };
}

// Standalone entry: node launcher/src/index.ts [--port 8181] [--server URL]
if (require.main === module) {
  void main();
}

type Ping = { ok: boolean; launcher?: string; ui?: string; pid?: number };
/** Ask whatever listens on the port who it is. Never throws. */
function pingLauncher(port: number, timeoutMs: number): Promise<Ping> {
  return new Promise((resolve) => {
    const rq = http.request({ host: '127.0.0.1', port, path: '/api/ping', method: 'GET', timeout: timeoutMs }, (r: IncomingMessage) => {
      const chunks: Buffer[] = [];
      r.on('data', (d: Buffer) => chunks.push(d));
      r.on('end', () => {
        try { const j = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Ping; resolve(j && j.ok === true ? j : { ok: false }); }
        catch (_) { resolve({ ok: false }); }
      });
    });
    rq.on('timeout', () => { rq.destroy(); resolve({ ok: false }); });
    rq.on('error', () => resolve({ ok: false }));
    rq.end();
  });
}

/** Wait until our own server answers: the window never opens on a port that is not serving yet. */
async function waitReady(port: number, totalMs: number): Promise<boolean> {
  const end = Date.now() + totalMs;
  for (;;) {
    const r = await pingLauncher(port, 1500);
    if (r.ok) return true;
    if (Date.now() > end) return false;
    await new Promise((res) => setTimeout(res, 150));
  }
}

/** POST /api/quit to an older EEM on the port: read its page for the CSRF token first. */
function askToQuit(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const get = http.request({ host: '127.0.0.1', port, path: '/', method: 'GET', timeout: 3000 }, (r: IncomingMessage) => {
      const chunks: Buffer[] = [];
      r.on('data', (d: Buffer) => chunks.push(d));
      r.on('end', () => {
        const m = /name="eem-csrf" content="([0-9a-f]+)"/.exec(Buffer.concat(chunks).toString('utf8'));
        if (!m) { resolve(false); return; }
        const body = '{}';
        const post = http.request({ host: '127.0.0.1', port, path: '/api/quit', method: 'POST', timeout: 3000, headers: {
          'Content-Type': 'application/json', 'Content-Length': String(body.length), 'x-eem-csrf': m[1], Origin: 'http://127.0.0.1:' + port } }, (r2: IncomingMessage) => { r2.resume(); resolve(r2.statusCode === 200); });
        post.on('error', () => resolve(false));
        post.on('timeout', () => { post.destroy(); resolve(false); });
        post.end(body);
      });
    });
    get.on('error', () => resolve(false));
    get.on('timeout', () => { get.destroy(); resolve(false); });
    get.end();
  });
}

/** Last resort for a 0.3.x EEM that has no /api/quit: Windows only, and only a process that is an EEM binary. */
function killStaleEem(port: number): boolean {
  if (process.platform !== 'win32') return false;
  try {
    const cp = require('node:child_process');
    const out = cp.execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true }) as string;
    const m = new RegExp('127\\.0\\.0\\.1:' + port + '\\s+\\S+\\s+LISTENING\\s+(\\d+)').exec(out);
    if (!m) return false;
    const pid = parseInt(m[1], 10);
    if (!pid || pid === process.pid) return false;
    const tl = cp.execFileSync('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }) as string;
    if (!/^"(EEM|eem-launcher)[^"]*\.exe"/i.test(tl.trim())) return false; // never kill a stranger
    cp.execFileSync('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true });
    return true;
  } catch (_) { return false; }
}

async function main(): Promise<void> {
  let isSeaExe = false;
  try { isSeaExe = require('node:sea').isSea() === true; } catch (_) { /* not a single executable */ }
  // The single executable (EEM.exe) opens its own window; from source it is opt-in (--app).
  const appMode = (isSeaExe || process.argv.indexOf('--app') >= 0) && process.argv.indexOf('--no-app') < 0;
  const port = parseInt(arg('--port', process.env.EEM_LAUNCHER_PORT || '8181') || '8181', 10);
  // Logging comes first, before anything that can fail.
  const inst = require('./install.ts');
  log.init(inst.serverDataDir());
  log.installCrashHandlers();
  log.info('launcher.starting', { version: LAUNCHER_VERSION, ui: UI_BUILD, exe: process.execPath, sea: isSeaExe, pid: process.pid });
  console.log('[EEM launcher] version ' + LAUNCHER_VERSION + ' (' + (isSeaExe ? process.execPath : 'from source') + ')');

  // Port already used: by the same EEM (reuse it), by an older EEM (replace it), or by a stranger.
  for (let attempt = 0; attempt < 4; attempt++) {
    const probe = http.createServer();
    const free = await new Promise<boolean>((resolve) => {
      probe.once('error', () => resolve(false));
      probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
    });
    if (free) break;
    const who = await pingLauncher(port, 2000);
    // Same version, or a NEWER one: reuse it (never replace a newer EEM by an older one). Older: replace it.
    const rel = who.ok ? verMod.cmpVersion(who.launcher, LAUNCHER_VERSION) : null;
    if (who.ok && (who.launcher === LAUNCHER_VERSION || rel === 1 || rel === 0)) {
      console.log('[EEM launcher] already running (version ' + who.launcher + ', pid ' + who.pid + '): reusing it' + (rel === 1 ? ' (it is newer than this ' + LAUNCHER_VERSION + ')' : ''));
      if (appMode) openAppWindow(port, () => process.exit(0), true); else process.exit(0);
      return;
    }
    if (who.ok) {
      console.log('[EEM launcher] an older EEM (' + (who.launcher || 'unknown') + ') holds port ' + port + ': replacing it');
      if (!(await askToQuit(port))) killStaleEem(port);
    } else if (!killStaleEem(port)) {
      // Not answering /api/ping: an EEM older than 0.4 (no such route) or a stranger. Try the old way once.
      const old = await new Promise<boolean>((resolve) => {
        const rq = http.request({ host: '127.0.0.1', port, path: '/api/version', method: 'GET', timeout: 3000 }, (r: IncomingMessage) => { r.resume(); resolve(r.statusCode === 200); });
        rq.on('error', () => resolve(false)); rq.on('timeout', () => { rq.destroy(); resolve(false); }); rq.end();
      });
      if (!old) { console.error('[EEM launcher] port ' + port + ' is used by another program. Close it, or start with --port <n>.'); process.exit(1); }
      console.log('[EEM launcher] an EEM older than 0.4 holds port ' + port + ' and could not be replaced: close it from the Task Manager');
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 700));
  }

  // Pass the parsed port: the Eden button's browser URL is built from it.
  const { httpServer, config, uiPoll, startup, stopLan: stopManagedServer, stopTunnel: stopManagedTunnel } = createLauncher({ port });
  // Sidecar of the Tauri app (app/): when the shell dies without saying goodbye, leave too (and take the managed LAN server along).
  const parentPid = parseInt(arg('--parent-pid', '') || '0', 10);
  if (parentPid > 0) {
    const watch = setInterval(() => {
      try { process.kill(parentPid, 0); } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EPERM') return;
        log.info('launcher.parent_gone', { parentPid });
        try { stopManagedServer(); } catch (_) { /* exiting */ }
        try { stopManagedTunnel(); } catch (_) { /* exiting */ }
        process.exit(0);
      }
    }, 3000);
    watch.unref();
  }
  let lastSeen = Date.now();
  httpServer.on('request', () => { lastSeen = Date.now(); });
  httpServer.on('error', (e: NodeJS.ErrnoException) => {
    console.error('[EEM launcher] ' + e.message + (e.code === 'EADDRINUSE' ? ' (port ' + port + ' is in use: start with --port <n>)' : ''));
    process.exit(1);
  });
  // Loopback only (127.0.0.1): not reachable from the network, so Windows never shows a firewall
  // prompt for the launcher. Only the LAN game server, when started, can need one.
  httpServer.listen(port, '127.0.0.1', async () => {
    log.info('launcher.listening', {
      ui: `http://127.0.0.1:${port}`,
      server: config.serverUrl,
      // adminTokenState and not adminToken on purpose: the redactor matches on
      // the KEY NAME.
      adminTokenState: config.adminToken ? 'set' : 'absent',
      arma: config.armaPath,
      armaFound: fs.existsSync(config.armaPath),
      dataDir: log.dir() || null,
      logFile: log.filePath() || null
    });
    console.log(`[EEM launcher] UI      http://127.0.0.1:${port}`);
    console.log(`[EEM launcher] server  ${config.serverUrl}`);
    console.log(`[EEM launcher] admin   ${config.adminToken ? 'token set' : 'no token (close disabled)'}`);
    console.log(`[EEM launcher] arma    ${config.armaPath}${fs.existsSync(config.armaPath) ? '' : '  (NOT FOUND)'}`);
    console.log(`[EEM launcher] log     ${log.filePath() || '(console only)'}`);
    uiPoll.start();
    if (!appMode) return;
    // Open the window only once everything answers: this server, the EEM server (/health) and the firewall check.
    if (!(await waitReady(port, 15000))) { console.error('[EEM launcher] the UI server did not answer: not opening a window'); log.error('launcher.not_ready', {}); process.exit(1); }
    const onClosed = (): void => { try { httpServer.close(); } catch (_) { /* exiting */ } process.exit(0); };
    console.log('[EEM launcher] checking the server and the firewall before opening the window...');
    // Slow checks (the server is still starting) get a splash after 1.5 s; it opens the app by itself when ready.
    const t0 = Date.now();
    let splashOpen = false;
    const splash = setTimeout(() => { splashOpen = true; openAppWindow(port, onClosed, false, () => lastSeen, 'boot.html'); }, 1500);
    const st = await startup.run();
    clearTimeout(splash);
    if (splashOpen || Date.now() - t0 >= 1500) return; // the splash window is open and navigates on its own
    openAppWindow(port, onClosed, false, () => lastSeen, st.phase === 'ready' ? '' : 'boot.html');
  });
}

/** Edge or Chrome (Windows), a Chromium-family browser (Linux). */
function findAppBrowser(): string | null {
  if (process.platform === 'win32') {
    const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA];
    const rel = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'];
    for (const r of rel) for (const b of pf) { if (b) { const f = path.join(b, r); if (fs.existsSync(f)) return f; } }
    return null;
  }
  if (process.platform === 'darwin') return null;
  for (const name of ['microsoft-edge', 'microsoft-edge-stable', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser']) {
    for (const d of String(process.env.PATH || '').split(path.delimiter)) {
      if (!d) continue;
      const f = path.join(d, name);
      try { fs.accessSync(f, fs.constants.X_OK); return f; } catch (_) { /* next */ }
    }
  }
  return null;
}

/** The old pages live in the browser profile's caches: wipe them when the launcher version changes. */
function freshenProfile(profile: string): void {
  try {
    fs.mkdirSync(profile, { recursive: true });
    const stamp = path.join(profile, '.eem-build');
    let prev = '';
    try { prev = fs.readFileSync(stamp, 'utf8').trim(); } catch (_) { /* first run */ }
    if (prev === LAUNCHER_VERSION) return;
    for (const d of ['Cache', 'Code Cache', 'GPUCache', 'Service Worker', 'ShaderCache', 'GrShaderCache']) {
      for (const base of [profile, path.join(profile, 'Default')]) {
        try { fs.rmSync(path.join(base, d), { recursive: true, force: true }); } catch (_) { /* locked: no-store still applies */ }
      }
    }
    fs.writeFileSync(stamp, LAUNCHER_VERSION);
    log.info('launcher.profile_refreshed', { from: prev || null, to: LAUNCHER_VERSION });
  } catch (_) { /* best effort */ }
}

function openAppWindow(port: number, onClosed: () => void, reused?: boolean, lastSeen?: () => number, page?: string): void {
  const exe = findAppBrowser();
  const url = `http://127.0.0.1:${port}/${page || ''}`;
  const openDefault = (): void => {
    try {
      if (process.platform === 'win32') spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore', windowsHide: true }).unref();
      else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
    } catch (_) { /* the URL is printed above */ }
  };
  if (!exe) {
    console.log('[EEM launcher] no Edge/Chrome/Chromium found for an app window; opening the default browser instead');
    openDefault();
    if (reused) process.exit(0);
    return; // a plain browser tab has no "closed" signal: this process keeps serving until it is stopped
  }
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : (process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'));
  const profile = path.join(base, 'EEM', 'app-profile');
  freshenProfile(profile);
  const started = Date.now();
  const c = spawn(exe, ['--app=' + url, '--user-data-dir=' + profile, '--window-size=1280,820', '--no-first-run', '--no-default-browser-check', '--disable-features=Translate'], { stdio: 'ignore' });
  c.on('exit', () => {
    // Chromium hands the window to an already running browser that uses the same profile and exits at
    // once. That is not "the window closed": quitting here would kill the server under the new window.
    if (Date.now() - started > 4000 || reused) { onClosed(); return; }
    if (!lastSeen) return;
    const t = setInterval(() => { if (Date.now() - lastSeen() > 180000) { clearInterval(t); onClosed(); } }, 15000);
  });
  c.on('error', () => openDefault());
}

module.exports = { createLauncher };
