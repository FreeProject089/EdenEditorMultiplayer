#!/usr/bin/env node
'use strict';
// eem: the EEM command line for a terminal. No dependency, plain Node.
//
//   eem status                      eem branch switch roads --yes
//   eem sessions                    eem branch merge roads into main --strategy ours
//   eem host "Night op" --private   eem save before the assault
//   eem join K7Q2MX                 eem restore latest --yes
//   eem                             (no words: an interactive prompt with history and Tab)
//
// The command set, the parser, the help and the executor are launcher/src/ui/components/
// commands.js: the SAME file the in-game panel and the launcher's browser console use.
//
// Two ways to reach the running things, and why the first is the default:
//
//   LAUNCHER (default)   http://127.0.0.1:8181, or --launcher / EEM_LAUNCHER.
//       The launcher already holds what a command needs and a terminal should not: the
//       server's address, the admin token, your name and colour, and the one writer of
//       the "launch order" file that a running Eden polls every 5 seconds (that is how
//       `host` and `join` reach the game that is already open, with no new channel into
//       Arma). A terminal talks to it exactly as the launcher's own page does: loopback
//       only, the per-process CSRF token read from the page, JSON bodies. The admin token
//       never leaves the launcher, so this program never has it and cannot print it.
//
//   SERVER (--server URL or EEM_SERVER)   for a dedicated server with no launcher.
//       Uses the server's admin HTTP API (the very routes the launcher maps). The token is
//       read from the EEM_ADMIN_TOKEN environment variable ONLY: a command-line argument
//       would sit in the process list. It is sent in the x-eem-admin header, never in a
//       URL, never printed. `host` needs the launcher (nothing else can start a session
//       from an open Eden); `join` places a listening client through /v1/client/join.
//
// History as a file (these two read and write FILES, so they live here, not in the shared command table):
//   eem export <session> [file] [--format json|md|html] [--yes]   the whole history of a session
//   eem import <file> [--id NAME] [--title T]                      a new session from such a file
// Both need the admin token (the launcher has it; with --server it is EEM_ADMIN_TOKEN).
//
// Not available from a terminal, on purpose: connect, disconnect, leave, undo, redo. They act on
// the client's own state inside Arma, and the only channel into the game is the order file,
// which carries host / join / solo. A new channel would need new SQF that cannot be tested
// without the game, so those five stay in the panel's command line (docs/GUIDE.md).
//
// Exit codes: 0 done, 1 refused or failed, 2 bad command line, 3 nothing to talk to.

const http = require('node:http');
const https = require('node:https');
const path = require('node:path');

const CMD = require(path.join(__dirname, '..', 'launcher', 'src', 'ui', 'components', 'commands.js'));

const OPTION_HELP = [
  'Options (before or after the command):',
  '  --launcher URL    the launcher to talk to (default http://127.0.0.1:8181, or EEM_LAUNCHER / EEM_LAUNCHER_PORT)',
  '  --server URL      talk to an EEM server directly (admin token from EEM_ADMIN_TOKEN); or EEM_SERVER',
  '  --client ID       which connected game to act for, when several are connected',
  '  --session ID      which session, when the game is not in one yet',
  '  --yes, -y         confirm a destructive command (switch, delete, restore) without being asked',
  '  --json            print one JSON object (ok, lines, data) instead of text',
  '  --lang en|fr      language of the messages (default: from LANG, else en)',
  '  --timeout MS      per request, default 8000',
  '  -i                interactive prompt (also when there are no words and stdin is a terminal)',
  '  --format json|md|html   for export: the archive (default), a Markdown or an HTML summary',
  '  --id NAME, --title T    for import: the id and the title of the session that is created',
  '  --help, --version'
];

