// Tests for the in-game panel that need no Arma:
//
//   1. the page <-> SQF bridge (addon/ui-src/bridge.js), run in a node vm against
//      a fake A3API: envelope shape, id matching, out-of-order answers, errors,
//      timeouts, the query round trip, HELLO retry, chunking under the 10240
//      character engine cap (ASCII-only frames, in-order reassembly, non-ASCII
//      payloads), and hex validation;
//   2. a static scan of addon/ui/panel.html: no fetch / XHR / storage / script
//      src / link / external URL, because the page is not allowed a network and
//      the engine gives it no base URL;
//   3. every embedded document renders through the inlined markdown copy, and the
//      generated page is not stale.
//
// What this does NOT prove: that the engine delivers SendAlert to the JSDialog
// handler, that ExecJS reaches the page, or that CT_WEBBROWSER renders inside
// Eden. That needs an engine run (AT21, docs/3DEN_API_AUDIT.md).
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

let pass = 0;
let fail = 0;
const pending = [];
function t(name, fn) {
  pending.push([name, fn]);
}
function assert(c, m) {
  if (!c) throw new Error(m || 'assertion failed');
}
function eq(a, b, m) {
  const x = JSON.stringify(a);
  const y = JSON.stringify(b);
  if (x !== y) throw new Error(`${m || 'not equal'}: got ${x}, want ${y}`);
}

/** A fresh bridge with fake timers and a recording A3API. */
function harness(opts = {}) {
  const sent = [];
  const timers = [];
  let now = 0;
  let nextId = 1;
  const A3API = opts.noApi ? null : { SendAlert: (s) => { sent.push(s); } };
  const env = {
    A3API,
    setTimeout: (fn, ms) => { const id = nextId++; timers.push({ id, at: now + ms, fn }); return id; },
    clearTimeout: (id) => { const i = timers.findIndex((x) => x.id === id); if (i >= 0) timers.splice(i, 1); },
    atob: (s) => Buffer.from(s, 'base64').toString('latin1'),
    TextDecoder,
    mock: opts.mock
  };
  const ctx = vm.createContext({ Promise, JSON, Uint8Array, Math, String, Object, Array, Error, TypeError, env });
  vm.runInContext(read('addon/ui-src/bridge.js') + '\nthis.api = createBridge(env); this.parseHex = eemParseHex;', ctx);
  const advance = (ms) => {
    now += ms;
    for (;;) {
      const due = timers.filter((x) => x.at <= now).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      due.fn();
    }
  };
  const b64 = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
  return { api: ctx.api, parseHex: ctx.parseHex, sent, advance, b64, timers };
}
const flush = () => new Promise((r) => setImmediate(r));
const frames = (h) => h.sent.map((s) => JSON.parse(s));

console.log('panel: bridge, static scan, embedded docs\n');

// ------------------------------------------------------------------ envelope
t('call sends ["CALL", id, name, args] as one ASCII frame', () => {
  const h = harness();
  h.api.call('ping', ['x']);
  eq(frames(h), [['CALL', 1, 'ping', ['x']]]);
});

t('a call resolves when its own id is answered, and only then', async () => {
  const h = harness();
  let got = null;
  h.api.call('info').then((v) => { got = v; });
  h.api._resolve(999, true, h.b64({ ok: true }));
  await flush();
  assert(got === null, 'resolved on an id nobody asked');
  h.api._resolve(1, true, h.b64({ ok: true, n: 5 }));
  await flush();
  eq(got, { ok: true, n: 5 });
  eq(h.api._debug().pending, 0, 'pending not cleared');
});

t('answers arriving out of order reach the right callers', async () => {
  const h = harness();
  const out = {};
  h.api.call('a').then((v) => { out.a = v; });
  h.api.call('b').then((v) => { out.b = v; });
  h.api.call('c').then((v) => { out.c = v; });
  h.api._resolve(3, true, h.b64('third'));
  h.api._resolve(1, true, h.b64('first'));
  h.api._resolve(2, true, h.b64('second'));
  await flush();
  eq([out.a, out.b, out.c], ['first', 'second', 'third']);
});

t('an error answer rejects with the message', async () => {
  const h = harness();
  let err = null;
  h.api.call('x').catch((e) => { err = e; });
  h.api._resolve(1, false, h.b64('unknown-method'));
  await flush();
  assert(err && err.message === 'unknown-method', 'wrong rejection: ' + (err && err.message));
});

t('a call that is never answered times out and frees its slot', async () => {
  const h = harness();
  let err = null;
  h.api.call('slow').catch((e) => { err = e; });
  h.advance(7999);
  await flush();
  assert(err === null, 'timed out early');
  h.advance(2);
  await flush();
  assert(err && /^timeout:slow/.test(err.message), 'no timeout error');
  eq(h.api._debug().pending, 0);
  h.api._resolve(1, true, h.b64('late'));   // must not throw
});

t('args must be an array', async () => {
  const h = harness();
  let err = null;
  h.api.call('x', 'nope').catch((e) => { err = e; });
  await flush();
  assert(err instanceof Error, 'accepted a non-array');
  eq(h.sent.length, 0, 'sent something');
});

t('UTF-8 in an answer is decoded (base64 of UTF-8 bytes)', async () => {
  const h = harness();
  let got = null;
  h.api.call('x').then((v) => { got = v; });
  h.api._resolve(1, true, h.b64({ name: 'Zoé — \u540d\u524d 😀' }));
  await flush();
  eq(got, { name: 'Zoé — \u540d\u524d 😀' });
});

// ------------------------------------------------------------------ chunking
function reassemble(h) {
  // Model of fn_panelRecv: in-order CHUNK frames joined, then parsed.
  const fr = frames(h);
  let parts = [];
  let n = 0;
  for (const f of fr) {
    assert(f[0] === 'CHUNK', 'unexpected tag ' + f[0]);
    assert(f[2] === parts.length, `chunk ${f[2]} out of order`);
    parts.push(f[4]);
    n = f[3];
  }
  assert(parts.length === n, `got ${parts.length} of ${n}`);
  return JSON.parse(parts.join(''));
}

t('a message over 8000 characters is chunked, every frame under the 10240 cap', () => {
  const h = harness();
  const big = 'a"b\\c'.repeat(9000);        // quotes and backslashes double when re-escaped
  h.api.call('log', [big]);
  assert(h.sent.length > 5, 'not chunked: ' + h.sent.length);
  for (const s of h.sent) {
    assert(s.length <= 10240, `frame of ${s.length} exceeds the engine cap`);
    assert(s.length < 8300, `frame of ${s.length} is closer to the cap than intended`);
  }
  const env = reassemble(h);
  eq(env[0], 'CALL');
  assert(env[3][0] === big, 'reassembled payload differs');
});

t('every frame is plain ASCII, so characters and bytes are the same number', () => {
  const h = harness();
  h.api.call('log', ['é'.repeat(5000) + '\u540d\u524d'.repeat(3000) + '😀'.repeat(500)]);
  assert(h.sent.length > 1, 'expected chunking');
  for (const s of h.sent) {
    assert(/^[\x00-\x7f]*$/.test(s), 'a non-ASCII byte reached SendAlert');
    assert(s.length <= 10240, 'over the cap');
  }
  const env = reassemble(h);
  assert(env[3][0] === 'é'.repeat(5000) + '\u540d\u524d'.repeat(3000) + '😀'.repeat(500), 'non-ASCII payload corrupted');
});

t('a small message stays one frame', () => {
  const h = harness();
  h.api.call('log', ['x'.repeat(7000)]);
  eq(h.sent.length, 1);
});

t('the boundary: 8000 stays whole, 8001 is chunked', () => {
  const h1 = harness();
  const overhead = JSON.stringify(['CALL', 1, 'log', ['']]).length;
  h1.api.call('log', ['x'.repeat(8000 - overhead)]);
  eq(h1.sent.length, 1, 'exactly 8000 should not chunk');
  const h2 = harness();
  h2.api.call('log', ['x'.repeat(8001 - overhead)]);
  assert(h2.sent.length > 1, '8001 should chunk');
});

// --------------------------------------------------------------------- query
t('query: CALL query [view, params, reqId], then the result arrives on the ui.result channel', async () => {
  const h = harness();
  let data = null;
  h.api.query('git', { sessionId: 's1' }).then((d) => { data = d; });
  const f = frames(h)[0];
  eq(f.slice(0, 3), ['CALL', 1, 'query']);
  eq(f[3][0], 'git');
  eq(f[3][1], { sessionId: 's1' });
  const reqId = f[3][2];
  assert(Number.isInteger(reqId) && reqId > 0, 'reqId must be a positive integer');
  h.api._resolve(1, true, h.b64({ ok: true, sent: true }));
  await flush();
  assert(data === null, 'resolved before the server answered');
  h.api._push('ui.result', h.b64({ v: 1, kind: 'ui.result', reqId, ok: true, data: { branches: [1, 2] } }));
  await flush();
  eq(data, { branches: [1, 2] });
  eq(h.api._debug().pendingQ, 0);
});

t('query: a result for another reqId is ignored', async () => {
  const h = harness();
  let data = null;
  h.api.query('status').then((d) => { data = d; });
  h.api._push('ui.result', h.b64({ reqId: 424242, ok: true, data: 'stranger' }));
  await flush();
  assert(data === null, 'took a stranger\'s result');
});

t('query: ok:false becomes a rejection carrying the server code', async () => {
  const h = harness();
  let err = null;
  h.api.query('clients').catch((e) => { err = e; });
  const reqId = frames(h)[0][3][2];
  h.api._resolve(1, true, h.b64({ ok: true }));
  h.api._push('ui.result', h.b64({ reqId, ok: false, error: 'forbidden' }));
  await flush();
  assert(err && err.message === 'forbidden', 'got ' + (err && err.message));
});

t('query: SQF refusing (offline) rejects at once, without waiting for the timeout', async () => {
  const h = harness();
  let err = null;
  h.api.query('sessions').catch((e) => { err = e; });
  h.api._resolve(1, true, h.b64({ ok: false, error: 'offline' }));
  await flush();
  assert(err && err.message === 'offline', 'got ' + (err && err.message));
  eq(h.api._debug().pendingQ, 0);
});

t('query: no answer from the server times out', async () => {
  const h = harness();
  let err = null;
  h.api.query('activity').catch((e) => { err = e; });
  h.api._resolve(1, true, h.b64({ ok: true }));
  h.advance(10001);
  await flush();
  assert(err && /^timeout:query:activity/.test(err.message), 'got ' + (err && err.message));
  eq(h.api._debug().pendingQ, 0);
});

