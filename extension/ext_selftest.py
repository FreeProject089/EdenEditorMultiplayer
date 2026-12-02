import ctypes, socket, threading, hashlib, base64, struct, time, json, sys, os

# Out-of-engine self-test of the transport extension (Windows, 64-bit Python).
#   python extension/ext_selftest.py [path	o\EEM_x64.dll]
# Starts a scripted WebSocket server on 127.0.0.1:18090 and drives the DLL through
# the same RVExtensionArgs entry point Arma uses. It proves: poll output is always
# well-formed and inside the 10240-byte buffer, an oversized frame arrives as
# ext.chunk parts that reassemble byte-identical (quotes, backslashes, newlines,
# multibyte), listen mode sends no join, and a reconnect replays the last join.
# NOT proven here: the real in-engine outputSize.
HERE = os.path.dirname(os.path.abspath(__file__))
DLL = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', 'build', 'dll', 'EEM_x64.dll')
dll = ctypes.WinDLL(os.path.abspath(DLL))
dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
dll.RVExtensionArgs.restype = ctypes.c_int

def call(fn, *args, size=10240):
    buf = ctypes.create_string_buffer(size)
    arr = (ctypes.c_char_p * max(1, len(args)))(*[a.encode('utf-8') for a in args])
    rc = dll.RVExtensionArgs(buf, size, fn.encode(), arr, len(args))
    return rc, buf.value.decode('utf-8')

received = []          # frames the server received from the DLL
srv_ready = threading.Event()
send_after = []        # frames to push once the client is connected

def ws_frame(payload: bytes):
    n = len(payload)
    if n < 126: h = bytes([0x81, n])
    elif n < 65536: h = bytes([0x81, 126]) + struct.pack('>H', n)
    else: h = bytes([0x81, 127]) + struct.pack('>Q', n)
    return h + payload

def read_frames(conn, out):
    conn.settimeout(0.3)
    buf = b''
    while True:
        try:
            d = conn.recv(65536)
            if not d: return
            buf += d
        except socket.timeout:
            pass
        except Exception:
            return
        while len(buf) >= 2:
            op = buf[0] & 0x0F; ln = buf[1] & 0x7F; off = 2
            if ln == 126:
                if len(buf) < 4: break
                ln = struct.unpack('>H', buf[2:4])[0]; off = 4
            elif ln == 127:
                if len(buf) < 10: break
                ln = struct.unpack('>Q', buf[2:10])[0]; off = 10
            masked = buf[1] & 0x80
            need = off + (4 if masked else 0) + ln
            if len(buf) < need: break
            mk = buf[off:off+4] if masked else b''
            pl = buf[off + (4 if masked else 0):need]
            if masked: pl = bytes(b ^ mk[i % 4] for i, b in enumerate(pl))
            buf = buf[need:]
            if op == 1: out.append(pl.decode('utf-8'))
        if stop.is_set(): return

stop = threading.Event()
conns = []

def server():
    ls = socket.socket(); ls.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    ls.bind(('127.0.0.1', 18090)); ls.listen(4); srv_ready.set()
    ls.settimeout(0.5)
    while not stop.is_set():
        try:
            c, _ = ls.accept()
        except socket.timeout:
            continue
        data = b''
        while b'\r\n\r\n' not in data: data += c.recv(4096)
        key = [l.split(b': ')[1] for l in data.split(b'\r\n') if l.lower().startswith(b'sec-websocket-key')][0]
        acc = base64.b64encode(hashlib.sha1(key + b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest())
        c.sendall(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + b'\r\n\r\n')
        conns.append(c)
        threading.Thread(target=read_frames, args=(c, received), daemon=True).start()

threading.Thread(target=server, daemon=True).start()
srv_ready.wait()

ok = True
def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + ' ' + detail)
    if not cond: ok = False

# ---- openConsole before any connect has no server address to build from: refused, opens nothing
rc, out = call('openConsole', 'git')
check('openConsole before connect is refused', out == 'error:not-connected', out)

# ---- listen mode: connect with EMPTY sessionId
rc, out = call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester')
check('connect ok', rc == 0 and out == 'ok', out)
time.sleep(1.0)
check('listen-mode connect sends NO join', not any('session.join' in f for f in received), str(received))
# SQF sends session.list
lst = '{"v":1,"kind":"session.list","clientId":"client1","name":"Tester","caps":["frag"]}'
rc, out = call('send', '"' + lst.replace('"', '""') + '"')
time.sleep(0.8)
check('session.list arrived', any('session.list' in f for f in received), str(received))