// ---------------------------------------------------------------- argv
/** Transport options come out; what is left is the command, rebuilt into one line. */
function splitArgv(argv) {
  const opt = { launcher: '', server: '', lang: '', timeout: 8000, interactive: false, help: false, version: false, ctx: [], json: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    // Options that mean "for this game / this session / as JSON" belong to every command typed
    // in this run, so they are kept apart from the words of the command itself.
    const cm = /^--(client|session)(?:=(.*))?$/.exec(a);
    if (cm) {
      let v = cm[2];
      if (v === undefined) { v = argv[i + 1]; i += 1; }
      if (v === undefined) return { error: 'Option --' + cm[1] + ' needs a value.' };
      opt.ctx.push('--' + cm[1], v);
      continue;
    }
    if (a === '--json') { opt.json = true; continue; }
    const m = /^--(launcher|server|lang|timeout)(?:=(.*))?$/.exec(a);
    if (m) {
      let v = m[2];
      if (v === undefined) { v = argv[i + 1]; i += 1; }
      if (v === undefined) return { error: 'Option --' + m[1] + ' needs a value.' };
      if (m[1] === 'timeout') {
        if (!/^\d{3,6}$/.test(v)) return { error: '--timeout is a number of milliseconds (100 to 600000).' };
        opt.timeout = Math.min(600000, Math.max(100, Number(v)));
      } else opt[m[1]] = v;
    } else if (a === '-i' || a === '--interactive') opt.interactive = true;
    else if (a === '--help' || a === '-h') opt.help = true;
    else if (a === '--version') opt.version = true;
    else rest.push(a);
  }
  return { opt, rest };
}
const quote = (w) => (w === '' || /[\s"']/.test(w) ? '"' + w.replace(/(["\\])/g, '\\$1') + '"' : w);
const lineOf = (words) => words.map(quote).join(' ');

// ---------------------------------------------------------------- http
function isLoopback(host) { return /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i.test(host); }
function parseBase(raw, what) {
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'http://' + raw); } catch (_) { return { error: what + ' is not an address: ' + String(raw).slice(0, 80) }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: what + ' must be http or https.' };
  if (u.username || u.password) return { error: what + ' must not carry credentials; the admin token comes from EEM_ADMIN_TOKEN.' };
  return { url: u };
}
/** One JSON request. Never rejects with headers in the message: a failure says the host and the cause only. */
function request(base, method, p, body, headers, timeout) {
  return new Promise((resolve, reject) => {
    const lib = base.protocol === 'https:' ? https : http;
    const data = body === undefined ? undefined : JSON.stringify(body);
    const h = Object.assign({}, headers || {});
    if (data !== undefined) { h['content-type'] = 'application/json'; h['content-length'] = String(Buffer.byteLength(data)); }
    const rq = lib.request({ protocol: base.protocol, hostname: base.hostname.replace(/^\[|\]$/g, ''), port: base.port || (base.protocol === 'https:' ? 443 : 80), path: p, method, headers: h }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= 40 * 1024 * 1024) chunks.push(c); });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) { /* not JSON: kept as text */ }
        resolve({ status: res.statusCode || 0, body: json === null ? { raw: text.slice(0, 2000) } : json, text });
      });
    });
    rq.setTimeout(timeout, () => rq.destroy(new Error('timed out after ' + timeout + ' ms')));
    rq.on('error', (e) => reject(new Error(base.host + ': ' + (e && (e.code || e.message) || 'request failed'))));
    if (data !== undefined) rq.write(data);
    rq.end();
  });
}

/** The launcher: CSRF token read from the page, as the browser does, then JSON posts. */
function launcherIo(base, timeout) {
  let csrf = '';
  async function token() {
    if (csrf) return csrf;
    const page = await request(base, 'GET', '/', undefined, {}, timeout);
    const m = /<meta name="eem-csrf" content="([0-9a-f]{32,})"/.exec(page.text || '');
    if (!m) throw new Error(base.host + ' is not an EEM launcher (no CSRF token in its page)');
    csrf = m[1];
    return csrf;
  }
  return {
    get: (p) => request(base, 'GET', p, undefined, {}, timeout),
    post: async (p, body) => request(base, 'POST', p, body, { 'x-eem-csrf': await token() }, timeout)
  };
}

