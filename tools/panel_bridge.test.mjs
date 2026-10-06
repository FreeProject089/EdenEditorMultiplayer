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
  assert(pg.$('.empty-state').textContent.includes('node server/src/index.ts'), 'no hint on how to start the server');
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
  const states = ['#status', '#sessions', '#sessions!empty', '#git', '#git!merge', '#snapshots', '#snapshots!diff', '#activity', '#activity!history', '#activity!history!empty', '#activity!history!obj', '#people', '#content', '#you', '#docs', '#about', '#status!offline', '#git!nosession', '#people!empty', '#content!none'];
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
        ok.dispatch('click');
        await settle();
        if (pg.calls.length === n1) dead.push(id + ' -> confirm sent no CALL');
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

t('History view: per-author chips, a kind filter, an object lookup, and the empty / filtered / object states draw', async () => {
  const text = (n) => (n.textContent || '').replace(/\s+/g, ' ');
  const pg = loadPage({ hash: '#activity!history' });
  await settle();
  assert(pg.$('#hist-list'), 'no timeline');
  const rows = () => pg.$('#hist-list').querySelectorAll('li');
  eq(rows().length, 6, 'timeline rows');
  const chips = pg.$$('button').filter((b) => b.attrs['data-act'] === 'local:hist-author');
  eq(chips.length, 3, 'one chip per author');
  assert(/Bravo/.test(text(chips[0])) && /3/.test(text(chips[0])), 'the chip names the author and the count');
  assert(/--pc:#4aa3e0/.test(chips[0].attrs.style), 'the chip carries the author colour');
  chips[0].dispatch('click');
  await settle();
  eq(rows().length, 3, 'filtering by author');
  const kind = pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-kind-delete');
  kind.dispatch('click');
  await settle();
  assert(/No change matches/.test(text(pg.$('#hist-list'))), 'author x kind with no match must say so: ' + text(pg.$('#hist-list')));
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-clear').dispatch('click');
  await settle();
  eq(rows().length, 6, 'clear filters restores the timeline');
  // object lookup from the Eden selection
  pg.$$('button').find((b) => b.attrs['data-act'] === 'call:selection').dispatch('click');
  await settle();
  const ent = pg.$('#hist-entity');
  assert(ent, 'the selection did not produce an object history');
  eq(ent.querySelectorAll('li').length, 3, 'the three recorded changes of ent_44ab');
  // empty and bad input never reach the server
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-forget').dispatch('click');
  await settle();
  const before = pg.calls.length;
  pg.$$('button').find((b) => b.attrs['data-act'] === 'local:hist-lookup').dispatch('click');
  await settle();
  assert(/Enter an object id/.test(text(pg.body)), 'an empty lookup must say what is missing');
  eq(pg.calls.length, before, 'an empty lookup made a call');
  const empty = loadPage({ hash: '#activity!history!empty' });
  await settle();
  assert(/No change on this branch yet/.test(text(empty.body)), 'the empty history has no empty state');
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
  const pg = loadPage({ hash: '#snapshots', spy: true });
  await settle();
  const sqm = pg.$$('button').filter((b) => b.attrs['data-act'] === 'call:save.sqm')[0];
  assert(sqm, 'no Save as .sqm button in the snapshots view');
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