# ---- inbound: small, huge (with quotes, backslashes, unicode, newlines), small
small1 = json.dumps({"v": 1, "kind": "presence.state", "clients": []})
big_obj = {"v": 1, "kind": "session.state", "ops": [{"operationId": "op_%d" % i, "payload": {"name": 'quo"te \\ back \n nl ' + chr(233) + chr(0x6f22) + ' ' + 'x' * 40}} for i in range(700)]}
big = json.dumps(big_obj, ensure_ascii=False)
small2 = json.dumps({"v": 1, "kind": "lock.state", "locks": []})
print('big frame bytes', len(big.encode('utf-8')))
c = conns[-1]
c.sendall(ws_frame(small1.encode())); c.sendall(ws_frame(big.encode('utf-8'))); c.sendall(ws_frame(small2.encode()))
time.sleep(1.0)

frames = []
chunks = {}
polls = 0
maxlen = 0
for _ in range(200):
    rc, out = call('poll', '100')
    polls += 1
    maxlen = max(maxlen, len(out.encode('utf-8')))
    arr = json.loads(out)          # must ALWAYS be well-formed JSON
    if not arr and polls > 5 and len(frames) >= 2 and not chunks: break
    for m in arr:
        if m.get('kind') == 'ext.chunk':
            chunks.setdefault(m['id'], {})[m['i']] = m['d']
            if len(chunks[m['id']]) == m['n']:
                frames.append(''.join(chunks[m['id']][i] for i in range(m['n'])))
                del chunks[m['id']]
        else:
            frames.append(json.dumps(m, ensure_ascii=False))
    if len(frames) >= 3: break
check('every poll output well-formed and within the buffer', maxlen < 10240, 'maxlen=%d' % maxlen)
check('3 frames delivered', len(frames) == 3, 'got %d' % len(frames))
if len(frames) == 3:
    kinds = [json.loads(f)['kind'] for f in frames]
    check('order preserved', kinds == ['presence.state', 'session.state', 'lock.state'], str(kinds))
    check('big frame identical after reassembly', json.loads(frames[1]) == big_obj)
rc, out = call('poll', '100')
check('inbox empty afterwards', out == '[]', out[:80])

# ---- reconnect replays the last join frame
jn = '{"v":1,"kind":"session.join","sessionId":"abc","clientId":"client1","name":"Tester","caps":["frag"],"since":7}'
call('send', '"' + jn.replace('"', '""') + '"')
time.sleep(0.8)
n_before = sum('session.join' in f for f in received)
conns[-1].close()
time.sleep(6)
n_after = sum('session.join' in f for f in received)
check('reconnect replays the session.join', n_after > n_before, 'before=%d after=%d' % (n_before, n_after))

# ---- the resume token is spliced into the replayed join (server refuses a rejoin without it)
tok = 'ab' * 32
rc, out = call('resume', tok)
check('resume accepted', rc == 0 and out == 'ok', out)
rc, out = call('resume', 'not hex!')
check('resume rejects a non-hex token', rc != 0, out)
time.sleep(0.5)
conns[-1].close()
time.sleep(6)
last = [f for f in received if 'session.join' in f][-1]
check('replayed join carries the resumeToken', ('"resumeToken":"' + tok + '"') in last and json.loads(last).get('sessionId') == 'abc', last[:120])

# ---- openConsole: URL built from the connect address only, scheme/view checks, rate limit.
# EEM_OPEN_CAPTURE makes the DLL append the URL to a file instead of opening a browser;
# EEM_LAUNCHER_PORT points the launcher probe at a port this script controls.
import tempfile
cap = os.path.join(tempfile.gettempdir(), 'eem_open_capture_%d.txt' % os.getpid())
if os.path.exists(cap): os.remove(cap)
os.environ['EEM_OPEN_CAPTURE'] = cap
kernel = ctypes.WinDLL('kernel32')
kernel.SetEnvironmentVariableW('EEM_OPEN_CAPTURE', cap)   # the DLL reads the process block, not os.environ
def captured():
    return open(cap).read().split() if os.path.exists(cap) else []
def free_port():
    t = socket.socket(); t.bind(('127.0.0.1', 0)); p = t.getsockname()[1]; t.close(); return p
dead = free_port()
kernel.SetEnvironmentVariableW('EEM_LAUNCHER_PORT', str(dead))

call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester'); time.sleep(0.5)

rc, out = call('openConsole', '"git"')
check('no launcher: opens the server console', out == 'server', out)
check('server URL is built from the connect address', captured() == ['http://127.0.0.1:18090/admin/#git'], str(captured()))
for bad in ['', 'a b', 'GIT', 'x/../y', 'a' * 25, 'git#x', 'git?x=1', 'http://evil', '..']:
    rc, out = call('openConsole', bad)
    check('bad view refused: %r' % bad[:30], out == 'error:bad-view', out)
check('refused views opened nothing', len(captured()) == 1, str(captured()))