/** A server with no launcher: the launcher's routes, answered from the server's own. */
function serverIo(base, adminToken, timeout) {
  const ah = adminToken ? { 'x-eem-admin': adminToken } : {};
  const get = (p) => request(base, 'GET', p, undefined, ah, timeout);
  const post = (p, b) => request(base, 'POST', p, b, ah, timeout);
  const ok = (body) => ({ status: 200, body });
  return {
    async get(p) {
      if (p.startsWith('/api/export?')) {
        const q = new URLSearchParams(p.split('?')[1]);
        return get('/v1/session/' + encodeURIComponent(q.get('sessionId') || '') + '/export?format=' + encodeURIComponent(q.get('format') || 'json'));
      }
      if (p === '/api/health') { const r = await request(base, 'GET', '/health', undefined, {}, timeout); return ok({ ok: r.status === 200, eem: r.body }); }
      if (p === '/api/config') return ok({ serverUrl: base.origin, adminTokenSet: !!adminToken });
      if (p === '/api/launch/state') return ok({ message: 'no launcher: the state of the game is not known from here' });
      if (p === '/api/clients') return get('/admin/api/clients');
      if (p.startsWith('/api/git?')) return get('/admin/api/git?' + p.split('?')[1]);
      if (p.startsWith('/api/presence?')) return get('/admin/api/presence?' + p.split('?')[1]);
      if (p === '/api/sessions') {
        const pub = await request(base, 'GET', '/v1/sessions', undefined, {}, timeout);
        const rows = (pub.body && (pub.body.lobbies || pub.body.sessions)) || [];
        const codes = {};
        const managed = [];
        let privileged = false;
        if (adminToken) {
          const ov = await get('/admin/api/overview');
          if (ov.status === 200 && Array.isArray(ov.body.sessions)) {
            privileged = true;
            for (const s of ov.body.sessions) {
              if (s.code) codes[s.sessionId] = s.code;
              const pubRow = rows.find((x) => x.sessionId === s.sessionId);
              managed.push({ sessionId: s.sessionId, title: (pubRow && pubRow.title) || s.sessionId, players: (s.players || []).filter((q) => q && q.connected !== false).length, maxPlayers: s.maxPlayers || 0, revision: s.revision || 0, hasPassword: !!s.hasPassword, host: s.host || '' });
            }
          }
        }
        return ok({ sessions: rows, codes, privileged, managed });
      }
      return { status: 404, body: { error: 'not-found' } };
    },
    async post(p, b) {
      if (p === '/api/console') {
        const a = String(b.action || '');
        const base1 = { sessionId: b.sessionId };
        if (b.clientId) base1.clientId = b.clientId;
        if (a.startsWith('branch.')) return post('/admin/api/branch', Object.assign(base1, b, { action: a.slice(7) }));
        if (a === 'snapshot.save') return post('/admin/api/snapshot', Object.assign(base1, { label: b.label }));
        if (a === 'snapshot.restore') return post('/admin/api/snapshot/restore', Object.assign(base1, { rev: b.rev }));
        if (a === 'snapshot.diff') return post('/admin/api/snapshot/diff', Object.assign(base1, { rev: b.rev }));
        return ok({ ok: false, error: 'unknown-action', message: 'Unknown action.' });
      }
      if (p === '/api/import') return post('/admin/api/import', b);
      if (p === '/api/play') {
        if (b.role === 'host') return ok({ ok: false, error: 'needs-launcher', message: 'host needs the launcher: only it can start a session from the Eden that is open. Run this command without --server.' });
        const cl = await get('/admin/api/clients');
        const list = (cl.body && cl.body.clients) || [];
        const target = list.find((c) => c && c.listening && c.clientId);
        if (!target) return { status: 409, body: { ok: false, error: 'no-listening-client', message: 'No Eden client is waiting to join: open Eden with the EEM mod and connect it first.' } };
        const r = await post('/v1/client/join', { clientId: target.clientId, code: b.code });
        if (r.status === 200 && r.body && !r.body.error) return ok({ ok: true, placed: true });
        return { status: r.status || 400, body: { ok: false, error: (r.body && r.body.error) || 'refused', message: (r.body && (r.body.detail || r.body.error)) || 'refused' } };
      }
      return { status: 404, body: { error: 'not-found' } };
    }
  };
}

