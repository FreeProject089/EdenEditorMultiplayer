'use strict';
// cloudflared quick tunnel: download (explicit click only), verify, start, stop.
//
// WHAT THIS IS FOR. A tester outside your network cannot reach http://<your LAN IP>:8090. A Cloudflare "quick
// tunnel" gives the local EEM server a public https/wss address without opening a router port. cloudflared only
// makes OUTBOUND connections, so no Windows Firewall permission is involved at all.
//
// WHAT IT NEVER DOES
//   * download without being asked (download() is only called by POST /api/tunnel/download);
//   * run a binary whose SHA-256 is not the pinned one (checked again before EVERY spawn);
//   * take a URL, a path or an argument from a request: the pin comes from cloudflared.json (one source of truth,
//     shared with setup/get-cloudflared.ps1), the argv is fixed, the port is validated by the caller.
//
// Module shape (AGENTS.md section 3): CJS at run time, `import type` for types. The bundle (tools/lib/bundle.cjs)
// cannot carry a JSON `require`, so the pin is read with fs and validated here.
import type { IncomingMessage } from 'http';

const fs: typeof import('fs') = require('fs');
const path: typeof import('path') = require('path');
const crypto: typeof import('crypto') = require('crypto');
const https: typeof import('https') = require('https');

interface Pin { version: string; url: string; sha256: string; approxSizeMB: number }
interface ChildLike {
  pid?: number;
  kill?(): unknown;
  on?(ev: string, fn: (...a: unknown[]) => void): unknown;
  stdout?: { on?(ev: string, fn: (d: unknown) => void): unknown } | null;
  stderr?: { on?(ev: string, fn: (d: unknown) => void): unknown } | null;
}
type SpawnFn = (cmd: string, args: string[], opts: Record<string, unknown>) => ChildLike;
/** Fetches `url` into `dest`. Throws on any problem. The caller hashes the result: a downloader is never trusted. */
type DownloadFn = (url: string, dest: string, maxBytes: number, onBytes: (n: number) => void) => Promise<void>;
type TunnelState = 'stopped' | 'starting' | 'up';
interface TunnelOpts {
  pin?: Pin | null;
  /** Candidate locations of cloudflared.json (first readable one wins). */
  pinFiles?: string[];
  /** Where the launcher puts its own copy: %LOCALAPPDATA%\EEM\tools */
  toolsDir: string;
  /** Other places a verified copy may be found (the installer drops <install>\tools\cloudflared.exe). */
  extraDirs?: string[];
  download?: DownloadFn;
  spawn?: SpawnFn;
  /** Tests force a platform; production uses process.platform. */
  platform?: string;
  startTimeoutMs?: number;
  info?(msg: string, data?: Record<string, unknown>): void;
}

const EXE = 'cloudflared.exe';
const SOURCE = 'official Cloudflare GitHub release (github.com/cloudflare/cloudflared)';
const ALLOWED_HOSTS = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];
const MAX_REDIRECTS = 5;
/** A quick-tunnel name is several words joined by hyphens. "api.trycloudflare.com" (a host cloudflared mentions in errors) has none. */
const TUNNEL_RE = /https:\/\/((?:[a-z0-9]+-)+[a-z0-9]+)\.trycloudflare\.com(?![a-z0-9.-])/;

/** Reads and strictly validates the pin. null when absent or not shaped like an official release. */
function loadPin(files: string[]): Pin | null {
  for (const f of files) {
    let j: Record<string, unknown>;
    try { j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')) as Record<string, unknown>; } catch (_) { continue; }
    const version = String(j.version || '');
    const url = String(j.url || '');
    const sha = String(j.sha256 || '').toLowerCase();
    if (!/^\d+(\.\d+){1,3}$/.test(version)) continue;
    if (url !== 'https://github.com/cloudflare/cloudflared/releases/download/' + version + '/cloudflared-windows-amd64.exe') continue;
    if (!/^[0-9a-f]{64}$/.test(sha)) continue;
    const mb = typeof j.approxSizeMB === 'number' && j.approxSizeMB > 0 && j.approxSizeMB < 500 ? j.approxSizeMB : 60;
    return { version, url, sha256: sha, approxSizeMB: mb };
  }
  return null;
}

function hostAllowed(u: URL): boolean {
  return u.protocol === 'https:' && !u.username && !u.password && (u.port === '' || u.port === '443') && ALLOWED_HOSTS.indexOf(u.hostname.toLowerCase()) >= 0;
}

function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (d: string | Buffer) => { h.update(d); });
    s.on('end', () => resolve(h.digest('hex')));
  });
}