rc, out = call('openConsole', 'activity')
check('a second open inside 2 s is rate-limited', out == 'error:rate-limited', out)
time.sleep(2.2)
lst = socket.socket(); lst.bind(('127.0.0.1', 0)); lst.listen(1)
lport = lst.getsockname()[1]
kernel.SetEnvironmentVariableW('EEM_LAUNCHER_PORT', str(lport))
rc, out = call('openConsole', 'activity')
check('launcher answering: opens the launcher', out == 'launcher', out)
check('launcher URL is loopback + view hash', captured()[-1] == 'http://127.0.0.1:%d/#activity' % lport, str(captured()))
lst.close()
check('every captured URL is http(s)', all(u.startswith('http://') or u.startswith('https://') for u in captured()), str(captured()))
check('no URL carries anything but the fixed hosts', all(u.startswith('http://127.0.0.1:') for u in captured()), str(captured()))
kernel.SetEnvironmentVariableW('EEM_OPEN_CAPTURE', None)
kernel.SetEnvironmentVariableW('EEM_LAUNCHER_PORT', None)
if os.path.exists(cap): os.remove(cap)

# ---- state / instance / intent ----
rc, st = call('state')
check('state reports the socket, not just the thread', st.split('|')[0] in ('up', 'down', 'stopped'), st)
rc, i1 = call('instance'); rc, i2 = call('instance')
check('instance id has the ent_ + 16 hex shape', len(i1) == 20 and i1.startswith('ent_') and all(c in '0123456789abcdef' for c in i1[4:]), i1)
check('two instance calls give two distinct ids (callers keep the first)', i1 != i2, i1 + ' ' + i2)
idir = tempfile.mkdtemp(prefix='eem_intent_')
kernel.SetEnvironmentVariableW('EEM_INTENT_DIR', idir)
rc, out = call('intent')
check('no intent file: empty answer', out == '', out)
ipath = os.path.join(idir, 'eem_launch.json')
open(ipath, 'w').write('{"serverUrl":"ws://127.0.0.1:18090","code":"ABC123","autoEden":true}')
rc, out = call('intent')
check('intent is returned', json.loads(out).get('code') == 'ABC123', out)
check('intent is DELETED after the read', not os.path.exists(ipath))
rc, out = call('intent')
check('a second read finds nothing', out == '', out)
open(ipath, 'w').write('["not","an","object"]')
rc, out = call('intent')
check('a non-object intent is refused and deleted', out == '' and not os.path.exists(ipath), out)
open(ipath, 'w').write('{"x":"' + 'a' * 5000 + '"}')
rc, out = call('intent')
check('an oversized intent is refused and deleted', out == '' and not os.path.exists(ipath))
kernel.SetEnvironmentVariableW('EEM_INTENT_DIR', None)
# per-profile lookup: %LOCALAPPDATA%\EEM\intents\<profile>.json, then default.json
la_old = os.environ.get('LOCALAPPDATA')
la = tempfile.mkdtemp(prefix='eem_la_')
kernel.SetEnvironmentVariableW('LOCALAPPDATA', la)
os.makedirs(os.path.join(la, 'EEM', 'intents'))
def ifile(name): return os.path.join(la, 'EEM', 'intents', name + '.json')
open(ifile('EEMDUO_A'), 'w').write('{"code":"AAAAAA"}')
open(ifile('EEMDUO_B'), 'w').write('{"code":"BBBBBB"}')
rc, out = call('intent', 'EEMDUO_B')
check('profile B gets its own file, not the other profile', json.loads(out).get('code') == 'BBBBBB' and os.path.exists(ifile('EEMDUO_A')) and not os.path.exists(ifile('EEMDUO_B')), out)
rc, out = call('intent', 'EEMDUO_A')
check('profile A gets its own file and it is deleted', json.loads(out).get('code') == 'AAAAAA' and not os.path.exists(ifile('EEMDUO_A')), out)
open(ifile('default'), 'w').write('{"code":"DEFAUL"}')
rc, out = call('intent', 'NoSuchProfile')
check('unknown profile falls back to default.json', json.loads(out).get('code') == 'DEFAUL' and not os.path.exists(ifile('default')), out)
open(ifile('default'), 'w').write('{"code":"DEFAUL"}')
open(os.path.join(la, 'EEM', 'intents', 'x.json'), 'w').write('{"code":"EVIL00"}')
rc, out = call('intent', '../x')
check('invalid profile name is ignored (default used, no traversal)', json.loads(out).get('code') == 'DEFAUL' and os.path.exists(os.path.join(la, 'EEM', 'intents', 'x.json')), out)
open(ifile('default'), 'w').write('{"code":"DEFAUL"}')
rc, out = call('intent', 'a' * 65)
check('over-long profile name is ignored', json.loads(out).get('code') == 'DEFAUL', out)
kernel.SetEnvironmentVariableW('LOCALAPPDATA', la_old)
# a dead server: state must say down, and a stale session.create is dropped, not replayed later
call('connect', 'ws://127.0.0.1:%d' % dead, '', 'client1', 'Tester'); time.sleep(3.5)
rc, st = call('state')
check('dead server: state is down with a reason', st.startswith('down|') and 'tcp connect failed' in st, st)