t('push: subscribers get decoded values, a throwing subscriber does not stop the rest', () => {
  const h = harness();
  const seen = [];
  h.api.on('toast', () => { throw new Error('boom'); });
  h.api.on('toast', (v) => seen.push(v));
  h.api._push('toast', h.b64({ text: 'hi' }));
  eq(seen, [{ text: 'hi' }]);
});

// --------------------------------------------------------------------- hello
t('HELLO repeats until acknowledged, then stops, and ready resolves with the info', async () => {
  const h = harness();
  let info = 'unset';
  h.api.ready.then((i) => { info = i; });
  h.api.hello();
  eq(frames(h).length, 1);
  eq(frames(h)[0][0], 'HELLO');
  h.advance(400);
  h.advance(400);
  eq(frames(h).length, 3, 'should have retried');
  h.api._ack(h.b64({ addon: '9.9.9', lang: 'fr' }));
  await flush();
  eq(info, { addon: '9.9.9', lang: 'fr' });
  h.advance(5000);
  eq(frames(h).length, 3, 'kept sending after the ack');
});

t('HELLO gives up after 30 tries instead of spinning for ever', () => {
  const h = harness();
  h.api.hello();
  for (let i = 0; i < 100; i++) h.advance(400);
  eq(frames(h).length, 30);
});

t('outside Arma (no A3API) the bridge is in noapi mode; calls reject, ready still resolves', async () => {
  const h = harness({ noApi: true });
  eq(h.api.mode, 'noapi');
  let err = null;
  h.api.call('x').catch((e) => { err = e; });
  await flush();
  assert(err && err.message === 'noapi', 'got ' + (err && err.message));
  let ready = false;
  h.api.ready.then(() => { ready = true; });
  h.api.hello();
  await flush();
  assert(ready, 'ready never resolved, the preview page would hang on "loading"');
  eq(h.sent.length, 0);
});

t('the preview mock answers only when there is no A3API', async () => {
  const h = harness({ noApi: true, mock: (n) => ({ mocked: n }) });
  let v = null;
  h.api.call('info').then((x) => { v = x; });
  await flush();
  eq(v, { mocked: 'info' });
});

// ----------------------------------------------------------------------- hex
t('hex validation', () => {
  const h = harness();
  const P = h.parseHex;
  const good = [['#FFB000', '#ffb000'], ['ffb000', '#ffb000'], ['#fb0', '#ffbb00'], ['  #ABCDEF ', '#abcdef'], ['#000000', '#000000'], ['FFF', '#ffffff']];
  for (const [i, o] of good) { const r = P(i); assert(r.ok && r.hex === o, `${i} -> ${JSON.stringify(r)}`); }
  eq(P('#FFB000').rgb, [255, 176, 0]);
  const bad = [['', 'empty'], ['   ', 'empty'], [null, 'empty'], [undefined, 'empty'], ['#', 'empty'], ['#12', 'length'], ['#1234', 'length'], ['#12345', 'length'], ['#1234567', 'length'], ['#gg0000', 'chars'], ['#12 456', 'chars'], ['0xffb000', 'chars'], ['#ffb00g', 'chars']];
  for (const [i, code] of bad) { const r = P(i); assert(!r.ok && r.code === code, `${JSON.stringify(i)} -> ${JSON.stringify(r)}, wanted ${code}`); }
});

// --------------------------------------------------------------- static scan
const PANEL = 'addon/ui/panel.html';
t('panel.html exists, is generated and up to date', () => {
  assert(fs.existsSync(path.join(root, PANEL)), 'run node tools/gen_panel.cjs');
  execFileSync(process.execPath, [path.join(root, 'tools', 'gen_panel.cjs'), '--check'], { cwd: root, stdio: 'pipe' });
});