/** Production downloader: Node's https, redirects only to GitHub hosts, size-capped. */
function httpsDownload(url: string, dest: string, maxBytes: number, onBytes: (n: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const go = (u: URL, left: number): void => {
      if (!hostAllowed(u)) { reject(new Error('refused host ' + u.hostname)); return; }
      const req = https.get(u, { headers: { 'User-Agent': 'EEM-launcher', Accept: 'application/octet-stream' }, timeout: 30000 }, (res: IncomingMessage) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          if (left <= 0) { reject(new Error('too many redirects')); return; }
          let next: URL;
          try { next = new URL(res.headers.location, u); } catch (_) { reject(new Error('bad redirect')); return; }
          go(next, left - 1);
          return;
        }
        if (code !== 200) { res.resume(); reject(new Error('HTTP ' + code)); return; }
        const len = Number(res.headers['content-length'] || 0);
        if (len > maxBytes) { res.resume(); reject(new Error('file larger than expected')); return; }
        const out = fs.createWriteStream(dest, { flags: 'wx' });
        let n = 0;
        let failed = false;
        const fail = (e: Error): void => { if (failed) return; failed = true; res.destroy(); out.destroy(); reject(e); };
        res.on('data', (d: Buffer) => { n += d.length; if (n > maxBytes) { fail(new Error('file larger than expected')); return; } onBytes(n); });
        res.on('error', fail);
        out.on('error', fail);
        out.on('finish', () => { if (!failed) resolve(); });
        res.pipe(out);
      });
      req.on('timeout', () => { req.destroy(new Error('timeout')); });
      req.on('error', (e: Error) => { reject(e); });
    };
    try { go(new URL(url), MAX_REDIRECTS); } catch (e) { reject(e as Error); }
  });
}