// ---------------------------------------------------------------- output
function painter(stream, noColor) {
  const on = !noColor && stream.isTTY && !process.env.NO_COLOR;
  const c = (code, s) => (on ? '\u001b[' + code + 'm' + s + '\u001b[0m' : s);
  return { err: (s) => c('31', s), ok: (s) => c('32', s), head: (s) => c('1;33', s), dim: (s) => c('2', s), warn: (s) => c('33', s), info: (s) => s, row: (s) => s };
}
function printResult(res, out, err, asJson, noColor) {
  if (asJson) { out.write(JSON.stringify({ ok: res.ok, code: res.code || null, lines: res.lines, data: res.data === undefined ? null : res.data }) + '\n'); return; }
  const po = painter(out, noColor), pe = painter(err, noColor);
  // A refused command is reported whole on stderr (its error, the hint, the usage): a script that
  // captures stdout gets nothing from a failure, and a person at a terminal sees it all.
  const toErr = !res.ok && !!res.code;
  for (const l of res.lines) {
    if (l.k === 'err') err.write(pe.err(l.t) + '\n');
    else if (toErr) err.write((pe[l.k] || pe.info)(l.t) + '\n');
    else out.write((po[l.k] || po.info)(l.t) + '\n');
  }
}

// ---------------------------------------------------------------- the run
function chooseLang(opt, env) {
  const l = String(opt.lang || env.EEM_LANG || env.LANG || env.LC_ALL || '').toLowerCase();
  return /^fr/.test(l) ? 'fr' : 'en';
}

/** Which transport, and is it allowed? Returns {io, label} or {error}. */
function transport(opt, env) {
  const server = opt.server || (!opt.launcher ? env.EEM_SERVER : '') || '';
  if (server) {
    const b = parseBase(server, '--server');
    if (b.error) return { error: b.error };
    const tok = env.EEM_ADMIN_TOKEN || '';
    return { io: serverIo(b.url, tok, opt.timeout), label: 'server ' + b.url.origin, warn: (!tok ? 'No EEM_ADMIN_TOKEN in the environment: only what needs no token will work.' : (b.url.protocol === 'http:' && !isLoopback(b.url.hostname) ? 'The admin token goes to ' + b.url.host + ' over plain http; use https if the network is not yours.' : '')) };
  }
  const raw = opt.launcher || env.EEM_LAUNCHER || 'http://127.0.0.1:' + (env.EEM_LAUNCHER_PORT || '8181');
  const b = parseBase(raw, '--launcher');
  if (b.error) return { error: b.error };
  if (!isLoopback(b.url.hostname)) return { error: 'The launcher is only reachable from this PC: --launcher must be localhost or 127.0.0.1. For a remote server use --server.' };
  return { io: launcherIo(b.url, opt.timeout), label: 'launcher ' + b.url.origin };
}

async function runOne(cmd, io, ctx) {
  try { return await CMD.runLauncher(cmd, io, ctx); } catch (e) {
    return { ok: false, lines: [{ k: 'err', t: String((e && e.message) || e) }], code: 'unreachable' };
  }
}

/** Ask once. The answer is only ever "yes" typed in full. */
function ask(readline, prompt, input, out) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input, output: out, terminal: false });
    out.write(prompt);
    let done = false;
    rl.once('line', (l) => { done = true; rl.close(); resolve(String(l).trim().toLowerCase() === 'yes'); });
    rl.once('close', () => { if (!done) resolve(false); });
  });
}

