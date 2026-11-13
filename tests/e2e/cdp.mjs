// Minimal Chrome DevTools Protocol driver, zero dependencies.
//
// Transport: Node's built-in global WebSocket (stable since Node 22) talking to
// the browser's --remote-debugging-port. No puppeteer, no playwright.
//
// Browser: headless Edge or Chrome (whichever exists; override with
// EEM_E2E_BROWSER=<path to msedge.exe / chrome.exe>). Windows GitHub runners ship
// Edge, so CI needs no install step.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';

const CANDIDATES = [
  process.env.EEM_E2E_BROWSER,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
].filter(Boolean);

export function findBrowser() {
  for (const c of CANDIDATES) { try { if (fs.existsSync(c)) return c; } catch (_) { /* next */ } }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(port, route, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const r = http.get({ host: '127.0.0.1', port, path: route }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
    });
    r.on('error', reject);
    r.setTimeout(timeoutMs, () => r.destroy(new Error('devtools http timeout')));
  });
}

/** One page target. `send` = CDP command, `on` = CDP event. */
export class Page {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.waiting = new Map();
    this.listeners = new Map();
    ws.addEventListener('close', () => {
      for (const [, w] of this.waiting) w.reject(new Error(`${w.method}: DevTools socket closed`));
      this.waiting.clear();
    });
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.waiting.has(m.id)) {
        const w = this.waiting.get(m.id);
        this.waiting.delete(m.id);
        if (m.error) w.reject(new Error(`${w.method}: ${m.error.message}`));
        else w.resolve(m.result);
      } else if (m.method) {
        for (const fn of this.listeners.get(m.method) || []) { try { fn(m.params); } catch (_) { /* a listener must not kill the pump */ } }
      }
    });
  }
  send(method, params = {}, timeoutMs = 12000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.waiting.delete(id)) reject(new Error(`${method}: no answer within ${timeoutMs} ms`));
      }, timeoutMs);
      this.waiting.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
        method
      });
      try { this.ws.send(JSON.stringify({ id, method, params })); }
      catch (e) { this.waiting.delete(id); clearTimeout(timer); reject(e); }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  /** Evaluate an expression in the page; awaits promises; throws on exceptions. */
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('page exception: ' + ((d.exception && (d.exception.description || d.exception.value)) || d.text));
    }
    return r.result.value;
  }
  async goto(url) {
    const loaded = new Promise((resolve) => { const off = (p) => resolve(p); this.on('Page.loadEventFired', off); });
    await this.send('Page.navigate', { url });
    await Promise.race([loaded, sleep(15000)]);
  }
  /** A trusted mouse click at page coordinates (isTrusted === true in the page). */
  async clickAt(x, y) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }
  async typeText(text) { await this.send('Input.insertText', { text }); }
  async screenshot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
  }
  close() { try { this.ws.close(); } catch (_) { /* gone */ } }
}

export class Browser {
  constructor(child, port, profile) { this.child = child; this.port = port; this.profile = profile; }

  /** Open a new tab at about:blank and attach. */
  async newPage(width = 1280, height = 900, scale = 1) {
    const t = await new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: this.port, path: '/json/new?about:blank', method: 'PUT' }, (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => { try { resolve(JSON.parse(raw)); } catch (e) { reject(e); } });
      });
      r.on('error', reject);
      r.setTimeout(30000, () => r.destroy(new Error('devtools new-tab timeout')));
      r.end();
    });
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', () => reject(new Error('devtools ws error'))); });
    const p = new Page(ws);
    p.targetId = t.id;
    await p.send('Page.enable');
    await p.send('Runtime.enable');
    await p.send('Network.enable');
    await p.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    return p;
  }

  async close() {
    try { this.child.kill(); } catch (_) { /* gone */ }
    if (process.platform === 'win32' && this.child.pid) {
      // Chromium leaves helper processes: kill the whole tree.
      try { spawnSync('taskkill', ['/T', '/F', '/PID', String(this.child.pid)], { stdio: 'ignore' }); } catch (_) { /* gone */ }
    }
    await sleep(200);
    try { fs.rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) { /* best effort */ }
  }
}

/**
 * One start attempt. On a loaded runner (several browsers starting at once on 4 vCPU)
 * Edge can take well over the 4 s a steady-state DevTools call gets, so startup has its
 * own long timeouts; launchBrowser retries the whole attempt with a fresh profile.
 */
async function launchOnce(exe, startMs) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-e2e-browser-'));
  const child = spawn(exe, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--mute-audio',
    '--allow-file-access-from-files', 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });
  let dead = false;
  child.on('exit', () => { dead = true; });
  const fail = (msg) => {
    try { child.kill(); } catch (_) { /* gone */ }
    if (process.platform === 'win32' && child.pid) { try { spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { stdio: 'ignore' }); } catch (_) { /* gone */ } }
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (_) { /* best effort */ }
    return new Error(msg);
  };
  // With port 0 the browser writes the port it chose to DevToolsActivePort.
  const portFile = path.join(profile, 'DevToolsActivePort');
  const t0 = Date.now();
  let port = 0;
  while (!port) {
    if (dead) throw fail('browser exited before opening DevTools');
    if (Date.now() - t0 > startMs) throw fail(`browser did not open DevTools within ${Math.round(startMs / 1000)} s`);
    try { port = parseInt(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0], 10) || 0; } catch (_) { /* not yet */ }
    if (!port) await sleep(100);
  }
  try { await getJson(port, '/json/version', startMs); } catch (e) { throw fail('devtools did not answer: ' + e.message); }
  return new Browser(child, port, profile);
}

export async function launchBrowser() {
  const exe = findBrowser();
  if (!exe) throw new Error('no Edge/Chrome found (set EEM_E2E_BROWSER=<path to msedge.exe or chrome.exe>)');
  const attempts = Math.max(1, Number(process.env.EEM_E2E_BROWSER_ATTEMPTS) || 3);
  const startMs = Number(process.env.EEM_E2E_BROWSER_START_MS) || 45000;
  let last = null;
  for (let i = 1; i <= attempts; i += 1) {
    try { return await launchOnce(exe, startMs); } catch (e) {
      last = e;
      console.error(`browser start attempt ${i}/${attempts} failed: ${e.message}`);
      await sleep(1000 * i);
    }
  }
  throw last;
}