function create(o: TunnelOpts): {
  status(): Promise<Record<string, unknown>>;
  startDownload(): { ok: boolean; error?: string };
  start(port: number): Promise<{ ok: boolean; error?: string; detail?: string }>;
  stop(): boolean;
  isRunning(): boolean;
} {
  const platform = o.platform || process.platform;
  const pin: Pin | null = o.pin !== undefined ? o.pin : loadPin(o.pinFiles || []);
  const dlFn: DownloadFn = o.download || httpsDownload;
  const spawnFn: SpawnFn = o.spawn || (require('child_process').spawn as SpawnFn);
  const startTimeoutMs = o.startTimeoutMs || 45000;
  const note = (m: string, d?: Record<string, unknown>): void => { if (o.info) o.info(m, d); };
  const dirs = [o.toolsDir].concat(o.extraDirs || []);
  const supported = platform === 'win32' && pin !== null;

  let child: ChildLike | null = null;
  let state: TunnelState = 'stopped';
  let address = '';
  let lastError = '';
  let starting = false;
  const dl = { active: false, bytes: 0, error: '' };
  const verdicts = new Map<string, { size: number; mtime: number; sha: string }>();

  /** Is there a copy whose hash is the pinned one? `fresh` bypasses the cache (before a spawn). */
  async function findVerified(fresh: boolean): Promise<{ file: string; mismatch: boolean }> {
    let mismatch = false;
    if (!pin) return { file: '', mismatch };
    for (const d of dirs) {
      const f = path.join(d, EXE);
      let st: import('fs').Stats;
      try { st = fs.statSync(f); } catch (_) { continue; }
      if (!st.isFile()) continue;
      let sha = '';
      const c = verdicts.get(f);
      if (!fresh && c && c.size === st.size && c.mtime === st.mtimeMs) sha = c.sha;
      else {
        try { sha = await hashFile(f); } catch (_) { continue; }
        verdicts.set(f, { size: st.size, mtime: st.mtimeMs, sha });
      }
      if (sha === pin.sha256) return { file: f, mismatch: false };
      mismatch = true;
    }
    return { file: '', mismatch };
  }

  /** What the UI shows. Hashes what is on disk once per (size, mtime): never on every poll. */
  async function status(): Promise<Record<string, unknown>> {
    const have = await findVerified(false);
    const installed = have.file ? 'ok' : have.mismatch ? 'mismatch' : 'none';
    return {
      supported, platform,
      version: pin ? pin.version : '', sizeMB: pin ? pin.approxSizeMB : 0, source: SOURCE,
      installed, installedVersion: have.file && pin ? pin.version : '',
      downloading: dl.active, downloadedMB: Math.round(dl.bytes / 104857.6) / 10, downloadError: dl.error,
      state, address, lastError
    };
  }

  function startDownload(): { ok: boolean; error?: string } {
    if (!supported || !pin) return { ok: false, error: 'tunnel-unsupported' };
    if (child || starting) return { ok: false, error: 'tunnel-running' };
    if (dl.active) return { ok: false, error: 'download-busy' };
    dl.active = true; dl.bytes = 0; dl.error = '';
    const p = pin;
    void (async () => {
      let tmp = '';
      try {
        const have = await findVerified(true);
        if (have.file) return; // already installed and verified: nothing to fetch
        fs.mkdirSync(o.toolsDir, { recursive: true });
        tmp = path.join(o.toolsDir, EXE + '.' + crypto.randomBytes(6).toString('hex') + '.part');
        await dlFn(p.url, tmp, Math.max(p.approxSizeMB * 1048576 * 2, 128 * 1048576), (n) => { dl.bytes = n; });
        const sha = await hashFile(tmp);
        if (sha !== p.sha256) { dl.error = 'hash-mismatch'; note('tunnel.download_hash_mismatch', {}); return; }
        fs.renameSync(tmp, path.join(o.toolsDir, EXE));
        tmp = '';
        verdicts.delete(path.join(o.toolsDir, EXE));
        await findVerified(true);
        note('tunnel.downloaded', { version: p.version });
      } catch (e) {
        dl.error = 'download-failed';
        note('tunnel.download_failed', { error: e instanceof Error ? e.message : String(e) });
      } finally {
        if (tmp) { try { fs.rmSync(tmp, { force: true }); } catch (_) { /* best effort */ } }
        dl.active = false;
      }
    })();
    return { ok: true };
  }

  function stop(): boolean {
    const c = child;
    child = null;
    const was = state !== 'stopped';
    state = 'stopped';
    address = '';
    starting = false;
    if (c && typeof c.kill === 'function') { try { c.kill(); } catch (_) { /* already gone */ } }
    if (c) note('tunnel.stopped', {});
    return was || !!c;
  }

  async function start(port: number): Promise<{ ok: boolean; error?: string; detail?: string }> {
    if (!supported || !pin) return { ok: false, error: 'tunnel-unsupported' };
    if (child || starting) return { ok: false, error: 'tunnel-running' };
    if (dl.active) return { ok: false, error: 'download-busy' };
    if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'bad-port' };
    starting = true;
    lastError = '';
    const have = await findVerified(true);
    if (!have.file) { starting = false; return { ok: false, error: have.mismatch ? 'hash-mismatch' : 'not-installed' }; }
    let c: ChildLike;
    try {
      // Fixed argv, no shell, no window. Nothing here comes from a request.
      c = spawnFn(have.file, ['tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:' + port], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      starting = false;
      return { ok: false, error: 'spawn-failed', detail: e instanceof Error ? e.message : String(e) };
    }
    child = c;
    state = 'starting';
    address = '';
    return new Promise((resolve) => {
      let done = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (r: { ok: boolean; error?: string; detail?: string }): void => {
        if (done) return;
        done = true;
        starting = false;
        if (timer) clearTimeout(timer);
        resolve(r);
      };
      const feed = (): ((d: unknown) => void) => {
        let buf = '';
        return (d: unknown): void => {
          buf += String(d);
          if (buf.length > 65536) buf = buf.slice(-16384);
          const lines = buf.split(/\r?\n/);
          buf = lines.pop() || '';
          for (const raw of lines) {
            // eslint-disable-next-line no-control-regex
            const line = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
            if (!line) continue;
            lastError = line.slice(0, 300);
            const m = TUNNEL_RE.exec(line);
            if (m && child === c && state === 'starting') {
              address = 'wss://' + m[1] + '.trycloudflare.com';
              state = 'up';
              lastError = '';
              note('tunnel.up', {});
              finish({ ok: true });
            }
          }
        };
      };
      if (c.stderr && typeof c.stderr.on === 'function') c.stderr.on('data', feed());
      if (c.stdout && typeof c.stdout.on === 'function') c.stdout.on('data', feed());
      const gone = (): void => {
        if (child === c) { child = null; state = 'stopped'; address = ''; }
        finish({ ok: false, error: 'tunnel-exited', detail: lastError });
      };
      if (typeof c.on === 'function') {
        c.on('exit', gone);
        c.on('error', (e: unknown) => { lastError = String(e instanceof Error ? e.message : e).slice(0, 300); gone(); });
      }
      timer = setTimeout(() => {
        if (child === c && state === 'starting') { stop(); finish({ ok: false, error: 'tunnel-timeout', detail: lastError }); }
      }, startTimeoutMs);
    });
  }

  return { status, startDownload, start, stop, isRunning: () => child !== null };
}

module.exports = { create, loadPin, httpsDownload, hostAllowed, hashFile, TUNNEL_RE, ALLOWED_HOSTS };