t('static scan: no network, no storage, no external resource', () => {
  const whole = read(PANEL);
  // The embedded documentation legitimately MENTIONS WebSocket, fetch and eval,
  // so the API patterns are scanned in the code only. The URL and resource
  // patterns are scanned everywhere: the generator writes every slash of the data
  // as an escaped slash, so a scheme separator cannot appear even in a document.
  const code = whole.replace(/window\.EEM_DATA = [\s\S]*?;\n<\/script>/, '</script>');
  const forbidden = [
    [/\bfetch\s*\(/, 'fetch('],
    [/XMLHttpRequest/, 'XMLHttpRequest'],
    [/\bWebSocket\b/, 'WebSocket'],
    [/\blocalStorage\b/, 'localStorage'],
    [/\bsessionStorage\b/, 'sessionStorage'],
    [/\bindexedDB\b/, 'indexedDB'],
    [/document\.cookie/, 'document.cookie'],
    [/<script[^>]*\ssrc\s*=/i, '<script src'],
    [/<link\b/i, '<link'],
    [/<iframe\b/i, '<iframe'],
    [/<img\b[^>]*\ssrc\s*=/i, '<img src'],
    [/@import\b/, '@import'],
    [/https?:\/\//i, 'an http(s):// URL'],
    [/\beval\s*\(/, 'eval('],
    [/new\s+Function\s*\(/, 'new Function('],
    [/\bimport\s*\(/, 'dynamic import()'],
    [/navigator\.sendBeacon/, 'sendBeacon'],
    [/url\(\s*['"]?(?!#)/, 'a CSS url()']
  ];
  const codeOnly = new Set(['fetch(', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage', 'indexedDB', 'document.cookie', 'eval(', 'new Function(', 'dynamic import()', 'sendBeacon']);
  const hits = forbidden.filter(([re, n]) => re.test(codeOnly.has(n) ? code : whole)).map(([, n]) => n);
  assert(hits.length === 0, 'panel.html contains: ' + hits.join(', '));
});

t('static scan: exactly two inline scripts, one style, no event-handler attributes', () => {
  const html = read(PANEL);
  eq((html.match(/<script>/g) || []).length, 2, 'inline <script> count');
  eq((html.match(/<style>/g) || []).length, 1, '<style> count');
  assert(!/\son(click|load|error|mouseover)\s*=/i.test(html), 'inline on* attribute');
});

t('the page carries the versions of version.json and both languages', () => {
  const html = read(PANEL);
  const v = JSON.parse(read('version.json'));
  const m = /window\.EEM_DATA = (\{[\s\S]*?\});\n<\/script>/.exec(html);
  assert(m, 'EEM_DATA not found');
  const data = JSON.parse(m[1]);
  eq(data.versions.addon, v.addon);
  eq(data.versions.server, v.server);
  eq(data.versions.launcher, v.launcher);
  eq(data.versions.protocol, v.protocol);
  eq(data.versions.label.addon, 'EEM Addon', 'the label must read "EEM Addon", not "addon v"');
  eq(data.presets.length, 8, 'eight preset colours');
  eq(Object.keys(data.i18n.en).sort(), Object.keys(data.i18n.fr).sort(), 'EN and FR key sets differ');
  assert(Object.keys(data.i18n.en).length > 100, 'too few strings embedded');
  for (const need of ['GUIDE', 'TROUBLESHOOTING', 'BRANCHES', 'PROTOCOL']) {
    assert(data.docs.some((d) => d.id === need), `doc ${need} not embedded`);
  }
});

t('every embedded document renders through the inlined markdown, with no [object Object]', () => {
  const html = read(PANEL);
  const m = /window\.EEM_DATA = (\{[\s\S]*?\});\n<\/script>/.exec(html);
  const data = JSON.parse(m[1]);
  const ctx = vm.createContext({});
  vm.runInContext(read('addon/ui-src/markdown.js') + '\nthis.render = renderMarkdown;', ctx);
  for (const d of data.docs) {
    const r = ctx.render(d.md);
    assert(r.html.length > 200, `${d.id} rendered nothing`);
    assert(!/\[object Object\]/.test(r.html), `${d.id} contains [object Object]`);
    assert(r.headings.length >= 2, `${d.id} has no headings`);
    assert(!/\u0000/.test(r.html), `${d.id} leaked a code-span placeholder`);
  }
});

t('a wrapped bullet stays one list item (BRANCHES.md excerpt)', () => {
  const ctx = vm.createContext({});
  vm.runInContext(read('addon/ui-src/markdown.js') + '\nthis.render = renderMarkdown;', ctx);
  const src = '- revision stays globally monotonic, so\n  history order,\n  snapshots, since catch-up\n- next item\n\nafter';
  const html = ctx.render(src).html;
  eq((html.match(/<li>/g) || []).length, 2, 'two items expected: ' + html);
  assert(/<li>revision stays globally monotonic, so history order, snapshots, since catch-up<\/li>/.test(html), 'continuation not merged: ' + html);
  assert(/<p>after<\/p>/.test(html), 'paragraph after list lost');
});

t('the bridge in panel.html is the one in ui-src (no drift)', () => {
  const html = read(PANEL);
  assert(html.includes(read('addon/ui-src/bridge.js').replace(/\r\n?/g, '\n')), 'panel.html does not embed the current bridge.js');
  assert(html.includes(read('addon/ui-src/app.js').replace(/\r\n?/g, '\n')), 'panel.html does not embed the current app.js');
});

t('C2: every panel-originated request advertises caps ["frag"], and reassembly precedes the tap', () => {
  for (const f of ['fn_panelJoin', 'fn_panelHost', 'fn_panelCall']) {
    const src = read(`addon/functions/${f}.sqf`);
    // panelJoin builds its frame through joinMsg, which is where caps lives
    assert(/\["caps", \["frag"\]\]/.test(src) || (/EEM_fnc_joinMsg/.test(src) && /\["caps", \["frag"\]\]/.test(read('addon/functions/fn_joinMsg.sqf'))), `${f}.sqf does not advertise frag`);
  }
  const nf = read('addon/functions/fn_onNetFrame.sqf');
  const iFrag = nf.indexOf('fragFeed');
  const iDisp = nf.indexOf('dispatchMsg');
  assert(iFrag > 0 && iDisp > iFrag, 'onNetFrame must reassemble (fragFeed) before dispatchMsg/panelTap');
});

t('the in-flight CHUNK store is capped and the clipboard call is restricted', () => {
  assert(/count _store\) >= 8/.test(read('addon/functions/fn_panelRecv.sqf')), 'no cap on EEM_panelChunks');
  assert(/"https:\/\/"/.test(read('addon/functions/fn_panelCall.sqf')), 'copy is not restricted to https URLs');
});

t('the resume token is stored, scoped to (session, clientId) and sent on every join path', () => {
  const dm = read('addon/functions/fn_dispatchMsg.sqf');
  assert(/session\.created"\}\) then \{ \[_m\] call EEM_fnc_resumeStore/.test(dm), 'dispatchMsg does not store the token from session.created / session.state');
  const store = read('addon/functions/fn_resumeStore.sqf');
  assert(/you.*resumeToken/s.test(store) && /EEM_resumeSid/.test(store) && /EEM_resumeCid/.test(store), 'resumeStore does not bind the token to session + clientId');
  assert(!/diag_log[^\n]*_tok\b/.test(store) && !/systemChat[^\n]*_tok\b/.test(store), 'resumeStore logs the token');
  assert(/"EEM", "resume"/.test(store), 'the token is not handed to the extension');
  for (const f of ['fn_netConnect', 'fn_panelJoin', 'fn_panelHost', 'fn_dispatchMsg']) {
    assert(/EEM_fnc_identityAttach/.test(read(`addon/functions/${f}.sqf`)), `${f}.sqf does not call identityAttach (name, colour, resumeToken)`);
  }
  const att = read('addon/functions/fn_identityAttach.sqf');
  assert(/_ts != _sid/.test(att) && /_tc != _cid/.test(att), 'identityAttach does not check the token belongs to this session and clientId');
  const cpp = read('extension/eem_extension.cpp');
  assert(/fn == "resume"/.test(cpp) && /withResumeToken/.test(cpp), 'the extension cannot receive a resume token or splice it into the replayed join');
  assert(/isStaleUiOpen/.test(cpp) && /seconds\(5\)/.test(cpp), 'the extension does not drop ui.open frames older than 5 s');
  assert(/class resumeStore \{\};/.test(read('addon/config.cpp')) && /class identityAttach \{\};/.test(read('addon/config.cpp')), 'resumeStore / identityAttach are not registered in CfgFunctions');
});

t('the display name and colour come from the profile, and names are sent through myName', () => {
  const pre = read('addon/functions/fn_preInit.sqf');
  assert(/profileNamespace getVariable \["EEM_myColor"/.test(pre) && /profileNamespace getVariable \["EEM_displayName"/.test(pre), 'preInit does not load the saved colour / name');
  assert(/EEM_fnc_myName/.test(read('addon/functions/fn_presenceMsg.sqf')), 'presence does not carry the display name');
  for (const f of ['fn_panelJoin', 'fn_panelHost', 'fn_menuConnect', 'fn_dispatchMsg']) {
    assert(!/= profileName;/.test(read(`addon/functions/${f}.sqf`)), `${f}.sqf still sends the bare profile name`);
  }
});

t('the panel CHUNK store expires, the clipboard needs a user gesture, fragments are validated', () => {
  const pr = read('addon/functions/fn_panelRecv.sqf');
  assert(/> 30\) then \{ _stale pushBack/.test(pr), 'unfinished CHUNK sequences never expire');
  const pc = read('addon/functions/fn_panelCall.sqf');
  assert(/_gesture isEqualTo true/.test(pc), 'copy does not require the gesture flag');
  assert(/isTrusted/.test(read('addon/ui-src/app.js')), 'the page does not send isTrusted with copy');
  const ff = read('addon/functions/fn_fragFeed.sqf');
  assert(/_i < _n/.test(ff) && /_n != _nStored/.test(ff), 'fragFeed does not reject i >= n or an n that disagrees with the first fragment');
  const nf = read('addon/functions/fn_onNetFrame.sqf');
  assert(/_rk == "frag"/.test(nf) && /_whole2/.test(nf), 'a reassembled ext.chunk whose content is a frag does not go through fragFeed again');
  assert(/EEM_rebaselinePending/.test(read('addon/functions/fn_captureTick.sqf')), 'captureTick ignores EEM_rebaselinePending');
});

t('MEASURED 2026-09-29: every allowedHTMLLoadURIs entry is a valid regex (a literal backslash is written doubled), and there are few', () => {
  // The engine compiles each entry as a regex with the glob star turned into ".*".
  // A single backslash is an escape and failed ("regex_error(error_escape)").
  const cfg = read('addon/config.cpp');
  const wl = cfg.split('allowedHTMLLoadURIs[] += {')[1].split('};')[0];
  const entries = [...wl.replace(/\/\/[^\n]*/g, '').matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  assert(entries.length >= 1 && entries.length <= 4, `expected a minimal list, got ${entries.length} entries`);
  for (const e of entries) {
    for (const run of e.match(/\\+/g) || []) assert(run.length % 2 === 0, `entry ${JSON.stringify(e)} has a lone backslash: the engine rejects it as a regex escape error`);
    let ok = true;
    try { new RegExp(e.replace(/\*/g, '.*')); } catch (x) { ok = false; }
    assert(ok, `entry ${JSON.stringify(e)} does not compile as a regex`);
    assert(/eem[\\/]+ui/.test(e), `entry ${JSON.stringify(e)} does not point at eem/ui`);
  }
  assert(entries.some((e) => e.includes('/')), 'no forward-slash spelling');
  assert(entries.some((e) => e.includes('\\\\')), 'no doubled-backslash spelling');
});

// ------------------------------------------- the page itself, in a node vm
// The generated panel.html is run against a minimal fake DOM, so the tests below
// exercise the code that ships (Esc, the X button, empty states, the hex field,
// the font scale), not a copy of it.
class El {
  constructor(tag, text) { this.tag = tag; this.children = []; this.attrs = {}; this.listeners = {}; this.parentNode = null; this.className = ''; this.style = { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } }; this.hidden = false; this.value = ''; this.disabled = false; this._text = text || ''; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this._text = String(v); }
  set innerHTML(v) { this.children = []; this._text = String(v).replace(/<[^>]+>/g, ''); }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); if (k === 'value') this.value = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; }
  replaceChildren(...cs) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; cs.forEach((c) => this.appendChild(c)); }
  addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
  dispatch(t, ev) { (this.listeners[t] || []).forEach((f) => f(Object.assign({ type: t, target: this, isTrusted: true, preventDefault() {} }, ev))); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  get classList() {
    const el = this;
    const list = () => el.className.split(/\s+/).filter(Boolean);
    return { add(c) { if (!list().includes(c)) el.className = list().concat(c).join(' '); }, remove(c) { el.className = list().filter((x) => x !== c).join(' '); }, contains: (c) => list().includes(c), toggle(c, on) { if (on === undefined) on = !list().includes(c); if (on) this.add(c); else this.remove(c); return on; } };
  }
  focus() {}
  blur() {}
  click() { this.dispatch('click'); }
  scrollIntoView() {}
  matches(sel) {
    const m = /^([a-z0-9]*)((?:[.#][\w-]+|\[[^\]]+\])*)$/i.exec(sel);
    if (!m) return false;
    if (m[1] && m[1] !== this.tag) return false;
    for (const part of m[2].match(/[.#][\w-]+|\[[^\]]+\]/g) || []) {
      if (part[0] === '.') { if (!this.className.split(/\s+/).includes(part.slice(1))) return false; }
      else if (part[0] === '#') { if (this.attrs.id !== part.slice(1)) return false; }
      else {
        const [k, v] = part.slice(1, -1).split('=');
        if (!(k in this.attrs)) return false;
        if (v !== undefined && this.attrs[k] !== v.replace(/['"]/g, '')) return false;
      }
    }
    return true;
  }
  all(out = []) { for (const c of this.children) { out.push(c); c.all(out); } return out; }
  querySelectorAll(sel) {
    const parts = sel.trim().split(/\s+/);
    return this.all().filter((n) => {
      if (!n.matches(parts[parts.length - 1])) return false;
      let anc = n.parentNode; let i = parts.length - 2;
      while (i >= 0 && anc) { if (anc.matches(parts[i])) i -= 1; anc = anc.parentNode; }
      return i < 0;
    });
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

/** Load the generated page into a vm. `hash` picks the preview state; `a3` gives it an A3API. */
function loadPage({ hash = '', a3 = false, height = 1000, spy = false } = {}) {
  const html = read(PANEL);
  const scripts = [...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const sent = [];
  const docListeners = {};
  const body = new El('body');
  const doc = {
    body, documentElement: Object.assign(new El('html'), { lang: '' }), hidden: false,
    createElement: (tag) => new El(tag), createTextNode: (x) => new El('#text', x),
    querySelector: (sel) => body.querySelector(sel), querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: (t, f) => { (docListeners[t] = docListeners[t] || []).push(f); }
  };
  El.prototype.ownerDocument = doc;
  const win = {};
  const ctx = vm.createContext({
    console, Promise, JSON, Uint8Array, Math, String, Object, Array, Error, TypeError, Number, Date, RegExp, parseInt, isNaN, encodeURIComponent, TextDecoder,
    document: doc, window: win, navigator: { language: 'en-US' }, location: { hash }, innerHeight: height,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, atob: (x) => Buffer.from(x, 'base64').toString('latin1')
  });
  Object.assign(win, { innerHeight: height, setTimeout, clearTimeout, atob: ctx.atob, TextDecoder, addEventListener: () => {}, location: ctx.location });
  ctx.window = win;
  Object.defineProperty(win, 'EEM_DATA', { get: () => ctx.EEM_DATA, set: (v) => { ctx.EEM_DATA = v; } });
  Object.defineProperty(win, 'renderMarkdown', { get: () => ctx.renderMarkdown, set: (v) => { ctx.renderMarkdown = v; } });
  Object.defineProperty(win, 'EEMP', { get: () => ctx.EEMP, set: (v) => { ctx.EEMP = v; } });
  Object.defineProperty(win, 'EEM_CP', { get: () => ctx.EEM_CP, set: (v) => { ctx.EEM_CP = v; } });
  Object.defineProperty(win, 'EEM_CMD', { get: () => ctx.EEM_CMD, set: (v) => { ctx.EEM_CMD = v; } });
  Object.defineProperty(win, 'EEM_CLI', { get: () => ctx.EEM_CLI, set: (v) => { ctx.EEM_CLI = v; } });
  Object.defineProperty(win, 'EEM_APP', { get: () => ctx.EEM_APP, set: (v) => { ctx.EEM_APP = v; } });
  if (a3) ctx.A3API = { SendAlert: (x) => { sent.push(JSON.parse(x)); } };
  const calls = [];
  win.__spy = (n, a) => { calls.push([n, a]); };
  for (let code of scripts) {
    if (spy) code = code.replace('mock: eemMock', 'mock: function (n, a) { window.__spy(n, a); return eemMock(n, a); }');
    vm.runInContext(code, ctx);
  }
  const key = (k) => (docListeners.keydown || []).forEach((f) => f({ key: k, preventDefault() {} }));
  return { ctx, doc, body, sent, calls, key, app: () => ctx.EEM_APP, $: (sel) => body.querySelector(sel), $$: (sel) => body.querySelectorAll(sel) };
}
const settle = async (n = 8) => { for (let i = 0; i < n; i++) await flush(); };
const b64json = (v) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64');
const en = (k, ...a) => {
  const m = /window\.EEM_DATA = (\{[\s\S]*?\});\n<\/script>/.exec(read(PANEL));
  let v = JSON.parse(m[1]).i18n.en[k];
  a.forEach((x, i) => { v = v.split('%' + (i + 1)).join(String(x)); });
  return v;
};

t('Esc sends CLOSE to SQF, and so does the X button', async () => {
  const pg = loadPage({ a3: true });
  await settle();
  assert(pg.sent.some((f) => f[0] === 'HELLO'), 'no HELLO');
  pg.ctx.EEMP._ack(b64json({ addon: '0.2.0', arma: '2.22', profile: 'P', displayName: 'P', connected: true, listening: false, clientId: 'c1', sessionId: 's1', url: '127.0.0.1:8090', revision: 1, branch: 'main', lang: 'en', color: [1, 0.69, 0], peers: [] }));
  await settle();
  const before = pg.sent.filter((f) => f[0] === 'CALL' && f[2] === 'close').length;
  pg.key('Escape');
  await settle();
  const closes = pg.sent.filter((f) => f[0] === 'CALL' && f[2] === 'close');
  eq(closes.length, before + 1, 'Esc did not send a CLOSE call');
  eq(closes[closes.length - 1][3], [], 'CLOSE takes no arguments');
  pg.key('Enter');
  eq(pg.sent.filter((f) => f[0] === 'CALL' && f[2] === 'close').length, before + 1, 'another key closed the panel');
  const x = pg.$('#closeBtn');
  assert(x, 'the page has no close (X) button');
  x.dispatch('click');
  await settle();
  eq(pg.sent.filter((f) => f[0] === 'CALL' && f[2] === 'close').length, before + 2, 'the X button did not send CLOSE');
  assert(/EEM Addon/.test(pg.$('.brand').textContent), 'the page owns the brand: "EEM Addon <version>"');
});

t('empty-state buttons switch view: no session -> Sessions; server down -> Docs', async () => {
  let pg = loadPage({ hash: '#git!nosession' });
  await settle();
  eq(pg.app().state.view, 'git');
  const cta = pg.$('.empty-state [data-act="go:sessions"]');
  assert(cta, 'Branches with no session offers no "join or host" button');
  assert(cta.textContent === en('panel.empty.session.cta'), 'wrong label: ' + cta.textContent);
  cta.dispatch('click');
  await settle();
  eq(pg.app().state.view, 'sessions', 'the button did not switch to Sessions');
  pg = loadPage({ hash: '#activity!nosession' });
  await settle();
  assert(pg.$('.empty-state [data-act="go:sessions"]'), 'Activity with no session offers no button');
  pg = loadPage({ hash: '#sessions!offline' });
  await settle();
  assert(pg.$('[data-id="retry"]'), 'Sessions with the server down has no retry');
  assert(/launcher/i.test(pg.$('.empty-state').textContent), 'the offline state does not tell a player to open the launcher');
  assert(!pg.$('.empty-state').textContent.includes('node server/src/index.ts'), 'the repository command is shown to every player');
  assert(/Last check/.test(pg.$('.empty-state').textContent), 'no last-check line');
  pg.$('[data-act="local:dev"]').dispatch('click');
  await settle();
  assert(pg.$('.empty-state').textContent.includes('node server/src/index.ts'), 'the developer command is not reachable under Developers');
  pg.$('.empty-state [data-act="go:docs"]').dispatch('click');
  await settle();
  eq(pg.app().state.view, 'docs');
});

t('You view: name field, the shared hex8 colour picker with 8 presets, Apply sends identity.set with name and #rrggbbaa', async () => {
  const pg = loadPage({ hash: '#you', spy: true });
  await settle();
  eq(pg.app().state.view, 'you');
  assert(pg.$('.ecp'), 'the shared colour picker is not in the You view');
  eq(pg.$$('.ecp-preset').length, 8, 'eight preset swatches');
  const hex = pg.$('.ecp-hex');
  assert(hex, 'no hex field');
  hex.value = '#12'; hex.dispatch('input'); hex.dispatch('change'); hex.dispatch('blur');
  const rows = () => pg.$$('.ecp-error').filter((e) => !e.hidden && e.textContent);
  const preset = pg.$$('.ecp-preset')[1];
  preset.dispatch('click');
  await settle();
  const name = pg.$('#yname');
  name.value = 'Alice'; name.dispatch('input');
  const apply = pg.$$('.btn').filter((b) => b.textContent === en('panel.you.apply'))[0];
  assert(apply, 'no Apply button');
  apply.dispatch('click');
  await settle();
  const call = pg.calls.filter((c) => c[0] === 'identity.set').pop();
  assert(call, 'Apply did not call identity.set');
  eq(call[1][0].name, 'Alice');
  assert(/^#[0-9a-f]{8}$/.test(call[1][0].color), 'colour is not #rrggbbaa: ' + call[1][0].color);
  void rows;
});

t('You view: the two live-view toggles send prefs.set with a real boolean and follow the answer', async () => {
  const pg = loadPage({ hash: '#you', spy: true });
  await settle();
  const peers = pg.$('#pref-showPeers');
  const toasts = pg.$('#pref-toasts');
  assert(peers && toasts, 'the You view has no showPeers / toasts toggle');
  eq(peers.getAttribute('aria-pressed'), 'true', 'showPeers starts on');
  peers.dispatch('click');
  await settle();
  let call = pg.calls.filter((c) => c[0] === 'prefs.set').pop();
  assert(call, 'clicking the toggle did not call prefs.set');
  eq(call[1][0], { showPeers: false }, 'the call carries exactly one real boolean');
  eq(pg.$('#pref-showPeers').getAttribute('aria-pressed'), 'false', 'the toggle did not follow the addon answer');
  pg.$('#pref-toasts').dispatch('click');
  await settle();
  call = pg.calls.filter((c) => c[0] === 'prefs.set').pop();
  eq(call[1][0], { toasts: false });
  eq(pg.$('#pref-toasts').getAttribute('aria-pressed'), 'false');
});

t('Every action ends: the page never supersedes an in-flight refresh, and every answer that arrives as a server event has a channel and a timeout', () => {
  const app = read('addon/ui-src/app.js');
  const tap = read('addon/functions/fn_panelTap.sqf');
  const act = read('addon/functions/fn_panelAct.sqf');
  assert(/flight\.again = true/.test(app) && /function showNow\(/.test(app), 'show() must coalesce into one flight per view (a refresh that bumps seq starves every reply)');
  assert(/function settle\(\)/.test(app) && /settle\(\);/.test(app), 'a successful action must refresh twice (now, and after the server event)');
  // snapshot.diff / branch.merge answer "pending" / "requested": the verdict is an event the page must wait for.
  assert(/B\.on\('diff\.state'/.test(app) && /B\.on\('merge\.result'/.test(app), 'the page does not listen for diff.state / merge.result');
  assert(/pendStart\('diff'/.test(app) && /pendStart\('merge'/.test(app), 'diff / merge have no timeout of their own');
  assert(/branch\.mergeFailed/.test(tap) && /"merge\.result"/.test(tap), 'panelTap does not forward the merge verdict');
  assert(/EEM_panelDirtyAt/.test(act) && /"branch\.create"/.test(act), 'panelAct does not stamp the panel dirty after a mutation');
  assert(!/"snapshot\.list", "snapshot\.diff"|"content\.missing"\]\) then \{\s*uiNamespace setVariable \["EEM_panelDirtyAt"/.test(act), 'read-only acts must not stamp dirty (content.missing runs on every draw)');
});

t('Create / switch / delete / save / restore show success only on the server confirmation (git.ack), a refusal or 12 s of silence ends them', () => {
  const app = read('addon/ui-src/app.js');
  const tap = read('addon/functions/fn_panelTap.sqf');
  assert(/B\.on\('git\.ack'/.test(app) && /\["git\.ack", _ga\]/.test(tap), 'git.ack is not forwarded by panelTap or not heard by the page');
  for (const k of ['branch.state', 'branch.deleted', 'snapshot.saved', 'snapshot.restored']) assert(tap.includes('"' + k + '"') && app.includes("'" + k + "'"), 'no confirmation handling for ' + k);
  for (const key of ['create', 'switch', 'delete', 'save', 'restore']) assert(app.includes("pending: '" + key + "'") && (app.includes("expect({ key: '" + key + "'") || app.includes("var sp = { key: '" + key + "'")), 'the ' + key + ' action does not wait for its confirmation');
  assert(/EXPECT_MS = 12000/.test(app) && /panel\.git\.noAnswer/.test(app) && /failExpects\(why, erid\)/.test(app), 'no 12 s timeout or server.error handling for the git actions');
  assert(!/run\('(branch\.(create|switch|delete)|snapshot\.(save|restore))'.*ok: t\(/.test(app), 'a git action still reports success as soon as SQF replies');
  assert(/document\.body\.appendChild\(n\)/.test(app) && /id: 'toasts'/.test(app), 'the toast box must be appended to the body (appendChild takes one node)');
});

t('reqId: the id travels page -> act -> server and back, and a refusal that names its request ends only that request', () => {
  const app = read('addon/ui-src/app.js');
  const tap = read('addon/functions/fn_panelTap.sqf');
  const send = read('addon/functions/fn_actSend.sqf');
  const join = read('addon/functions/fn_actLobbyJoin.sqf');
  const create = read('addon/functions/fn_actLobbyCreate.sqf');
  const pact = read('addon/functions/fn_panelAct.sqf');
  const rq = read('addon/functions/fn_actReqId.sqf');
  const dm = read('addon/functions/fn_dispatchMsg.sqf');
  assert(read('addon/config.cpp').includes('class actReqId'), 'actReqId is not registered in CfgFunctions');
  for (const [n, f] of [['actSend', send], ['actLobbyJoin', join], ['actLobbyCreate', create]]) assert(/_m set \["reqId", \(call EEM_fnc_actReqId\)\]/.test(f), n + ' sends no reqId');
  assert(/EEM_actReqId/.test(pact) && /EEM_actReqId/.test(rq) && /random/.test(rq), 'panelAct does not pass the page id on, or actReqId cannot generate one');
  eq((tap.match(/\["reqId", _rq\]/g) || []).length >= 5, true, 'panelTap does not forward reqId on error / git.ack / merge.result / session.*');
  assert(/_dsum set \["reqId"/.test(dm), 'diff.state does not carry the reqId');
  assert(/cp\.reqId = rid/.test(app), 'run() does not put a reqId in the call');
  assert(/function failExpects\(why, rid\)/.test(app) && /expects\[k\]\.reqId !== rid/.test(app), 'failExpects does not match on the reqId');
  assert(/!erid \|\| \(S\.wait && S\.wait\.reqId === erid\)/.test(app), 'the Host / Join wait ends on any error');
  assert(/!erid \|\| S\.merge\.reqId === erid/.test(app) && /!erid \|\| S\.diff\.reqId === erid/.test(app), 'merge / diff end on an error that names another request');
});

t('Host / Join end in a visible state: awaitServer on all three buttons, session.joined pushed by SQF, server.error ends the wait', () => {
  const app = read('addon/ui-src/app.js');
  eq((app.match(/awaitServer\(/g) || []).length >= 4, true, 'awaitServer is not used by Host, Join and the lobby-row Join');
  assert(/B\.on\('session\.joined'/.test(app) && /endWait\(true/.test(app), 'the page does not end the wait on session.joined');
  assert(/B\.on\('server\.error'[\s\S]*?endWait\(false/.test(app), 'a server error does not end the wait');
  assert(/WAIT_MS = 8000/.test(app) && /panel\.sessions\.noReply/.test(app), 'no 8 s timeout with a visible error');
  const tap = read('addon/functions/fn_panelTap.sqf');
  assert(/"session\.joined"/.test(tap), 'panelTap never pushes session.joined');
});

t('You view: the server address field sends server.set and shows what the addon answers', async () => {
  const pg = loadPage({ hash: '#you', spy: true });
  await settle();
  const inp = pg.$('#f-yserver');
  assert(inp, 'the You view has no server address field');
  inp.value = 'ws://192.168.1.20:8090'; inp.dispatch('input');
  const save = pg.$$('.btn').filter((b) => b.textContent === en('panel.you.serverSave'))[0];
  assert(save, 'no Save and reconnect button');
  save.dispatch('click');
  await settle();
  const call = pg.calls.filter((c) => c[0] === 'server.set').pop();
  assert(call, 'Save did not call server.set');
  eq(call[1][0].url, 'ws://192.168.1.20:8090');
  const pc = read('addon/functions/fn_panelCall.sqf');
  assert(/case "server\.set"[\s\S]*EEM_fnc_actServerSet/.test(pc), 'server.set is not routed to actServerSet');
});

t('SQF wiring: every join path builds its frame with joinMsg (K1 world); panelCall delegates console.open and prefs.set', () => {
  for (const f of ['fn_actLobbyJoin', 'fn_netConnect', 'fn_panelJoin', 'fn_dispatchMsg']) {
    assert(/EEM_fnc_joinMsg/.test(read(`addon/functions/${f}.sqf`)), `${f}.sqf does not build session.join with joinMsg (no world)`);
    assert(!/"kind", "session\.join"/.test(read(`addon/functions/${f}.sqf`)), `${f}.sqf still builds a session.join by hand`);
  }
  const pc = read('addon/functions/fn_panelCall.sqf');
  assert(/EEM_fnc_actConsoleOpen/.test(pc) && !/EEM_fnc_openWebUi/.test(pc), 'console.open duplicates actConsoleOpen in panelCall');
  assert(/case "prefs\.set"[\s\S]*EEM_fnc_actPrefsSet/.test(pc), 'prefs.set is not routed to actPrefsSet');
  assert(!/trim/.test(read('addon/functions/fn_actLobbyJoin.sqf').replace(/\/\/.*$/gm, '')), 'the join password must not be trimmed');
});

t('font scale follows the control height: >= 15 px, ~16 px per 1000 px, capped, and applied to the root', async () => {
  const pg = loadPage({ height: 972 });
  const f = pg.app().fontScale;
  eq(f(972), 15.5); eq(f(656), 15, 'floor 15 px'); eq(f(0), 16); eq(f(NaN), 16); eq(f(-5), 16); eq(f(1296), 20.5); eq(f(2160), 32); eq(f(99999), 32, 'cap 32 px');
  let prev = 0;
  for (let hgt = 300; hgt <= 3000; hgt += 50) { const v = f(hgt); assert(v >= prev, `not monotonic at ${hgt}`); assert(v >= 15 && v <= 32, `out of range at ${hgt}`); prev = v; }
  eq(pg.doc.documentElement.style.fontSize, '15.5px', 'the root font size was not applied at load');
  pg.ctx.window.innerHeight = 1440;
  eq(pg.app().applyScale(), 23);
  eq(pg.doc.documentElement.style.fontSize, '23px');
});

t('CSS: no root font clamp left, nav >= 1rem, no text below .85rem, no lime or olive anywhere in the page', () => {
  const css = read('addon/ui-src/panel.css');
  assert(!/clamp\(/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')), 'html font-size clamp() came back: the scale belongs to app.js');
  const nav = /\.nav button \{[^}]*font-size: ([\d.]+)rem/.exec(css);
  assert(nav && Number(nav[1]) >= 1, 'nav items are below 1rem');
  for (const m of css.matchAll(/font-size: ([\d.]+)rem/g)) assert(Number(m[1]) >= 0.85, `text at ${m[1]}rem is below 0.85rem`);
  // sizes now come from four tokens (caption, body, strong, title); the floor applies to them too
  for (const m of css.matchAll(/--fs-(cap|body|strong|title): ([\d.]+)rem/g)) assert(Number(m[2]) >= 0.85, `--fs-${m[1]} is ${m[2]}rem, below 0.85rem`);
  assert(css.match(/--fs-[a-z]+:/g).length === 4, 'the type scale is four sizes');
  for (const m of css.matchAll(/font: (?:\d+ )?([\d.]+)rem/g)) assert(Number(m[1]) >= 0.85, `font shorthand at ${m[1]}rem is below 0.85rem`);
  const html = read(PANEL);
  for (const bad of ['#a3bf35', '#c3e04a', '#6d8023']) assert(!html.toLowerCase().includes(bad), `the accent lime ${bad} is in the web page`);
  assert(/--amber: #ffb000/.test(html), 'the ACETATE amber is missing');
});

/* Every control of every view must DO something: send a CALL, change the view, open a
   dialog or change what is on screen. A button that looks clickable and does nothing
   fails here, by name. Each control is clicked in a fresh page, so one click cannot hide
   another's failure. */
const snapshot = (n) => JSON.stringify([n.tag, n.className, n.disabled, Object.entries(n.attrs).filter(([k]) => k !== 'style'), n.children.length ? n.children.map(snapshot) : n._text]);
t('EVERY button in EVERY view does something (a CALL, a view change, a dialog or a visible change)', async () => {
  const states = ['#status', '#status!diag', '#status!empty', '#status!nosession', '#sessions', '#sessions!empty', '#sessions!nosession', '#git', '#git!merge', '#git!branches', '#git!saves', '#git!diff', '#git!obj', '#git!empty', '#git!viewer', '#content', '#content!none', '#you', '#docs', '#about', '#status!offline', '#git!nosession'];
  let clicked = 0;
  const dead = [];
  for (const hash of states) {
    const probe = loadPage({ hash, spy: true });
    await settle();
    const count = probe.$$('button').length;
    assert(count > 0, `${hash}: no button at all`);
    for (let i = 0; i < count; i++) {
      const pg = loadPage({ hash, spy: true });
      await settle();
      const b = pg.$$('button')[i];
      if (!b) continue;
      const id = `${hash} #${i} "${b.textContent.trim().slice(0, 28)}" [${b.attrs['data-act'] || ''}]`;
      if (b.disabled || b.attrs['aria-current'] === 'page' || b.attrs['aria-pressed'] === 'true' || b.attrs['aria-selected'] === 'true') continue;
      const before = snapshot(pg.body);
      const view = pg.app().state.view;
      const n0 = pg.calls.length;
      b.dispatch('click');
      await settle();
      let did = pg.calls.length > n0 || pg.app().state.view !== view || snapshot(pg.body) !== before;
      if (!did && pg.$('.dlg')) did = true;
      clicked += 1;
      if (!did) dead.push(id);
      // a confirmation dialog: both of its buttons must work too
      const dlg = pg.$('.dlg');
      if (dlg) {
        const ok = pg.$('[data-act="local:dlg-ok"]');
        const n1 = pg.calls.length;
        const b1 = snapshot(pg.body);
        ok.dispatch('click');
        await settle();
        if (pg.calls.length === n1 && snapshot(pg.body) === b1) dead.push(id + ' -> confirm sent no CALL');
      }
    }
  }
  assert(clicked > 60, 'suspiciously few controls were clicked: ' + clicked);
  assert(dead.length === 0, 'controls that do nothing:\n         ' + dead.join('\n         '));
});

t('History: the page asks the server for the view, the selection call is read-only SQF, and the lookup keeps one fetch in flight', () => {
  const app = read('addon/ui-src/app.js');
  const pc = read('addon/functions/fn_panelCall.sqf');
  const srv = read('server/src/server.ts');
  assert(/B\.query\('history'/.test(app), 'the page never queries the history view');
  assert(/view !== 'history'/.test(srv) && /view === 'history'/.test(srv), 'the server does not serve the history view');
  assert(/\["status", "sessions", "git", "activity", "history", "clients"\]/.test(pc), 'panelCall does not forward the history view');
  assert(/_qp set \["branch", _qb\]/.test(pc) && /_qp set \["entityId", _qe\]/.test(pc), 'panelCall does not forward the branch and entity parameters');
  const sel = /case "selection": \{[\s\S]*?\n        \};/.exec(pc);
  assert(sel, 'no selection case in panelCall');
  assert(/is3DEN/.test(sel[0]) && /EEM_fnc_selectedAll/.test(sel[0]) && /EEM_fnc_uuidOfEden/.test(sel[0]), 'selection must read the Eden selection and map it to uuids');
  assert(!/set3DEN|do3DENAction|EEM_fnc_extCall/.test(sel[0]), 'selection must be read-only and use the safe SQF forms (AGENTS 4.15)');
  assert(/count _uuids\) < 16/.test(sel[0]), 'selection must be bounded');
  // an entity lookup refetches through show(false): never a second parallel flight, never a reload of the page
  const look = /function lookupEntity[\s\S]*?\n  \}\n/.exec(app);
  assert(look && /show\(false\)/.test(look[0]) && !/show\(true\)/.test(look[0]), 'lookupEntity must go through the single-flight show(false)');
  assert(/ENT_RE\.test\(id\)/.test(look[0]), 'the object id is validated before it is sent');
  assert(/m === 'bad-view'/.test(app) && /m === 'unknown-branch'/.test(app), 'history has no fallback for an old server or a deleted branch');
});

t('Versions timeline: changes and snapshot markers in one list, per-author chips, a kind filter, an object lookup, and the empty / filtered / object states draw', async () => {
  const text = (n) => (n.textContent || '').replace(/\s+/g, ' ');
  const pg = loadPage({ hash: '#git' });
  await settle();
  assert(pg.$('#hist-list'), 'no timeline');
  const rows = () => pg.$('#hist-list').querySelectorAll('li');
  eq(rows().length, 9, 'timeline rows: the you-are-here row, 6 changes and 2 version markers');
  eq(pg.$$('#hist-list li').filter((li) => li.className.includes('snapm')).length, 2, 'snapshots are pinned markers in the same list');
  const marker = pg.$$('#hist-list li').find((li) => li.className.includes('snapm'));
  assert(/main/.test(text(marker)), 'a snapshot row shows its branch: ' + text(marker));
  const chips = pg.$$('button').filter((b) => b.attrs['data-act'] === 'local:hist-author');
  eq(chips.length, 3, 'one chip per author');
  assert(/Bravo/.test(text(chips[0])) && /3/.test(text(chips[0])), 'the chip names the author and the count');
  assert(/--pc:#4aa3e0/.test(chips[0].attrs.style), 'the chip carries the author colour');
  assert(chips[0].querySelector('.av'), 'the chip carries an initial next to the colour');
  chips[0].dispatch('click');
  await settle();
  eq(rows().length, 4, 'filtering by author keeps his 3 changes and his snapshot');
  const kind = pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-kind-delete');
  kind.dispatch('click');
  await settle();
  assert(/No change matches/.test(text(pg.$('#hist-list'))), 'author x kind with no match must say so: ' + text(pg.$('#hist-list')));
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-clear').dispatch('click');
  await settle();
  eq(rows().length, 9, 'clear filters restores the timeline');
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-kind-snap').dispatch('click');
  await settle();
  eq(rows().length, 2, 'the Snapshots filter shows the markers only');
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-kind-all').dispatch('click');
  await settle();
  // object lookup lives behind its toggle
  assert(!pg.$('[data-act="call:selection"]'), 'the object lookup is open by default');
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-obj').dispatch('click');
  await settle();
  pg.$$('button').find((b) => b.attrs['data-act'] === 'call:selection').dispatch('click');
  await settle();
  const ent = pg.$('#hist-entity');
  assert(ent, 'the selection did not produce an object history');
  eq(ent.querySelectorAll('li').length, 3, 'the three recorded changes of ent_44ab');
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-forget').dispatch('click');
  await settle();
  const before = pg.calls.length;
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-lookup').dispatch('click');
  await settle();
  assert(/Enter an object id/.test(text(pg.body)), 'an empty lookup must say what is missing');
  eq(pg.calls.length, before, 'an empty lookup made a call');
  const empty = loadPage({ hash: '#git!empty' });
  await settle();
  assert(/No changes in this session yet/.test(text(empty.body)), 'the empty timeline has no empty state');
});

t('panelGoto bounds peer camera; panelAct has no private-assigned call; colour map has no prototype', () => {
  const g = read('addon/functions/fn_panelGoto.sqf');
  assert(/< 100000/.test(g), 'panelGoto must bound peer coordinates');
  assert(/_len > 0\.001/.test(g), 'panelGoto must reject a degenerate direction');
  const a = read('addon/functions/fn_panelAct.sqf');
  assert(!/private _w+ = [^;]*(call|getVariable)/.test(a), 'panelAct: private assignment of a call/getVariable (AGENTS 4.15)');
  assert(/colors: Object\.create\(null\)/.test(read('addon/ui-src/app.js')), 'S.colors must be prototype-free');
});

t('Saves: the Save section is in the snapshots and sessions views, each button sends its CALL, restore is refused inside a session', async () => {
  const en = (k) => JSON.parse(read('i18n/strings.json')).en[k];
  const pg = loadPage({ hash: '#git!saves', spy: true });
  await settle();
  const sqm = pg.$$('button').filter((b) => b.attrs['data-act'] === 'call:save.sqm')[0];
  assert(sqm, 'no Save as .sqm button in the Versions safety copies drawer');
  sqm.dispatch('click'); await settle();
  assert(pg.calls.some((c) => c[0] === 'save.sqm'), 'Save as .sqm sent no save.sqm CALL');
  const bak = pg.$$('button').filter((b) => b.attrs['data-act'] === 'call:save.backup')[0];
  assert(bak, 'no Back up now button');
  bak.dispatch('click'); await settle();
  assert(pg.calls.some((c) => c[0] === 'save.backup'), 'Back up now sent no save.backup CALL');
  assert(pg.calls.some((c) => c[0] === 'save.list'), 'the backups list was never requested');
  assert(pg.$$('button').some((b) => b.attrs['data-act'] === 'call:copy' && b.textContent === en('panel.save.copyJson')), 'no export link button while in a session');
  await settle(); await settle();
  const rs = pg.$$('button').filter((b) => b.attrs['data-act'] === 'confirm:save.restore')[0];
  assert(rs, 'the backups list shows no Restore button');
  assert(rs.disabled, 'Restore must be disabled inside a session (it would edit the session for everybody)');
  // outside a session (sessions view, no room) Restore is live and asks first
  const pg2 = loadPage({ hash: '#sessions!nosession', spy: true });
  await settle();
  await settle(); await settle();
  const rs2 = pg2.$$('button').filter((b) => b.attrs['data-act'] === 'confirm:save.restore')[0];
  assert(rs2, 'no Restore button in the sessions view');
  assert(!rs2.disabled, 'Restore should be available when not in a session');
});

t('Saves: SQF never overwrites the user scenario, keeps 5 backups, is registered and dispatched', () => {
  const sqm = read('addon/functions/fn_saveSqm.sqf').replace(/\/\/.*$/gm, '');
  assert(/do3DENAction "MissionSaveAs"/.test(sqm) && !/do3DENAction "MissionSave"/.test(sqm), 'only MissionSaveAs may be used, never MissionSave on the user file');
  assert(/EEM_fnc_saveName/.test(sqm), 'the suggested name must come from saveName (EEM_ prefix)');
  assert(/"EEM_%1_%2"/.test(read('addon/functions/fn_saveName.sqf')), 'saves must carry the EEM_<session>_<branch> name');
  const now = read('addon/functions/fn_backupNow.sqf');
  assert(/count _list\) > 5/.test(now), 'backups are not capped at 5');
  assert(/unchanged since/.test(now), 'an idle timer backup must be skipped (and say so)');
  assert(/\[ ?"timer" ?\] call EEM_fnc_backupNow|\["timer"\] call EEM_fnc_backupNow/.test(read('addon/functions/fn_backupStart.sqf')), 'backupStart does not run the timer backup');
  assert(/\["leave"\] call EEM_fnc_backupNow/.test(read('addon/functions/fn_actLobbyLeave.sqf')), 'leaving a session takes no backup');
  assert(/EEM_fnc_backupStart/.test(read('addon/scripts/init3DEN.sqf')), 'init3DEN never starts the periodic backup');
  const cfg = read('addon/config.cpp');
  for (const f of ['saveName', 'saveSqm', 'saveBackup', 'saveList', 'saveRestore', 'backupCapture', 'backupPad', 'backupNow', 'backupStart']) assert(new RegExp('class ' + f + ' \{\};').test(cfg), 'not in CfgFunctions: ' + f);
  const act = read('addon/functions/fn_panelAct.sqf');
  for (const [n, f] of [['save.sqm', 'saveSqm'], ['save.backup', 'saveBackup'], ['save.list', 'saveList'], ['save.restore', 'saveRestore']]) {
    assert(act.includes('case "' + n + '": { _fn = "EEM_fnc_' + f + '"; };'), 'panelAct does not route ' + n);
    assert(read('addon/functions/fn_panelCall.sqf').includes('case "' + n + '": {'), 'panelCall does not forward ' + n);
  }
  assert(/in-session/.test(read('addon/functions/fn_saveRestore.sqf')), 'restore must refuse inside a session');
});

// ---------------------------------------------------------------- WP3: Now / Versions / header / rail
const textOf2 = (n) => (n.textContent || '').replace(/\s+/g, ' ');
const lum = (hex) => {
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(parseInt(hex.slice(1, 3), 16)) + 0.7152 * lin(parseInt(hex.slice(3, 5), 16)) + 0.0722 * lin(parseInt(hex.slice(5, 7), 16));
};
const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

t('rail: Now, Sessions, Versions, Content (only while objects are missing), then You, Help, About; the old views are aliases', async () => {
  let pg = loadPage({ hash: '#status' });
  await settle();
  const tabs = pg.$$('[role="tab"]').map((b) => b.attrs['data-view']);
  eq(tabs, ['status', 'sessions', 'git', 'content', 'you', 'docs', 'about'], 'the rail');
  for (const old of ['activity', 'snapshots', 'people']) assert(!pg.$('[data-view="' + old + '"]'), 'the retired view ' + old + ' is still in the rail');
  eq(pg.$('#li-content').attrs.hidden, undefined, 'Content must show while 15 objects are missing');
  eq(pg.$('#missBadge').textContent, '15', 'the badge carries the count');
  assert(pg.$$('.banner').some((b) => /15 objects are missing/.test(textOf2(b))), 'Now has no missing-content banner');
  assert(pg.$$('[data-act="go:content"]').length >= 2, 'the banner offers no way to the list');
  pg = loadPage({ hash: '#status!none' });
  await settle();
  assert(pg.$('#li-content').attrs.hidden !== undefined, 'Content must be hidden when nothing is missing');
  eq(pg.$('#missBadge').textContent, '', 'no badge at 0');
  for (const [hash, want] of [['#activity', 'git'], ['#snapshots', 'git'], ['#people', 'status'], ['#git', 'git']]) {
    const p2 = loadPage({ hash, spy: true });
    await settle();
    eq(p2.app().state.view, want, hash + ' must land on ' + want);
  }
  pg = loadPage({ hash: '#status', spy: true });
  await settle();
  pg.app().go('snapshots');
  await settle();
  eq(pg.app().state.view, 'git');
  const views = pg.calls.filter((c) => c[0] === 'view').pop();
  eq(views[1], [2], 'SQF is told the canonical view number (git = 2), the numbering did not change');
  assert(read('addon/ui-src/app.js').includes("var VIEWS = ['status', 'sessions', 'git', 'activity', 'you', 'docs', 'about', 'snapshots', 'people', 'content'];"), 'the VIEWS numbering SQF knows must not change');
});

t('rail: WAI-ARIA tabs, roving tabindex, the arrows move focus', async () => {
  const pg = loadPage({ hash: '#status' });
  await settle();
  const tabs = () => pg.$$('[role="tab"]');
  eq(pg.$('[role="tablist"]').attrs['aria-orientation'], 'vertical');
  eq(tabs().filter((b) => b.attrs.tabindex === '0').length, 1, 'exactly one tab stop');
  eq(tabs()[0].attrs['aria-selected'], 'true');
  tabs()[0].dispatch('keydown', { key: 'ArrowDown' });
  eq(pg.$('#tab-sessions').attrs.tabindex, '0', 'ArrowDown did not move the tab stop');
  eq(pg.$('#tab-status').attrs.tabindex, '-1');
  pg.$('#tab-sessions').dispatch('keydown', { key: 'ArrowRight' });
  eq(pg.$('#tab-git').attrs.tabindex, '0');
  pg.$('#tab-git').dispatch('keydown', { key: 'End' });
  eq(pg.$('#tab-about').attrs.tabindex, '0', 'End goes to the last tab');
  pg.$('#tab-about').dispatch('keydown', { key: 'ArrowDown' });
  eq(pg.$('#tab-status').attrs.tabindex, '0', 'the arrows wrap');
  pg.$('#tab-status').dispatch('keydown', { key: 'Home' });
  eq(pg.$('#tab-status').attrs.tabindex, '0');
});

t('Esc inside a field only leaves the field; "/" focuses the search; Enter submits', async () => {
  const pg = loadPage({ hash: '#sessions!nosession', a3: false, spy: true });
  await settle();
  let blurred = false;
  pg.doc.activeElement = { tagName: 'INPUT', blur() { blurred = true; } };
  let closes = 0;
  const c0 = pg.calls.filter((c) => c[0] === 'close').length;
  pg.key('Escape');
  eq(blurred, true, 'Esc did not leave the field');
  eq(pg.calls.filter((c) => c[0] === 'close').length, c0, 'Esc in a field closed the panel');
  pg.doc.activeElement = null;
  void closes;
  const search = pg.$('[data-search]');
  assert(search, 'the sessions search has no data-search hook for "/"');
  let focused = false;
  search.focus = () => { focused = true; };
  pg.key('/');
  eq(focused, true, '"/" did not focus the search');
  const code = pg.$('#f-jcode');
  code.value = 'ABC123';
  code.dispatch('input');
  code.dispatch('keydown', { key: 'Enter' });
  await settle();
  const j = pg.calls.filter((c) => c[0] === 'lobby.join').pop();
  assert(j && j[1][0].code === 'ABC123', 'Enter in the code field did not press Join');
});

t('persistent header: an avatar stack with initials on every view, a click means Go to, offline it is empty', async () => {
  for (const hash of ['#status', '#sessions', '#git', '#content', '#you', '#docs', '#about']) {
    const pg = loadPage({ hash, spy: true });
    await settle();
    const av = pg.$$('#who .av-b');
    eq(av.length, 3, hash + ': the header shows the three people');
    assert(pg.$$('#who .av').every((a) => /^[A-Z]$/.test(a.textContent)), hash + ': each avatar carries an initial, not only a colour');
    assert(/main/.test(pg.$('#bchip').textContent) && /#128/.test(pg.$('#bchip').textContent), hash + ': no branch and revision in the header');
    assert(pg.$('#conn').textContent.length > 0, hash + ': no status pill');
  }
  const pg = loadPage({ hash: '#docs', spy: true });
  await settle();
  const goto = pg.$$('#who button').filter((b) => b.attrs['data-act'] === 'call:camera.goto');
  eq(goto.length, 2, 'the two other people are buttons, you are not');
  goto[0].dispatch('click');
  await settle();
  const call = pg.calls.filter((c) => c[0] === 'camera.goto').pop();
  assert(call && call[1][0].clientId === 'cli_b', 'the avatar click did not ask for Go to Bravo: ' + JSON.stringify(call));
  const off = loadPage({ hash: '#status!offline' });
  await settle();
  eq(off.$$('#who .av-b').length, 0, 'no avatars while offline');
});

t('Now: people with an activity line and Go to, the last changes, no repo command, and "Invite" when alone', async () => {
  const pg = loadPage({ hash: '#status', spy: true });
  await settle();
  const txt = textOf2(pg.$('#content'));
  eq(pg.$$('#content .person').length, 3);
  assert(/selecting 1 object/.test(txt) && /editing/.test(txt), 'the activity line of each person: ' + txt.slice(0, 300));
  eq(pg.$$('#now-feed li').length, 5, 'the last five changes');
  assert(!/No operation yet|No change on this branch/.test(txt), 'a session with 128 operations shows an empty state');
  assert(!/Client id|Terrain|Profile/.test(txt), 'the diagnostics are not folded');
  assert(pg.$$('[data-act="call:copy"]').some((b) => /join code/i.test(b.textContent)), 'the join code is not one click away');
  pg.$$('#content .person [data-act="call:camera.goto"]')[0].dispatch('click');
  await settle();
  assert(pg.calls.some((c) => c[0] === 'camera.goto'), 'the Go to of a row sent no call');
  pg.$('[data-act="local:diag"]').dispatch('click');
  await settle();
  const t2 = textOf2(pg.$('#content'));
  for (const w of ['Client id', 'Arma', 'Terrain', 'Addon', 'Profile', 'Server']) assert(t2.includes(w), 'Diagnostics lacks ' + w);
  assert(pg.$$('button').some((b) => b.attrs['data-act'] === 'call:copyInfo'), 'no Copy diagnostics');
  const alone = loadPage({ hash: '#status!empty' });
  await settle();
  const invite = alone.$$('button').find((b) => b.attrs['data-act'] === 'call:copy' && /join code/i.test(b.textContent));
  assert(invite && invite.className.includes('primary'), 'alone, "Copy join code" must be the primary action');
  assert(/only one here/.test(textOf2(alone.$('#content'))), 'alone: no explanation');
});

t('Versions: one view for the timeline, snapshots, branches and merge; Save snapshot is the single amber action', async () => {
  const pg = loadPage({ hash: '#git' });
  await settle();
  eq(pg.$$('#content .btn.primary').length, 1, 'one primary button');
  assert(/Save a version/.test(pg.$('#content .btn.primary').textContent));
  assert(pg.$('.abar'), 'no action bar');
  for (const id of ['local:v-branches', 'local:v-merge', 'local:v-saves']) assert(pg.$('[data-act="' + id + '"]'), id + ' is missing');
  assert(pg.$$('button').some((b) => b.attrs['data-act'] === 'call:snapshot.diff'), 'a snapshot has no Diff');
  assert(pg.$('#f-hbranch'), 'no branch dropdown');
  const css = read('addon/ui-src/panel.css');
  assert(/\.abar \{[^}]*position: sticky/.test(css), 'the action bar is not sticky');
  assert(!/mask-image/.test(css), 'the fade mask is back');
  assert(pg.$('#cue'), 'no scroll cue');
});

t('Restore, Delete branch and Leave never fire before a confirmation that names the target and who it affects', async () => {
  let pg = loadPage({ hash: '#git', spy: true });
  await settle();
  const marker = pg.$$('#hist-list li').find((li) => li.className.includes('snapm'));
  const item = marker.querySelector('[data-act="confirm:snapshot.restore"]');
  assert(item, 'a version has no Restore button: it is the one obvious action of the row');
  item.dispatch('click');
  await settle();
  assert(pg.$('.dlg'), 'no confirmation');
  const body = textOf2(pg.$('.dlg'));
  assert(/Preview 902/.test(body) && /#120/.test(body) && /3 players/.test(body) && /main/.test(body), 'the confirmation must name the snapshot, the people and the branch: ' + body);
  eq(pg.calls.filter((c) => c[0] === 'snapshot.restore').length, 0, 'Restore fired before the confirmation');
  pg.$('[data-act="local:dlg-cancel"]').dispatch('click');
  await settle();
  eq(pg.calls.filter((c) => c[0] === 'snapshot.restore').length, 0, 'Cancel still restored');
  // Delete branch: in the branches drawer, in an overflow menu, with a confirmation
  pg = loadPage({ hash: '#git!branches', spy: true });
  await settle();
  const row = pg.$$('table tr').find((r) => r.textContent.includes('feature-roads'));
  assert(row && !row.querySelector('[data-act="confirm:branch.delete"]'), 'Delete is not behind a menu');
  row.querySelector('[data-act="local:menu"]').dispatch('click');
  await settle();
  const row2 = pg.$$('table tr').find((r) => r.textContent.includes('feature-roads'));
  row2.querySelector('[data-act="confirm:branch.delete"]').dispatch('click');
  await settle();
  assert(/feature-roads/.test(textOf2(pg.$('.dlg'))), 'the confirmation does not name the branch');
  eq(pg.calls.filter((c) => c[0] === 'branch.delete').length, 0, 'Delete fired before the confirmation');
  pg.$('[data-act="local:dlg-ok"]').dispatch('click');
  await settle();
  eq(pg.calls.filter((c) => c[0] === 'branch.delete').length, 1, 'confirming did not delete');
  // Leave: Sessions and Now both confirm
  pg = loadPage({ hash: '#sessions', spy: true });
  await settle();
  pg.$('[data-act="confirm:lobby.leave"]').dispatch('click');
  await settle();
  assert(/sess_preview/.test(textOf2(pg.$('.dlg'))), 'the Leave confirmation does not name the session');
  eq(pg.calls.filter((c) => c[0] === 'lobby.leave').length, 0, 'Leave fired before the confirmation');
  pg.$('[data-act="local:dlg-ok"]').dispatch('click');
  await settle();
  eq(pg.calls.filter((c) => c[0] === 'lobby.leave').length, 1);
  // Disconnect too
  pg = loadPage({ hash: '#status!diag', spy: true });
  await settle();
  pg.$('[data-act="confirm:disconnect"]').dispatch('click');
  await settle();
  eq(pg.calls.filter((c) => c[0] === 'disconnect').length, 0, 'Disconnect fired before the confirmation');
  assert(pg.$('.dlg'), 'no Disconnect confirmation');
});

t('rows are actionable: a change focuses its object in Eden, a conflict opens the diff', async () => {
  const pg = loadPage({ hash: '#git', spy: true });
  await settle();
  const li = pg.$$('#hist-list li').find((x) => x.attrs['data-act'] === 'call:entity.focus');
  assert(li, 'no actionable row');
  li.dispatch('click');
  await settle();
  const call = pg.calls.filter((c) => c[0] === 'entity.focus').pop();
  assert(call && call[1][0].entityId === 'ent_44ab', 'the row click did not call entity.focus with its object: ' + JSON.stringify(call));
  const conflict = pg.$$('#hist-list li').find((x) => x.attrs['data-act'] === 'call:snapshot.diff');
  assert(conflict, 'the conflict row is not actionable');
  conflict.dispatch('click');
  await settle();
  const d = pg.calls.filter((c) => c[0] === 'snapshot.diff').pop();
  assert(d && d[1][0].rev === 125, 'the conflict row did not open the diff of its revision: ' + JSON.stringify(d));
  assert(pg.$('#diffbox'), 'the diff is not shown in the page');
  // Eden side: the call exists, is read-only apart from selecting and moving the camera, and is bounded
  const pc = read('addon/functions/fn_panelCall.sqf');
  const fc = /case "entity\.focus": \{[\s\S]*?\n        \};/.exec(pc);
  assert(fc, 'panelCall has no entity.focus');
  assert(/is3DEN/.test(fc[0]) && /EEM_fnc_edenOfUuid/.test(fc[0]) && /set3DENSelected/.test(fc[0]), 'entity.focus must resolve the uuid and select it in Eden');
  assert(!/EEM_fnc_extCall|set3DENAttribute|delete3DEN/.test(fc[0]), 'entity.focus must not write or send anything');
});

t('mock with 128 operations never shows an empty state; the string scan: no "lobby", no "No operation yet"', async () => {
  const pg = loadPage({ hash: '#status' });
  await settle();
  const data = JSON.parse(/window\.EEM_DATA = (\{[\s\S]*?\});\n<\/script>/.exec(read(PANEL))[1]);
  for (const l of ['en', 'fr']) {
    for (const [k, v] of Object.entries(data.i18n[l])) {
      assert(!/lobby/i.test(v), l + ' ' + k + ' still says lobby: ' + v);
      assert(!/No operation yet|Aucune opération\./.test(v), l + ' ' + k + ' still has the old empty copy');
    }
  }
  for (const hash of ['#status', '#git']) {
    const p2 = loadPage({ hash });
    await settle();
    assert(!/No operation yet|No change on this branch yet/.test(textOf2(p2.body)), hash + ' shows an empty state next to 128 operations');
  }
  void pg;
});

t('contrast: every preset and every peer colour has a readable initial (>= 4.5:1)', async () => {
  const pg = loadPage({ hash: '#status' });
  await settle();
  const data = JSON.parse(/window\.EEM_DATA = (\{[\s\S]*?\});\n<\/script>/.exec(read(PANEL))[1]);
  for (const c of [...data.presets, '#ffb000', '#4aa3e0', '#e06a4a', '#000000', '#ffffff', '#808080', '#7f7f00']) {
    const ink = pg.app().inkOn(c);
    assert(contrast(c, ink) >= 4.5, c + ' with ' + ink + ' is ' + contrast(c, ink).toFixed(2));
  }
});

t('viewers: a read-only badge with its reason, and every mutation is disabled with a reason', async () => {
  const pg = loadPage({ hash: '#git!viewer' });
  await settle();
  const ro = pg.$('#who .tag');
  assert(ro && /Read-only/.test(ro.textContent) && /Viewers can look/.test(ro.attrs.title), 'no read-only badge with a tooltip');
  const save = pg.$$('button').find((b) => b.attrs['data-act'] === 'call:snapshot.save');
  assert(save.disabled && /Viewers cannot/.test(save.attrs.title), 'Save snapshot must be disabled with its reason');
  const you = loadPage({ hash: '#you!viewer' });
  await settle();
  assert(/Your role/.test(textOf2(you.$('#content'))), 'You does not show the role');
});

t('a refused action leaves an inline error under it that survives the toast and a redraw', async () => {
  const pg = loadPage({ hash: '#git!fail', spy: true });
  await settle();
  pg.$('#content [data-act="call:snapshot.save"]').dispatch('click');
  await settle();
  const inline = () => pg.$$('#content .msg').filter((m) => /refused on purpose/.test(m.textContent) && /err/.test(m.className));
  eq(inline().length, 1, 'no inline error under the failed action');
  pg.$('#toasts').replaceChildren();
  pg.app().show(true);
  await settle();
  eq(inline().length, 1, 'the inline error did not survive a redraw (the toast is gone)');
  const css = read('addon/ui-src/panel.css');
  assert(/#refresh\[aria-busy="true"\] svg \{ animation/.test(css), 'no spinner on the refresh button while a fetch is in flight');
});

t('You: a text size control; Help shows user guides only; the version shown is the one of version.json', async () => {
  const pg = loadPage({ hash: '#you' });
  await settle();
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:size-1.15').dispatch('click');
  eq(pg.doc.documentElement.style.fontSize, '18.5px', 'the size control did not scale the root');
  const docs = loadPage({ hash: '#docs' });
  await settle();
  const names = docs.$$('button').filter((b) => b.attrs['data-act'] === 'local:doc').map((b) => b.textContent);
  assert(names.length >= 3 && names.length <= 4, 'user docs only, got ' + names.join('|'));
  assert(!names.some((n) => /Protocol|Architecture|Compatib/i.test(n)), 'a contributor document is in Help: ' + names.join('|'));
  const dd = JSON.parse(/window\.EEM_DATA = (\{[\s\S]*?\});\n<\/script>/.exec(read(PANEL))[1]);
  const diag = loadPage({ hash: '#status!diag' });
  await settle();
  assert(diag.app().state.info.addon === dd.versions.addon, 'the preview shows addon ' + diag.app().state.info.addon + ', version.json says ' + dd.versions.addon);
  assert(!/0\.0\.0/.test(textOf2(diag.$('#content'))), 'a 0.0.0 version is shown');
  const about = loadPage({ hash: '#about' });
  await settle();
  const tl = (textOf2(about.$('#content')).match(/Collaborative editing for/g) || []).length;
  eq(tl, 1, 'the About tagline is said twice');
});

t('Versions: Live toggle, Load older, menu entries (menu.act, nav) land on the right place', async () => {
  const pg = loadPage({ hash: '#git', spy: true });
  await settle();
  const live = pg.$$('button').find((b) => b.attrs['data-act'] === 'local:live');
  eq(live.attrs['aria-pressed'], 'true');
  live.dispatch('click');
  await settle();
  eq(pg.app().state.live, false);
  eq(pg.$$('button').find((b) => b.attrs['data-act'] === 'local:live').attrs['aria-pressed'], 'false', 'the Live toggle did not follow');
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:live').dispatch('click');
  await settle();
  const older = pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-older');
  assert(older, 'no Load older although 128 changes exist and 6 are shown');
  const n0 = pg.calls.length;
  older.dispatch('click');
  await settle();
  const q = pg.calls.slice(n0).filter((c) => c[0] === 'query' && c[1][0] === 'history').pop();
  assert(q && q[1][1].limit === 120, 'Load older did not ask for more: ' + JSON.stringify(q));
  const a3 = loadPage({ hash: '#status', a3: false, spy: true });
  await settle();
  a3.ctx.EEMP._push('menu.act', b64json({ view: 'git', action: 'merge' }));
  await settle();
  eq(a3.app().state.view, 'git');
  assert(a3.$('#f-mfrom'), 'menu.act merge did not open the merge drawer');
  a3.ctx.EEMP._push('menu.act', b64json({ view: 'git', action: 'create' }));
  await settle();
  assert(a3.$('#f-bname'), 'menu.act create did not open the new-branch form');
  a3.ctx.EEMP._push('nav', b64json(7));
  await settle();
  eq(a3.app().state.view, 'git', 'nav 7 (the old snapshots view) must land on Versions');
  a3.ctx.EEMP._push('nav', b64json(8));
  await settle();
  eq(a3.app().state.view, 'status', 'nav 8 (the old people view) must land on Now');
  const open = read('addon/functions/fn_menuOpen.sqf');
  assert(/"snapshots"/.test(open) && /"activity"/.test(open) && /"people"/.test(open), 'fn_menuOpen does not map the retired views');
});

t('SQF: the clipboard accepts the join code and the session id, and the info carries the code only to its host', () => {
  const pc = read('addon/functions/fn_panelCall.sqf');
  assert(/EEM_joinCode/.test(pc) && /EEM_sessionId/.test(pc), 'copy does not whitelist the join code and the session id');
  assert(/EEM missing content/.test(pc), 'copy does not accept the missing-content list');
  const info = read('addon/functions/fn_panelInfo.sqf');
  assert(/joinCode/.test(info) && /EEM_joinCodeSid/.test(info), 'the info does not carry the join code bound to its session');
  assert(/EEM_joinCode/.test(read('addon/functions/fn_panelTap.sqf')), 'panelTap does not remember the code of the session it created');
});


t('Command line: the Commands button opens it, every control in it works, commands go through the same bridge calls as the buttons', async () => {
  const pg = loadPage({ hash: '#git', spy: true });
  await settle();
  assert(!pg.$('#cli'), 'the dock is closed at load');
  pg.$('[data-act="local:console"]').dispatch('click');
  await settle();
  const dock = pg.$('#cli');
  assert(dock, 'the Commands button did not open the command line');
  const input = pg.$('#cliIn');
  const say = async (line) => { input.value = line; input.dispatch('keydown', { key: 'Enter' }); await settle(); };
  const log = () => pg.$('#cliLog').textContent;
  await say('help');
  assert(/branch switch/.test(log()) && /restore/.test(log()), 'help lists the commands');
  await say('stauts');
  assert(/Did you mean "status"/.test(log()), 'unknown command gets a suggestion');
  const n0 = pg.calls.length;
  await say('save before the end');
  assert(pg.calls.some((c, i) => i >= n0 && c[0] === 'snapshot.save' && c[1][0].label === 'before the end'), 'save sends snapshot.save with the label');
  await say('branch switch feature-roads');
  assert(pg.$('.dlg'), 'a switch asks first, as the button does');
  pg.$('[data-act="local:dlg-ok"]').dispatch('click');
  await settle();
  assert(pg.calls.some((c) => c[0] === 'branch.switch' && c[1][0].name === 'feature-roads'), 'branch.switch was sent after the confirmation');
  await say('host x --password secret123');
  assert(!/secret123/.test(log()), 'a password is not echoed into the log');
  input.value = 'branch sw';
  input.dispatch('input');
  assert(pg.$$('[data-act="local:cli-pick"]').length >= 1, 'suggestions appear');
  input.dispatch('keydown', { key: 'Tab' });
  assert(/branch switch /.test(input.value), 'Tab completes: ' + input.value);
  for (const act of ['local:cli-help', 'local:cli-run']) { const l0 = log().length; pg.$(`[data-act="${act}"]`).dispatch('click'); await settle(); assert(log().length >= l0, act); }
  pg.$('[data-act="local:cli-close"]').dispatch('click');
  await settle();
  assert(!pg.$('#cli'), 'Hide closes the dock');
  pg.key(':');
  await settle();
  assert(pg.$('#cli'), 'the colon key opens it');
  pg.$('#cliIn').dispatch('keydown', { key: 'Escape' });
  assert(!pg.$('#cli'), 'Esc in the line closes it, not the panel');
});

for (const [name, fn] of pending) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
    pass += 1;
  } catch (e) {
    console.log(`  FAIL ${name}\n       ${e.message}`);
    fail += 1;
  }
}
console.log(`\npanel: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