/** `export` and `import`: they move files, which the shared command table (also used in a browser and in the game) cannot do. */
async function fileCommand(verb, words, opt, io, lang, out, err, asJson) {
  const fr = lang === 'fr';
  const say = (ok, code, text, data) => {
    if (asJson) out.write(JSON.stringify({ ok, code: code || null, lines: [{ k: ok ? 'ok' : 'err', t: text }], data: data === undefined ? null : data }) + '\n');
    else (ok ? out : err).write(text + '\n');
    return ok ? 0 : (code === 'unreachable' ? 3 : (code === 'usage' ? 2 : 1));
  };
  const pos = [];
  const f = { format: 'json', id: '', title: '', yes: false };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const m = /^--(format|id|title)(?:=(.*))?$/.exec(w);
    if (m) { let v = m[2]; if (v === undefined) { v = words[i + 1]; i += 1; } if (v === undefined) return say(false, 'usage', 'Option --' + m[1] + (fr ? ' attend une valeur.' : ' needs a value.')); f[m[1]] = v; }
    else if (w === '--yes' || w === '-y') f.yes = true;
    else pos.push(w);
  }
  const ctxSession = (() => { const i = opt.ctx.indexOf('--session'); return i >= 0 ? opt.ctx[i + 1] : ''; })();
  try {
    if (verb === 'export') {
      const sid = pos[0] || ctxSession;
      if (!sid) return say(false, 'usage', 'usage: eem export <session> [file] [--format json|md|html]');
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(sid)) return say(false, 'usage', (fr ? 'Identifiant de session invalide : ' : 'Not a session id: ') + String(sid).slice(0, 40));
      if (!['json', 'md', 'html'].includes(f.format)) return say(false, 'usage', fr ? '--format vaut json, md ou html.' : '--format is json, md or html.');
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      const file = pos[1] || ('EEM_' + sid + '_' + stamp + '.' + f.format);
      const fs = require('node:fs');
      if (file !== '-' && fs.existsSync(file) && !f.yes) return say(false, 'exists', (fr ? 'Le fichier existe déjà : ' : 'The file already exists: ') + file + (fr ? ' (ajoutez --yes pour l’écraser)' : ' (add --yes to overwrite)'));
      const r = await io.get('/api/export?sessionId=' + encodeURIComponent(sid) + '&format=' + f.format);
      if (r.status !== 200) {
        const why = (r.body && (r.body.message || r.body.error)) || ('HTTP ' + r.status);
        return say(false, r.status === 403 ? 'forbidden' : 'refused', (fr ? 'Export refusé : ' : 'Export refused: ') + why + (r.status === 403 ? (fr ? ' (il faut le jeton admin)' : ' (this needs the admin token)') : ''));
      }
      if (file === '-') { out.write(r.text); return 0; }
      fs.writeFileSync(file, r.text);
      return say(true, null, (fr ? 'Historique enregistré : ' : 'History saved: ') + file + ' (' + Buffer.byteLength(r.text) + ' bytes)', { file, bytes: Buffer.byteLength(r.text), format: f.format });
    }
    const file = pos[0];
    if (!file) return say(false, 'usage', 'usage: eem import <file> [--id NAME] [--title T]');
    const fs = require('node:fs');
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return say(false, 'refused', (fr ? 'Lecture impossible : ' : 'Cannot read ') + file); }
    if (Buffer.byteLength(text) > 33 * 1024 * 1024) return say(false, 'refused', fr ? 'Fichier trop gros (33 Mo au plus).' : 'The file is too large (33 MB at most).');
    let archive;
    try { archive = JSON.parse(text); } catch (_) { return say(false, 'refused', fr ? 'Ce fichier n’est pas du JSON.' : 'That file is not JSON.'); }
    const body = { archive };
    if (f.id) body.sessionId = f.id;
    if (f.title) body.title = f.title;
    const r = await io.post('/api/import', body);
    const b = r.body || {};
    if (r.status === 200 && b.ok) return say(true, null, (fr ? 'Session créée : ' : 'Session created: ') + b.sessionId + (fr ? '. Code d’invitation : ' : '. Join code: ') + b.code + ' (' + b.ops + ' ops, ' + b.snapshots + (fr ? ' versions)' : ' versions)'), b);
    return say(false, r.status === 403 ? 'forbidden' : 'refused', (fr ? 'Import refusé : ' : 'Import refused: ') + (b.message || b.error || ('HTTP ' + r.status)) + (r.status === 403 ? (fr ? ' (il faut le jeton admin)' : ' (this needs the admin token)') : ''));
  } catch (e) {
    return say(false, 'unreachable', String((e && e.message) || e));
  }
}

