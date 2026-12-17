'use strict';
// The server binary as a process, for the files that test its command line: flags, environment,
// .env files, the admin token file, exit codes and what it prints. Every start gets a throwaway
// EEM_HOME and a clean environment (no EEM_*, no PORT, no LOCALAPPDATA / XDG_CONFIG_HOME), so a run
// never reads the tester's own .env or writes their real admin.token. Nobody wants a test suite
// quietly rotating their admin token.
import type { ChildProcess } from 'child_process';
import type { IncomingMessage } from 'http';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { scaled }: { scaled(ms: number): number } = require('./deadline.ts');
const { serverCommand, freePort } = require('../server_target.ts') as {
  serverCommand(): { cmd: string; args: string[] };
  freePort(): Promise<number>;
};

const ROOT = path.join(__dirname, '..', '..');

export interface Proc {
  child: ChildProcess;
  /** stdout and stderr so far. */
  out(): string;
  /** Resolves with the exit code; rejects after `ms`. */
  exited(ms?: number): Promise<number | null>;
  /** The port of the `listening on host:port` line, once it is printed. */
  listening(ms?: number): Promise<{ bind: string; port: number; mode: string }>;
  stop(): Promise<void>;
}

function tmp(tag: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'eem-proc-' + tag + '-'));
}

/**
 * Start the server with these arguments. `env` is added to a clean environment; EEM_HOME is a fresh
 * temp folder unless `env` names one (an empty string leaves it unset). stdin is a pipe: with
 * EEM_SHUTDOWN_ON_STDIN=1 in `env`, stop() closes it for a graceful exit. `bin` runs another copy of
 * the binary (the .env files next to the executable are read from its folder).
 */
function start(args: string[], env?: Record<string, string>, bin?: string): Proc {
  const clean: Record<string, string | undefined> = Object.assign({}, process.env);
  for (const k of Object.keys(clean)) if (/^EEM_/.test(k) || k === 'PORT' || k === 'LOCALAPPDATA' || k === 'XDG_CONFIG_HOME' || k === 'XDG_DATA_HOME') delete clean[k];
  const ownHome = env && 'EEM_HOME' in env ? '' : tmp('home');
  if (ownHome) clean.EEM_HOME = ownHome;
  Object.assign(clean, env || {});
  for (const k of Object.keys(clean)) if (clean[k] === '') delete clean[k];
  const cmd = serverCommand();
  if (bin) cmd.cmd = bin;
  const child: ChildProcess = spawn(cmd.cmd, cmd.args.concat(args), { cwd: ROOT, stdio: ['pipe', 'pipe', 'pipe'], env: clean });
  let buf = '';
  child.stdout?.on('data', (c: Buffer) => { buf += c; });
  child.stderr?.on('data', (c: Buffer) => { buf += c; });
  let code: number | null | undefined;
  const gone = new Promise<number | null>((r) => child.once('exit', (c: number | null) => {
    code = c;
    if (ownHome) { try { fs.rmSync(ownHome, { recursive: true, force: true }); } catch (_) { /* busy */ } }
    r(c);
  }));
  const exited = (ms?: number): Promise<number | null> => {
    if (code !== undefined) return Promise.resolve(code);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('process did not exit; output: ' + buf.slice(-800))), scaled(ms || 15000));
      gone.then((c) => { clearTimeout(t); resolve(c); });
    });
  };
  const listening = async (ms?: number): Promise<{ bind: string; port: number; mode: string }> => {
    const end = Date.now() + scaled(ms || 15000);
    for (;;) {
      const m = /listening on (\S+):(\d+) mode=(\w+)/.exec(buf);
      if (m) {
        const port = Number(m[2]);
        // The line comes right after the bind; a request is the real proof.
        for (;;) {
          if (await health(port)) return { bind: m[1], port, mode: m[3] };
          if (Date.now() > end) throw new Error('no answer on ' + port + ': ' + buf.slice(-800));
          await new Promise((r) => setTimeout(r, 50));
        }
      }
      if (code !== undefined) throw new Error('server exited (' + code + ') before it listened: ' + buf.slice(-800));
      if (Date.now() > end) throw new Error('server never said it listens: ' + buf.slice(-800));
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const stop = async (): Promise<void> => {
    if (code !== undefined) return;
    try { child.stdin?.end(); } catch (_) { /* closed */ }
    // A graceful stop flushes the logs; killed early on a busy disk, a restart test reads a cut log.
    const hard = setTimeout(() => { try { child.kill(); } catch (_) { /* gone */ } }, scaled(4000));
    await gone;
    clearTimeout(hard);
  };
  return { child, out: () => buf, exited, listening, stop };
}

function health(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: '/v1/health', timeout: 1000 }, (res: IncomingMessage) => { res.resume(); res.on('end', () => resolve(res.statusCode === 200)); });
    r.on('error', () => resolve(false));
    r.on('timeout', () => { r.destroy(); resolve(false); });
  });
}

/** GET or POST on 127.0.0.1; `json` is the parsed body or {}. */
function call(port: number, method: string, p: string, headers?: Record<string, string>, body?: unknown): Promise<{ status: number; body: string; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const h: Record<string, string | number> = Object.assign({}, headers || {});
    if (method !== 'GET') { h['Content-Type'] = 'application/json'; h['Content-Length'] = Buffer.byteLength(payload); }
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: h }, (res: IncomingMessage) => {
      let d = '';
      res.on('data', (c: Buffer) => { d += c; });
      res.on('end', () => { let j: Record<string, unknown> = {}; try { j = JSON.parse(d); } catch (_) { /* not json */ } resolve({ status: res.statusCode || 0, body: d, json: j }); });
    });
    r.on('error', reject);
    r.setTimeout(8000, () => r.destroy(new Error('http-timeout')));
    r.end(payload);
  });
}

/**
 * A start that must be refused: exit code 2, the reason on the console, nothing listening. Returns
 * the output for further checks.
 */
async function refused(args: string[], env: Record<string, string> | undefined, re: RegExp, what: string): Promise<string> {
  const p = start(args, env);
  let c: number | null;
  try { c = await p.exited(15000); } catch (e) { await p.stop(); throw e; }
  const assert = require('assert');
  assert.strictEqual(c, 2, what + ': exit 2, got ' + c + ': ' + p.out());
  assert.ok(re.test(p.out()), what + ': expected ' + re + ' in: ' + p.out());
  assert.ok(!/listening on/.test(p.out()), what + ': it never listened');
  return p.out();
}

module.exports = { start, call, refused, tmp, freePort, ROOT };
