/* EEM panel bridge: page <-> SQF.
 *
 * Runs inside the Arma CT_WEBBROWSER control, where the only door out of the
 * page is A3API.SendAlert(text), answered by the display's "JSDialog" control
 * event handler (addon/functions/fn_panelInit.sqf), and the only door in is
 * ctrlWebBrowserAction ["ExecJS", ...] from SQF.
 *
 *   page -> SQF   ["HELLO", {..}]                         page is up, bridge exists
 *                 ["CALL", id, "name", [args]]            ask SQF to do something
 *                 ["CHUNK", mid, i, n, "part"]            piece of a larger CALL/HELLO
 *   SQF -> page   EEMP._ack('<b64>')                      HELLO accepted
 *                 EEMP._resolve(id, ok, '<b64>')          answer to CALL id
 *                 EEMP._push('channel', '<b64>')          unsolicited data
 *
 * Facts this file is built around (measured by the arma-webui project, cited
 * in docs/3DEN_API_AUDIT.md, NOT yet re-measured inside Eden):
 *   - the engine truncates page -> SQF at 10240 characters, silently, so a big
 *     message arrives as broken JSON and looks like a timeout. Anything over
 *     MAX_MSG is therefore split into CHUNK frames of CHUNK characters.
 *   - the JSON is forced to plain ASCII (\uXXXX) so "characters" and "bytes"
 *     are the same number and the cap cannot be exceeded by a UTF-8 expansion.
 *   - SQF -> page payloads are base64 (ToBase64) because they are spliced into
 *     JavaScript source by format[]; base64 has no quote or newline.
 *
 * createBridge(env) takes everything it touches from env so tools/
 * panel_bridge.test.mjs can run it in a node vm against a fake A3API.
 */
function eemParseHex(input) {
  var s = String(input == null ? '' : input).trim();
  if (s === '') return { ok: false, code: 'empty' };
  if (s.charAt(0) === '#') s = s.slice(1);
  if (s === '') return { ok: false, code: 'empty' };
  if (!/^[0-9a-fA-F]*$/.test(s)) return { ok: false, code: 'chars' };
  if (s.length === 3) s = s.charAt(0) + s.charAt(0) + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2);
  if (s.length !== 6) return { ok: false, code: 'length' };
  s = s.toLowerCase();
  var rgb = [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  return { ok: true, hex: '#' + s, rgb: rgb };
}