async function main(argv, env, out, err, stdin, opts) {
  opts = opts || {};
  env = env || {};
  const sp = splitArgv(argv);
  if (sp.error) { err.write(sp.error + '\n'); return 2; }
  const opt = sp.opt;
  const lang = chooseLang(opt, env);
  const noColor = !!opts.noColor;
  const isTTY = opts.isTTY !== undefined ? opts.isTTY : !!(stdin && stdin.isTTY);
  if (opt.version) { out.write('eem (command line) ' + require(path.join(__dirname, '..', 'version.json')).launcher + '\n'); return 0; }
  const asJson = opt.json;
  if (opt.help) {
    const lines = CMD.helpLines('', lang, 'cli').map((l) => l.t);
    out.write(['usage: eem [options] <command> [arguments]', ''].concat(lines, ['', OPTION_HELP.join('\n')]).join('\n') + '\n');
    return 0;
  }
  const tp = transport(opt, env);
  if (tp.error) { err.write(tp.error + '\n'); return 2; }
  if (tp.warn && !asJson) err.write(tp.warn + '\n');
  const readline = require('node:readline');
  const ctxBase = { lang, surface: 'cli' };

  async function exec(words) {
    if (words[0] === 'export' || words[0] === 'import') return fileCommand(words[0], words.slice(1).concat([]), opt, tp.io, lang, out, err, asJson);
    const parsed = CMD.parse(lineOf(words.concat(opt.ctx)));
    if (!parsed.ok) {
      printResult({ ok: false, lines: CMD.errorLines(parsed.error, lang), code: parsed.error.code }, out, err, asJson, noColor);
      return 2;
    }
    const cdef = CMD.byId(parsed.cmd.id);
    const ctx = Object.assign({}, ctxBase);
    if (cdef && cdef.danger && !parsed.cmd.flags.yes && isTTY && cdef.where !== 'game') {
      const yes = await ask(readline, '"' + cdef.names[0].join(' ') + '" ' + (lang === 'fr' ? 'est destructive. Tapez yes pour confirmer : ' : 'is destructive. Type yes to confirm: '), stdin, out);
      if (!yes) { printResult({ ok: false, lines: [{ k: 'info', t: lang === 'fr' ? 'Annulé.' : 'Cancelled.' }], code: 'cancelled' }, out, err, asJson, noColor); return 1; }
      ctx.confirmed = true;
    }
    const res = await runOne(parsed.cmd, tp.io, ctx);
    if (res.clear) { if (!asJson && out.isTTY) out.write('\u001b[2J\u001b[H'); return 0; }
    printResult(res, out, err, asJson, noColor);
    return res.ok ? 0 : (res.code === 'unreachable' ? 3 : 1);
  }

  if (sp.rest.length && !opt.interactive) return exec(sp.rest);

  // No words: an interactive prompt on a terminal, or one command per line from a pipe.
  const rl = readline.createInterface({
    input: stdin, output: out, terminal: isTTY && !!out.isTTY, historySize: 100, prompt: 'eem> ',
    completer: (line) => {
      const c = CMD.complete(line, { branches: [], versions: [], lang });
      const hits = c.items.map((i) => i.text);
      return [hits.length ? hits.map((h) => line.slice(0, c.start) + h) : [], line];
    }
  });
  let code = 0;
  if (isTTY) { out.write((lang === 'fr' ? 'EEM : tapez "help" ; Ctrl+D pour quitter. ' : 'EEM: type "help"; Ctrl+D to leave. ') + '(' + tp.label + ')\n'); rl.prompt(); }
  await new Promise((resolve) => {
    let chain = Promise.resolve();
    rl.on('line', (l) => {
      chain = chain.then(async () => {
        const s = String(l).trim();
        if (s && s !== 'exit' && s !== 'quit') {
          const tk = CMD.tokenize(s);
          if (tk.tokens) code = (await exec(tk.tokens)) || code; else code = (await exec([s])) || code;
        }
        if (s === 'exit' || s === 'quit') rl.close(); else if (isTTY) rl.prompt();
      });
    });
    rl.on('close', () => { chain.then(resolve); });
  });
  return code;
}

if (require.main === module) {
  main(process.argv.slice(2), process.env, process.stdout, process.stderr, process.stdin).then((c) => { process.exitCode = c; }, (e) => { process.stderr.write(String((e && e.message) || e) + '\n'); process.exitCode = 3; });
}

module.exports = { main, fileCommand, splitArgv, lineOf, launcherIo, serverIo, transport, OPTION_HELP };