# ---- queued frames across connect, fast connect, pings do not park the worker ----
def traffic_log():
    for d in (os.environ.get('TEMP'), os.environ.get('TMP')):
        if d and os.path.exists(os.path.join(d, 'EEM_traffic.log')):
            return os.path.join(d, 'EEM_traffic.log')
    return ''
def tail_log():
    f = traffic_log()
    return open(f, encoding='utf-8', errors='replace').read()[-200000:] if f else ''
# (1) a frame queued BEFORE connect is neither lost nor reordered: it goes out on the new socket
before = len(received)
qf = '{"v":1,"kind":"ui.query","view":"sessions","reqId":901,"clientId":"client1","params":{}}'
call('send', '"' + qf.replace('"', '""') + '"')
t0 = time.time()
rc, out = call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester')
dt = time.time() - t0
check('connect returns fast (no wait for the old worker, no engine err 301)', out == 'ok' and dt < 0.4, '%.3f s' % dt)
time.sleep(2.0)
check('a frame queued right before connect is delivered after it', any('"reqId":901' in f for f in received[before:]), str(received[before:])[:200])
# (2) connect again at once, while the previous worker is still alive: still fast, still one socket
t0 = time.time()
rc, out = call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester')
dt = time.time() - t0
check('back-to-back connect returns fast', out == 'ok' and dt < 0.4, '%.3f s' % dt)
time.sleep(1.5)
rc, st = call('state')
check('back-to-back connect: socket up', st.startswith('up|'), st)
# (3) a server ping must not park the worker: the next outbound frame leaves at once.
# (The old wsRecvText looped after a control frame, waiting for a DATA frame, so the outbox
#  was not flushed until the server said something: measured as the join by id lost.)
before = len(received)
conns[-1].sendall(b'\x89\x00')          # server ping
time.sleep(0.5)
jf = '{"v":1,"kind":"session.join","sessionId":"sess_idle","clientId":"client1","name":"Tester","caps":["frag"],"since":0}'
call('send', '"' + jf.replace('"', '""') + '"')
time.sleep(1.2)
check('a frame sent after a server ping leaves within 1.2 s', any('sess_idle' in f for f in received[before:]), str(received[before:])[:200])
before = len(received)
conns[-1].sendall(b'\x8a\x00')          # server pong
time.sleep(0.5)
jf2 = jf.replace('sess_idle', 'sess_idle2')
call('send', '"' + jf2.replace('"', '""') + '"')
time.sleep(1.2)
check('a frame sent after a server pong leaves within 1.2 s', any('sess_idle2' in f for f in received[before:]), str(received[before:])[:200])
# (4) a frame that can never be sent is logged as DROPPED, whatever its kind
call('disconnect'); time.sleep(0.5)
sf = '{"v":1,"kind":"session.join","sessionId":"sess_stale65","clientId":"client1","name":"Tester","caps":["frag"],"since":0}'
call('send', '"' + sf.replace('"', '""') + '"')
time.sleep(10.6)
call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester'); time.sleep(2.0)
tl = tail_log()
check('a stale session.join is dropped AND logged with its kind', 'DROP stale frame kind=session.join' in tl, tl[-300:])
check('the stale join was not sent', not any('sess_stale65' in f for f in received[-20:]), '')
call('disconnect')

# ---- wss:// ----
for u, want in [('wss://abc.trycloudflare.com', 'wss|abc.trycloudflare.com|443|/'),
                ('wss://h.example:8443/x/y', 'wss|h.example|8443|/x/y'),
                ('"ws://127.0.0.1:18090/p"', 'ws|127.0.0.1|18090|/p'),
                ('ws://host', 'ws|host|80|/'),
                ('http://host', 'bad'), ('wss://', 'bad'), ('wss://h:99999', 'bad'), ('wss://h:x/', 'bad')]:
    rc, out = call('parseUrl', u)
    check('parseUrl %s' % u, out == want, out)
# unreachable TLS host: must report a clear down|<reason>, never block the caller
t0 = time.time()
rc, out = call('connect', 'wss://eem-unreachable.invalid/', '', 'client1', 'Tester')
check('wss connect returns promptly', out == 'ok' and time.time() - t0 < 3.0, out)
time.sleep(4.0)
rc, st = call('state')
check('wss unreachable: state is down with a wss reason', st.startswith('down|') and 'wss' in st, st)