function createBridge(env) {
  var A3 = env.A3API || null;
  var setT = env.setTimeout;
  var clearT = env.clearTimeout;
  var MAX_MSG = 8000;
  var CHUNK = 4000;
  var HARD_CAP = 10000;
  var CALL_TIMEOUT = 8000;
  var QUERY_TIMEOUT = 10000;

  var seq = 0;
  var reqSeq = 0;
  var chunkSeq = 0;
  var pending = {};
  var pendingQ = {};
  var handlers = {};
  var last = {};
  var acked = false;
  var helloTimer = null;
  var helloTries = 0;
  var readyResolve = null;
  var ready = new Promise(function (r) { readyResolve = r; });

  var api = {
    mode: A3 && A3.SendAlert ? 'a3' : 'noapi',
    ready: ready,
    info: null,
    MAX_MSG: MAX_MSG
  };

  function asciiJson(v) {
    return JSON.stringify(v).replace(/[\u007f-￿]/g, function (c) {
      return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4);
    });
  }
  api.asciiJson = asciiJson;

  function rawSend(text) {
    if (text.length > HARD_CAP) throw new Error('frame of ' + text.length + ' exceeds the engine cap');
    A3.SendAlert(text);
  }

  /** Send one envelope, chunked when it would not fit under the engine cap. */
  function send(envelope) {
    var s = asciiJson(envelope);
    if (s.length <= MAX_MSG) { rawSend(s); return 1; }
    var mid = 'm' + (++chunkSeq);
    var n = Math.ceil(s.length / CHUNK);
    for (var i = 0; i < n; i++) {
      rawSend(asciiJson(['CHUNK', mid, i, n, s.slice(i * CHUNK, (i + 1) * CHUNK)]));
    }
    return n;
  }
  api.send = send;

  function decode(b64) {
    var raw = env.atob(String(b64));
    var text = raw;
    if (env.TextDecoder) {
      try {
        var bytes = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i) & 255;
        text = new env.TextDecoder('utf-8').decode(bytes);
      } catch (e) { text = raw; }
    }
    try { return JSON.parse(text); } catch (e2) { return text; }
  }
  api.decode = decode;

  function call(name, args, timeout) {
    args = args || [];
    if (!Array.isArray(args)) return Promise.reject(new TypeError('args must be an array'));
    if (api.mode !== 'a3') {
      if (env.mock) return Promise.resolve().then(function () { return env.mock(String(name), args); });
      return Promise.reject(new Error('noapi'));
    }
    var id = ++seq;
    return new Promise(function (resolve, reject) {
      var timer = setT(function () {
        delete pending[id];
        reject(new Error('timeout:' + name));
      }, timeout || CALL_TIMEOUT);
      pending[id] = { resolve: resolve, reject: reject, timer: timer, name: name };
      try {
        send(['CALL', id, String(name), args]);
      } catch (e) {
        clearT(timer);
        delete pending[id];
        reject(e);
      }
    });
  }
  api.call = call;

  /** ui.query round trip: SQF forwards it, the answer returns through the tap. */
  function query(view, params, timeout) {
    var reqId = ++reqSeq;
    if (api.mode !== 'a3') {
      if (env.mock) return Promise.resolve().then(function () { return env.mock('query', [view, params || {}, reqId]); });
      return Promise.reject(new Error('noapi'));
    }
    return new Promise(function (resolve, reject) {
      var timer = setT(function () {
        delete pendingQ[reqId];
        reject(new Error('timeout:query:' + view));
      }, timeout || QUERY_TIMEOUT);
      pendingQ[reqId] = { resolve: resolve, reject: reject, timer: timer };
      call('query', [String(view), params || {}, reqId]).then(function (r) {
        if (r && r.ok === false) {
          var p = pendingQ[reqId];
          if (p) { clearT(p.timer); delete pendingQ[reqId]; p.reject(new Error(String(r.error || 'query-failed'))); }
        }
      }, function (e) {
        var p2 = pendingQ[reqId];
        if (p2) { clearT(p2.timer); delete pendingQ[reqId]; p2.reject(e); }
      });
    });
  }
  api.query = query;

  api._resolve = function (id, ok, b64) {
    var p = pending[id];
    if (!p) return;
    clearT(p.timer);
    delete pending[id];
    var v = decode(b64);
    if (ok) p.resolve(v); else p.reject(new Error(String(v)));
  };

  api._push = function (channel, b64) {
    var v = decode(b64);
    if (channel === 'ui.result') {
      var rid = v && v.reqId;
      var p = pendingQ[rid];
      if (!p) return;
      clearT(p.timer);
      delete pendingQ[rid];
      if (v.ok) p.resolve(v.data); else p.reject(new Error(String(v.error || 'query-failed')));
      return;
    }
    last[channel] = v;
    var list = handlers[channel] || [];
    for (var i = 0; i < list.length; i++) {
      try { list[i](v); } catch (e) { /* a broken subscriber must not stop the others */ }
    }
  };

  api.on = function (channel, fn) {
    (handlers[channel] = handlers[channel] || []).push(fn);
    return api;
  };

  api._ack = function (b64) {
    if (acked) return;
    acked = true;
    if (helloTimer) { clearT(helloTimer); helloTimer = null; }
    try { api.info = decode(b64); } catch (e) { api.info = null; }
    readyResolve(api.info);
  };

  /** Announce the page to SQF, repeating until it is acknowledged. The first
   *  HELLO can land before SQF has attached its handler, so one is not enough. */
  api.hello = function () {
    if (api.mode !== 'a3') { readyResolve(null); return; }
    var tick = function () {
      if (acked) return;
      helloTries += 1;
      try { send(['HELLO', { page: 'panel', v: 1, try: helloTries }]); } catch (e) { /* retried */ }
      if (helloTries < 30) helloTimer = setT(tick, 400);
    };
    tick();
  };

  api._debug = function () {
    return {
      pending: Object.keys(pending).length,
      pendingQ: Object.keys(pendingQ).length,
      acked: acked,
      helloTries: helloTries
    };
  };
  api.parseHex = eemParseHex;
  return api;
}