# ---- history export: export.start fetches the archive and writes it to one folder
import http.server, tempfile, re as _re
seen_hdr = []
class ExH(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        m = _re.match(r'^/v1/session/([A-Za-z0-9_-]+)/export\?format=(json|md)$', self.path)
        if not m:
            self.send_response(404); self.end_headers(); return
        seen_hdr.append((self.headers.get('x-eem-client'), self.headers.get('x-eem-token'), self.path))
        if self.headers.get('x-eem-token') != 'abc123':
            self.send_response(403); self.end_headers(); return
        body = (b'{"kind":"eem.history"}' if m.group(2) == 'json' else b'# history\n')
        self.send_response(200); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
hs = http.server.ThreadingHTTPServer(('127.0.0.1', 18091), ExH)
threading.Thread(target=hs.serve_forever, daemon=True).start()
la2 = tempfile.mkdtemp(prefix='eem-ext-exp-')
la_prev = os.environ.get('LOCALAPPDATA', '')
kernel.SetEnvironmentVariableW('LOCALAPPDATA', la2)
call('connect', 'ws://127.0.0.1:18091', 'sess_exp', 'client1', 'Tester'); time.sleep(0.5)
check('export.start without a token is refused', call('export.start', 'sess_exp')[1] == 'error:no-token', '')
call('resume', 'abc123')
for bad in ['../x', 'a.b', 'a/b', 'a\b', '', 'x' * 65, 'C:evil']:
    check('export.start refuses session id %r' % bad[:12], call('export.start', bad)[1] == 'error:bad-session-id', call('export.start', bad)[1])
rc, out = call('export.start', 'sess_exp')
check('export.start accepts a plain session id', out == 'ok|started', out)
st = ''
for _ in range(60):
    time.sleep(0.25)
    st = call('export.status')[1]
    if st.startswith('done') or st.startswith('error'): break
check('export finishes', st.startswith('done|'), st)
parts = st.split('|')
if len(parts) >= 4:
    jp, mp = parts[1], parts[3]
    d = os.path.join(la2, 'EEM', 'exports')
    check('files are in the exports folder only', os.path.dirname(jp) == d and os.path.dirname(mp) == d, jp)
    check('archive written', open(jp, 'rb').read() == b'{"kind":"eem.history"}' and open(mp, 'rb').read() == b'# history\n', '')
    check('names match the allowlist', _re.match(r'^sess_exp-\d{8}-\d{6}\.json$', os.path.basename(jp)) and _re.match(r'^sess_exp-\d{8}-\d{6}\.md$', os.path.basename(mp)), jp)
    check('no .part file left', not [f for f in os.listdir(d) if f.endswith('.part')], str(os.listdir(d)))
check('the extension sent the client id and the token', seen_hdr and seen_hdr[0][0] == 'client1' and seen_hdr[0][1] == 'abc123', str(seen_hdr))
for n, want in [('sess_exp-20261021-143200.json', 'yes'), ('a-20261021-143200.md', 'yes'), ('..' + chr(92) + 'x-20261021-143200.json', 'no'), ('a-2026102-143200.json', 'no'), ('a-20261021-143200.exe', 'no'), ('a.b-20261021-143200.md', 'no'), ('-20261021-143200.md', 'no')]:
    check('export name %r -> %s' % (n, want), call('export.nameok', n)[1] == want, call('export.nameok', n)[1])
check('export.dir is under LOCALAPPDATA/EEM/exports', call('export.dir')[1] == os.path.join(la2, 'EEM', 'exports'), call('export.dir')[1])
hs.shutdown()
kernel.SetEnvironmentVariableW('LOCALAPPDATA', la_prev)

# ---- "Report a problem": redaction through the DLL, the bundle, the crash marker ----
import zipfile, subprocess
fxs = json.load(open(os.path.join(HERE, '..', 'tests', 'report_redaction.fixtures.json'), encoding='utf-8'))['cases']
for c in fxs:
    got = call('report.redact', '"' + c['in'].replace('"', '""') + '"', size=65536)[1]
    # the engine hands string arguments over SQF-literal style (quoted, inner quotes doubled)
    check('report.redact %r' % c['in'][:40], got == c['out'], 'got %r want %r' % (got, c['out']))

rroot = tempfile.mkdtemp(prefix='eem-ext-rep-')
rla = os.path.join(rroot, 'Local'); rtmp = os.path.join(rroot, 'Temp'); rdata = os.path.join(rroot, 'data')
for d in (os.path.join(rla, 'Arma 3'), os.path.join(rla, 'EEM'), rtmp, rdata): os.makedirs(d, exist_ok=True)
ADM = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
for i in range(5):
    f = os.path.join(rla, 'Arma 3', 'arma3_x64_2026-10-2%d_10-00-00.rpt' % i)
    open(f, 'w').write(' 10:00:00 Arma 3 Version 2.20.152984 x64\n [EEM] connect ws://192.168.1.5:8090/ws adminToken=%s\n {"password":"hunter2-secret"}\n C:\\Users\\Alice\\Documents\\x\n run %d\n' % (ADM, i))
    t = time.time() - (5 - i) * 60; os.utime(f, (t, t))
open(os.path.join(rla, 'Arma 3', 'crash_fresh.mdmp'), 'w').write('DUMPDATA')
# other Arma logs and the EEM folders
open(os.path.join(rla, 'Arma 3', 'acre2_plugin.log'), 'w').write('acre log\n')
open(os.path.join(rla, 'Arma 3', 'netlog.txt'), 'w').write('net C:\\Users\\Alice\\x\n')
open(os.path.join(rla, 'Arma 3', 'ignored.bin'), 'w').write('BIN')
os.makedirs(os.path.join(rla, 'Arma 3', 'sub'), exist_ok=True); open(os.path.join(rla, 'Arma 3', 'sub', 'nested.log'), 'w').write('nested')
for sub in ('intents', 'sessions', 'crash'): os.makedirs(os.path.join(rla, 'EEM', sub), exist_ok=True)
open(os.path.join(rla, 'EEM', 'install.log'), 'w').write('install ok\n')
open(os.path.join(rla, 'EEM', 'admin.token'), 'w').write(ADM)
open(os.path.join(rla, 'EEM', 'intents', 'default.json'), 'w').write('{"role":"join","serverUrl":"ws://10.0.0.2:8090"}')
open(os.path.join(rla, 'EEM', 'sessions', 's1.json'), 'w').write('{"id":"s1","password":"hunter2-secret"}')
open(os.path.join(rla, 'EEM', 'crash', 'c1.txt'), 'w').write('crash marker')
open(os.path.join(rtmp, 'EEM_traffic.log'), 'w').write('SEND {"adminToken":"%s"}\n' % ADM)
open(os.path.join(rdata, 'eem-server.log'), 'w').write('\n'.join('line %d' % i for i in range(3000)) + ' password=hunter2-secret')
open(os.path.join(rla, 'EEM', 'local-server.token'), 'w').write('LocalOnlyTok3n_xyz\n')
env_prev = {k: os.environ.get(k, '') for k in ('LOCALAPPDATA', 'TEMP', 'EEM_DATA')}
kernel.SetEnvironmentVariableW('LOCALAPPDATA', rla); kernel.SetEnvironmentVariableW('TEMP', rtmp); kernel.SetEnvironmentVariableW('EEM_DATA', rdata)
rc, out = call('report.bundle', '0', 'addon=0.4.1\nprotocol=1', '', '@EEM\n@CBA_A3', 'addon=0.4.1')
check('report.bundle starts', out == 'ok|started', out)
st = ''
for _ in range(240):
    time.sleep(0.25); st = call('report.status', size=65536)[1]
    if st.startswith('done') or st.startswith('error'): break
check('report.bundle finishes', st.startswith('done|'), st)
if st.startswith('done|'):
    zp = st.split('|')[1]
    check('zip is in the reports folder', os.path.dirname(zp) == os.path.join(rla, 'EEM', 'reports') and os.path.basename(zp).startswith('EEM-report-'), zp)
    zf = zipfile.ZipFile(zp)
    nm = zf.namelist()
    arma = [n for n in nm if n.startswith('logs/arma/') and n.endswith('.rpt')]
    check('ALL the RPTs are in the zip', len(arma) == 5, str(arma))
    for n in ('logs/arma/acre2_plugin.log', 'logs/arma/netlog.txt', 'logs/eem/install.log', 'logs/eem/intents/default.json', 'logs/eem/sessions/s1.json', 'logs/eem/crash/c1.txt'):
        check('zip holds ' + n, n in nm, str(nm))
    check('only *.rpt/*.log/*.txt at the top level, no token file', 'logs/arma/ignored.bin' not in nm and not [n for n in nm if 'nested' in n or 'token' in n.lower()], str(nm))
    check('no SKIPPED.txt when nothing is left out', 'SKIPPED.txt' not in nm, str(nm))
    for n in ('README.txt', 'REDACTION.txt', 'summary.txt', 'version.json', 'mods.txt', 'settings.json', 'logs/eem-extension.log', 'logs/eem-server.log.tail', 'logs/arma/crash-dumps.txt'):
        check('zip holds ' + n, n in nm, str(nm))
    check('no dump unless asked', not [n for n in nm if n.startswith('dumps/')], str(nm))
    allbytes = b''.join(zf.read(n) for n in nm)
    for secret in (ADM.encode(), b'hunter2-secret', b'LocalOnlyTok3n_xyz', b'Alice\\Documents'):
        check('no secret survives: ' + secret[:10].decode(), secret not in allbytes, '')
    check('server URLs are kept', b'ws://192.168.1.5:8090/ws' in allbytes, '')
    check('REDACTION.txt lists the rules', b'long-hex' in zf.read('REDACTION.txt') and b'user-name' in zf.read('REDACTION.txt'), '')
    check('server log is a tail', zf.read('logs/eem-server.log.tail').count(b'\n') <= 2000, '')
    check('crash dump listed by name', b'crash_fresh.mdmp' in zf.read('logs/arma/crash-dumps.txt'), '')
rc, out = call('report.bundle', '1', '', '', '', '')
for _ in range(240):
    time.sleep(0.25); st = call('report.status', size=65536)[1]
    if st.startswith('done') or st.startswith('error'): break
if st.startswith('done|'):
    zf = zipfile.ZipFile(st.split('|')[1])
    check('dumps are added only when asked', 'dumps/crash_fresh.mdmp' in zf.namelist() and b'NOT redacted' in zf.read('REDACTION.txt'), str(zf.namelist()))
else:
    check('second bundle finishes', False, st)
check('report.dir', call('report.dir')[1] == os.path.join(rla, 'EEM', 'reports'), call('report.dir')[1])
for k, v in env_prev.items(): kernel.SetEnvironmentVariableW(k, v or None)

# crash marker: a child process that is killed without unloading the DLL leaves a marker; the next
# start reports it; a clean exit leaves none.
mla = os.path.join(rroot, 'Marker'); os.makedirs(os.path.join(mla, 'EEM'), exist_ok=True)
child = r"""
import ctypes, sys, os
dll = ctypes.WinDLL(sys.argv[1])
dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
buf = ctypes.create_string_buffer(4096)
def call(fn):
    arr = (ctypes.c_char_p * 1)()
    dll.RVExtensionArgs(buf, 4096, fn.encode(), arr, 0)
    return buf.value.decode()
mode = sys.argv[2]
first = call('crash.pending')
print('PENDING=' + first.replace('\n', ' / '))
if mode == 'ack': call('crash.ack'); print('AFTERACK=' + repr(call('crash.pending')))
if mode == 'kill':
    sys.stdout.flush()
    k = ctypes.WinDLL('kernel32'); k.GetCurrentProcess.restype = ctypes.c_void_p; k.TerminateProcess.argtypes = [ctypes.c_void_p, ctypes.c_uint]
    k.TerminateProcess(k.GetCurrentProcess(), 3)
"""
cf = os.path.join(rroot, 'child.py'); open(cf, 'w').write(child)
def run_child(mode):
    e = dict(os.environ); e['LOCALAPPDATA'] = mla
    r = subprocess.run([sys.executable, cf, os.path.abspath(DLL), mode], env=e, capture_output=True, text=True, timeout=60)
    return r.stdout
o1 = run_child('kill')
check('first start: no crash pending', 'PENDING=' in o1 and 'pid=' not in o1.split('PENDING=')[1], o1)
check('a killed session leaves its marker', [f for f in os.listdir(os.path.join(mla, 'EEM', 'sessions')) if f.endswith('.run')], '')
o2 = run_child('clean')
check('next start reports the crash', 'PENDING=pid=' in o2, o2)
check('crash-pending.txt exists', os.path.exists(os.path.join(mla, 'EEM', 'crash-pending.txt')), '')
check('a clean exit leaves no marker', not [f for f in os.listdir(os.path.join(mla, 'EEM', 'sessions')) if f.endswith('.run')], str(os.listdir(os.path.join(mla, 'EEM', 'sessions'))))
o3 = run_child('ack')
check('crash.ack clears it', "AFTERACK=''" in o3, o3)
o4 = run_child('clean')
check('after the ack nothing is pending', 'PENDING=\n' in o4 or o4.startswith('PENDING=\r') or o4.split('PENDING=')[1].strip() == '', o4)

# ---- EEM-S20 / S22 / S23 --------------------------------------------------------------------
call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester'); time.sleep(1.5)
# S22: secrets never reach the traffic log, outbound or inbound; an error code still does.
s22 = os.urandom(6).hex()   # unique per run: the log is appended across runs
sj = '{"v":1,"kind":"session.join","sessionId":"sess_s22","clientId":"client1","password":"pw_%s","adminToken":"adm_%s","code":"J%s"}' % (s22, s22, s22.upper())
call('send', '"' + sj.replace('"', '""') + '"'); time.sleep(0.8)
rtok = os.urandom(32).hex()
conns[-1].sendall(ws_frame(json.dumps({"v": 1, "kind": "session.state", "you": {"resumeToken": rtok}}).encode()))
conns[-1].sendall(ws_frame(b'{"v":1,"kind":"error","code":"bad-resume-token"}'))
time.sleep(0.8); call('poll', '100', size=65536)
lg = tail_log()
check('traffic log: no password / admin token / join code', ('pw_' + s22) not in lg and ('adm_' + s22) not in lg and ('J' + s22.upper()) not in lg, '')
check('traffic log: no resume token', rtok not in lg, '')
check('traffic log: error codes are kept', 'bad-resume-token' in lg, '')
# S20: endless non-final fragments are refused once the message passes 8 MiB (the worker drops the
# socket and reconnects); the process stays alive and the inbox gets nothing.
n_conns = len(conns)
part = b'x' * (2 * 1024 * 1024)
c = conns[-1]
try:
    c.sendall(bytes([0x01, 127]) + struct.pack('>Q', len(part)) + part)
    for _ in range(5): c.sendall(bytes([0x00, 127]) + struct.pack('>Q', len(part)) + part)
except Exception:
    pass
time.sleep(4.0)
check('fragment flood: socket dropped and reconnected', len(conns) > n_conns, 'conns %d -> %d' % (n_conns, len(conns)))
rc, out = call('poll', '100', size=65536)
check('fragment flood: nothing delivered', 'xxxxxxxx' not in out, out[:80])
try:
    conns[-1].sendall(bytes([0x89, 126]) + struct.pack('>H', 200) + b'p' * 200)   # control frame > 125 bytes
except Exception:
    pass
time.sleep(3.0)
rc, st = call('state')
check('oversized ping: refused, process alive', rc == 0 and '|' in st, st)
# S23: frames that waited for a dead server do not go to the next one.
call('connect', 'ws://127.0.0.1:%d' % dead, '', 'client1', 'Tester'); time.sleep(0.5)
stale = '{"v":1,"kind":"op.submit","sessionId":"s","op":{"marker":"STALE_S23"}}'
call('send', '"' + stale.replace('"', '""') + '"')
time.sleep(2.5)
before = len(received)
call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester'); time.sleep(2.0)
check('a frame queued for another server is not sent to the new one', not any('STALE_S23' in f for f in received[before:]), str(received[before:])[:200])
# S21: a manifest of millions of tiny values is refused by the parser's node budget instead of
# costing ~100 bytes of heap per value; a burst of mfile frames is bounded by bytes.
class PMC(ctypes.Structure):
    _fields_ = [('cb', ctypes.c_ulong), ('PageFaultCount', ctypes.c_ulong), ('PeakWorkingSetSize', ctypes.c_size_t),
                ('WorkingSetSize', ctypes.c_size_t), ('QuotaPeakPagedPoolUsage', ctypes.c_size_t), ('QuotaPagedPoolUsage', ctypes.c_size_t),
                ('QuotaPeakNonPagedPoolUsage', ctypes.c_size_t), ('QuotaNonPagedPoolUsage', ctypes.c_size_t),
                ('PagefileUsage', ctypes.c_size_t), ('PeakPagefileUsage', ctypes.c_size_t)]
def private_bytes():
    k = ctypes.WinDLL('kernel32'); k.GetCurrentProcess.restype = ctypes.c_void_p
    k.K32GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(PMC), ctypes.c_ulong]
    m = PMC(); m.cb = ctypes.sizeof(PMC); k.K32GetProcessMemoryInfo(k.GetCurrentProcess(), ctypes.byref(m), m.cb)
    return m.PeakPagefileUsage
call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester'); time.sleep(1.5)
peak0 = private_bytes()
bomb = b'{"v":1,"kind":"mfile.manifest","files":[' + b'0,' * (3 * 1024 * 1024) + b'0]}'
conns[-1].sendall(ws_frame(bomb))
time.sleep(4.0)
grow = (private_bytes() - peak0) // (1024 * 1024)
rc, st = call('mfile.status')
check('manifest bomb: process alive, mfile thread answers', rc == 0 and '|' in st, st)
check('manifest bomb: peak memory growth stays small', grow < 150, '%d MiB' % grow)

call('disconnect')
stop.set()
# Hosting layer (server attach / next port, tunnel.*, hosting.*): its own process, temp LOCALAPPDATA, fake children.
import subprocess as _sp
hp_ = _sp.run([sys.executable, os.path.join(HERE, 'hosting_selftest.py'), os.path.abspath(DLL)], capture_output=True, text=True, timeout=600)
for ln in hp_.stdout.splitlines():
    if ln.startswith(('FAIL', 'SKIP')): print('hosting: ' + ln)
check('hosting_selftest.py passes', hp_.returncode == 0, hp_.stdout[-400:] + hp_.stderr[-400:])
print('RESULT', 'OK' if ok else 'FAILED')
sys.exit(0 if ok else 1)
