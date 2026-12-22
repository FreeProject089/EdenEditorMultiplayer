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
rc, out = call('console.passOpen', 'eemp_' + 'a' * 64)
check('console.passOpen before connect is refused', out == 'error:not-connected', out)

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

# ---- inbound frames SQF could not decode are dropped alone, with a DROP line: otherwise one of them
# would make the whole poll batch undecodable and the good frames beside it would be lost with it.
good_a = json.dumps({"v": 1, "kind": "presence.state", "clients": [], "tag": "before-bad"})
good_b = json.dumps({"v": 1, "kind": "lock.state", "locks": [], "tag": "after-bad"})
bad_frames = [
    (b'{"v":1,"kind":"chat","text":"\xff\xfe"}', 'not UTF-8'),
    (b'{"v":1,"kind":"chat","text":"\xc0\xaf"}', 'not UTF-8'),          # overlong '/'
    (b'{"v":1,"kind":"chat","text":"\xed\xa0\x80"}', 'not UTF-8'),      # a surrogate
    (b'{"v":1,"kind":"chat"}\x00', 'a NUL byte'),
    (b'{"v":1,"kind":"a"}{"v":1,"kind":"b"}', 'not exactly one valid JSON object'),
    (b'[{"v":1,"kind":"chat"}]', 'not a JSON object'),
    (b'"just a string"', 'not a JSON object'),
    (b'{"v":1,"kind":"chat"', 'not exactly one valid JSON object'),
    (b'{"v":1,"kind":"chat","n":01}', 'not exactly one valid JSON object'),
    (b'{"v":1,"kind":"chat","t":"tab\there"}', 'not exactly one valid JSON object'),
]
c = conns[-1]
# An escaped NUL is valid JSON the server itself writes (a member's op can carry one): it must arrive,
# or that op becomes a revision gap on every client.
good_nul = '{"v":1,"kind":"chat","text":"a\\u0000b","tag":"escaped-nul"}'
c.sendall(ws_frame(good_a.encode()))
for raw, _ in bad_frames: c.sendall(ws_frame(raw))
c.sendall(ws_frame(good_nul.encode()))
c.sendall(ws_frame(good_b.encode()))
time.sleep(1.0)
got = []
for _ in range(20):
    rc, out = call('poll', '100')
    arr = json.loads(out)          # still always one decodable array
    got += [m.get('tag') for m in arr if m.get('tag')]
    if len(got) >= 3: break
check('bad inbound frames dropped alone: the good ones on both sides arrive, the escaped NUL too', got == ['before-bad', 'escaped-nul', 'after-bad'], str(got))
lg = ''
for d in (os.environ.get('TEMP'), os.environ.get('TMP')):   # tail_log() is defined further down
    if d and os.path.exists(os.path.join(d, 'EEM_traffic.log')):
        lg = open(os.path.join(d, 'EEM_traffic.log'), encoding='utf-8', errors='replace').read()[-200000:]
        break
for why in sorted(set(w for _, w in bad_frames)):
    check('traffic log: DROP line for %s' % why, ('inbound frame refused (%s)' % why) in lg, '')
stb = json.loads(call('stats', size=65536)[1])
check('stats: the bad frames are counted', stb.get('drops', {}).get('bad', 0) >= len(bad_frames), str(stb.get('drops')))

# ---- the @local admin-token placeholder: read at the TOP level only. A nested "kind":"ui.query" does
# not make a join a listing frame, a nested placeholder is not the frame's adminToken, and a frame with
# the placeholder twice is not sent at all. (No server is owned here, so "" is also what a listing
# frame gets; hosting_selftest.py checks the real token goes only where it should.)
received.clear()
nested = '{"v":1,"x":{"kind":"ui.query"},"kind":"session.join","sessionId":"sess_adm","clientId":"client1","adminToken":"@local"}'
rc, out = call('send', '"' + nested.replace('"', '""') + '"')
twice = '{"v":1,"kind":"ui.query","adminToken":"@local","x":{"adminToken":"@local"}}'
rc2, out2 = call('send', '"' + twice.replace('"', '""') + '"')
time.sleep(0.8)
j_sent = [json.loads(f) for f in received if 'sess_adm' in f]
check('nested kind: the join reaches the server with adminToken ""', out == 'ok' and len(j_sent) == 1 and j_sent[0].get('adminToken') == '', str(j_sent))
check('placeholder twice: refused, nothing sent', out2 == 'refused' and not any('"x":{"adminToken"' in f for f in received), out2)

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

# ---- console.passOpen (0.7.0): the console on a host pass. Same address rule as openConsole (the
# connect address only, never the launcher), the token checked against the server's exact shape
# (eemp_ + 64 lowercase hex), its own 2 s limit, and the token never written to the traffic log.
ptok = 'eemp_' + os.urandom(32).hex()   # unique per run: the log is appended across runs
rc, out = call('console.passOpen', ptok)
check('passOpen opens the server console', out == 'server', out)
check('passOpen URL is the connect address + /admin/#pass=<token>', captured()[-1:] == ['http://127.0.0.1:18090/admin/#pass=' + ptok], str(captured()[-1:]))
n_cap = len(captured())
for bad in ['', ptok.upper(), 'eemp_' + 'g' * 64, ptok[:-1], ptok + '0', 'eema_' + ptok[5:], 'eemp_' + ptok[5:-4] + '&x=1',
            ptok[:20] + '/' + ptok[21:], 'http://evil/#' + ptok, 'eemp_' + ptok[5:-2] + ' a']:
    rc, out = call('console.passOpen', bad)
    check('bad pass token refused: %r' % bad[:24], out == 'error:bad-token', out)
check('refused pass tokens opened nothing', len(captured()) == n_cap, str(len(captured())))
rc, out = call('console.passOpen', ptok)
check('a second pass open inside 2 s is rate-limited', out == 'error:rate-limited', out)
# tail_log is defined further down; the same read, here.
lg = ''
for d in (os.environ.get('TEMP'), os.environ.get('TMP')):
    if d and os.path.exists(os.path.join(d, 'EEM_traffic.log')):
        lg = open(os.path.join(d, 'EEM_traffic.log'), encoding='utf-8', errors='replace').read()[-200000:]
        break
check('traffic log: the pass token is not written', ptok[5:] not in lg, '')
check('traffic log: the open is logged without its token', 'console.passOpen (captured) http://127.0.0.1:18090/admin/#pass=<omitted>' in lg, '')
# openConsole follows the server's scheme: a wss server's console is https (not http always).
call('disconnect'); time.sleep(0.3)
call('connect', 'wss://127.0.0.1:%d' % free_port(), '', 'client1', 'Tester'); time.sleep(2.2)   # nothing answers: only the address matters
rc, out = call('openConsole', 'sessions')
check('openConsole on a wss server opens https', out == 'server' and captured()[-1:] and captured()[-1].startswith('https://127.0.0.1:'), str((out, captured()[-1:])))
call('disconnect'); time.sleep(0.3)
call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester'); time.sleep(0.8)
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
# Legacy paths (C7): nothing shipped writes eem_launch.json next to the DLL or in %LOCALAPPDATA%\Arma 3, and
# anything that can write there could steer the game to a server. Not read, and left alone.
if os.path.exists(ifile('default')): os.remove(ifile('default'))
legacy = [os.path.join(os.path.dirname(os.path.abspath(DLL)), 'eem_launch.json'), os.path.join(la, 'Arma 3', 'eem_launch.json')]
os.makedirs(os.path.dirname(legacy[1]), exist_ok=True)
for lp in legacy: open(lp, 'w').write('{"serverUrl":"ws://evil.example:1","code":"EVIL01"}')
rc, out = call('intent')
check('legacy eem_launch.json next to the DLL or in Arma 3 is not read', out == '' and all(os.path.exists(lp) for lp in legacy), out)
for lp in legacy:
    if os.path.exists(lp): os.remove(lp)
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
# (1) a frame queued for a server BEFORE a new connect to that server is not lost: it goes out on the new
# socket. (Queued for another server it is dropped: S23 below, switch_selftest.py.)
call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester'); time.sleep(1.5)
call('disconnect'); time.sleep(0.5)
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
                ('http://host', 'bad'), ('wss://', 'bad'), ('wss://h:99999', 'bad'), ('wss://h:x/', 'bad'),
                # C9: a path with CR/LF would end the request line of the upgrade and inject headers; ? and # in
                # the host, a space anywhere, and an over-long URL are refused too.
                ('ws://h/a\r\nX-Evil: 1', 'bad'), ('ws://h/a\nb', 'bad'), ('ws://h?x=1/p', 'bad'), ('ws://h#f/p', 'bad'),
                ('ws://ho st/', 'bad'), ('ws://h/' + 'a' * 300, 'bad'), ('ws://h/p%20q', 'ws|h|80|/p%20q')]:
    rc, out = call('parseUrl', u)
    check('parseUrl %s' % u, out == want, out)
# unreachable TLS host: must report a clear down|<reason>, never block the caller
t0 = time.time()
rc, out = call('connect', 'wss://eem-unreachable.invalid/', '', 'client1', 'Tester')
check('wss connect returns promptly', out == 'ok' and time.time() - t0 < 3.0, out)
time.sleep(4.0)
rc, st = call('state')
check('wss unreachable: state is down with a wss reason', st.startswith('down|') and 'wss' in st, st)

# ---- a server that refuses every websocket handshake (HTTP 400): the worker waits between tries
# (0.5 s doubling, +/- 20 %), and a disconnect ends the wait at once. It once retried with no delay
# at all: a real traffic log held 3,290 "handshake failed" lines.
refused = []
rsrv = socket.socket(); rsrv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
rsrv.bind(('127.0.0.1', 0)); rsrv.listen(50); rport = rsrv.getsockname()[1]
def refuse_loop():
    while True:
        try: c, _ = rsrv.accept()
        except OSError: return
        refused.append(time.time())
        try:
            c.settimeout(1.0); c.recv(4096)
            c.sendall(b'HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n')
        except OSError: pass
        c.close()
threading.Thread(target=refuse_loop, daemon=True).start()
t0 = time.time()
rc, out = call('connect', 'ws://127.0.0.1:%d' % rport, '', 'client1', 'Tester')
check('connect to a refusing server returns promptly', out == 'ok' and time.time() - t0 < 0.5, out)
time.sleep(4.0)
n4 = len(refused)
# Tries at about 0, 0.5, 1.5, 3.5 s: 4, give or take the jitter. Without a wait it is hundreds.
check('refused handshakes are retried with a growing wait (4 s)', 2 <= n4 <= 6, 'connections=%d first gaps=%s' % (n4, [round(b - a, 2) for a, b in zip(refused[:9], refused[1:9])]))
gaps = [b - a for a, b in zip(refused, refused[1:])]
check('each wait is longer than the one before', len(gaps) >= 2 and all(gaps[i + 1] > gaps[i] * 1.2 for i in range(len(gaps) - 1)), str([round(g, 2) for g in gaps[:8]]))
call('disconnect')
time.sleep(0.3)   # a try already in flight may still land
n5 = len(refused)
time.sleep(3.0)
check('disconnect ends the wait: no try after it', len(refused) == n5, 'tries after disconnect: %d' % (len(refused) - n5))
# A new connect during a long wait (the 4th is about 4 s): the old worker must leave at once, or the
# new one, queued behind it on the worker lock, would knock only when that wait ran out.
call('connect', 'ws://127.0.0.1:%d' % rport, '', 'client1', 'Tester')
time.sleep(4.0)
n6 = len(refused)
t0 = time.time()
call('connect', 'ws://127.0.0.1:%d' % rport, '', 'client1', 'Tester')
while len(refused) == n6 and time.time() - t0 < 3.0: time.sleep(0.02)
check('a new connect is not held behind the old wait', len(refused) > n6 and time.time() - t0 < 1.0, '%.2f s' % (time.time() - t0))
call('disconnect')
rsrv.close()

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

# ---- Import session: what import.inspect reads from an archive (it had no fixture before 0.7.0), and
# how import.cut would cut a file for session.import put (sizes, sha256, UTF-8 boundaries). No socket.
import shutil
call('disconnect'); time.sleep(0.3)
def ichk(name, cond, detail=''): check(name, bool(cond), str(detail)[:300])
imd = tempfile.mkdtemp(prefix='eem-ext-imp-')
def imw(name, text):
    pth = os.path.join(imd, name)
    with open(pth, 'wb') as fh: fh.write(text if isinstance(text, bytes) else text.encode('utf-8'))
    return pth
arch = ('{"v":1,"kind":"eem.history","format":1,"exportedAt":"2026-12-15T09:16:00.000Z",'
        '"session":{"id":"sess_fx","visibility":"public","title":"Op \\"Fx\\" \u00e9","world":"Altis","requiredMods":[{"name":"@CBA_A3","workshopId":"450814997"},{"name":"bad\\"name"}]},'
        '"branches":[{"name":"b1"},{"name":"b2"}],"snapshots":[{"revision":1},{"revision":2},{"revision":3}],'
        '"ops":[{"type":"entity.create","payload":{"class":"CUP_B_Soldier","mod":"cup_units"}},{"type":"entity.create","payload":{"class":"rhs_t72","mod":"rhs_afrf"}},{"payload":{"class":"CUP_X","mod":"cup_units"}}],'
        '"stats":{"entities":3,"ops":3}}')
fx = imw('sess_fx-20261215-091600.json', '\ufeff' + arch)
ins = json.loads(call('import.inspect', fx, size=65536)[1])
ichk('import.inspect reads the fixture', ins.get('ok') is True, ins)
ichk('import.inspect: title, world, session id', ins.get('title') == 'Op "Fx" \u00e9' and ins.get('world') == 'Altis' and ins.get('session') == 'sess_fx', ins)
ichk('import.inspect: counts (entities 3, ops 3, versions 3, branches 2 + main)', (ins.get('entities'), ins.get('ops'), ins.get('versions'), ins.get('branches')) == (3, 3, 3, 3), ins)
ichk('import.inspect: the mods of the op log, once each, with a class', ins.get('mods') == [{'mod': 'cup_units', 'class': 'CUP_B_Soldier'}, {'mod': 'rhs_afrf', 'class': 'rhs_t72'}], ins.get('mods'))
ichk('import.inspect: required mods, a name with a quote dropped', ins.get('required') == ['@CBA_A3'], ins.get('required'))
ichk('import.inspect: the file\'s visibility (public), and "" when absent or odd', ins.get('visibility') == 'public' and json.loads(call('import.inspect', imw('nv.json', arch.replace('"visibility":"public",', '"visibility":"x",')))[1]).get('visibility') == '', ins.get('visibility'))
ichk('import.inspect: bytes after the BOM', ins.get('bytes') == len(arch.encode('utf-8')), ins.get('bytes'))
for name, text, want in [('a.json', '{"kind":"other"}', 'not-session'), ('b.json', '{"v":2,"kind":"eem.history","format":1,"session":{}}', 'version'), ('c.txt', arch, 'bad-path')]:
    got = json.loads(call('import.inspect', imw(name, text))[1])
    ichk('import.inspect refuses %s (%s)' % (name, want), got.get('ok') is False and got.get('error') == want, got)
ichk('import.inspect: no file', json.loads(call('import.inspect', os.path.join(imd, 'none.json'))[1]).get('error') == 'no-file', '')
# import.cut: an archive with two-byte characters across the 128 KiB boundaries.
big = '{"v":1,"kind":"eem.history","format":1,"pad":"' + 'a' + '\u00e9' * 140000 + '"}'
bp = imw('big.json', big)
cut = call('import.cut', bp)[1].split('|')
raw = big.encode('utf-8')
ichk('import.cut: size and sha256 of the bytes sent', len(cut) == 5 and cut[0] == str(len(raw)) and cut[1] == hashlib.sha256(raw).hexdigest(), cut[:2])
ichk('import.cut: chunks of at most 128 KiB, never inside a character', len(cut) == 5 and cut[2] == str(-(-len(raw) // 131072)) and int(cut[3]) <= 131072 and cut[4] == '1', cut)
ichk('import.cut: the BOM is not sent', call('import.cut', imw('bom.json', b'\xef\xbb\xbf' + raw))[1].split('|')[0] == str(len(raw)), '')
ichk('import.cut refuses a non-archive', call('import.cut', imw('x.json', '{"kind":"nope"}'))[1] == 'error:not-session', '')
ichk('import.cut refuses invalid UTF-8', call('import.cut', imw('u.json', b'{"v":1,"kind":"eem.history","x":"\xff"}'))[1] == 'error:not-session', '')
with open(os.path.join(imd, 'huge.json'), 'wb') as fh: fh.write(b'{"v":1,"kind":"eem.history","p":"' + b'a' * (24 * 1024 * 1024) + b'"}')
ichk('import.cut refuses past 24 MiB (the server\'s limit)', call('import.cut', os.path.join(imd, 'huge.json'))[1] == 'error:too-large', '')
ichk('import.put needs the socket', call('import.put', bp)[1] == 'error:not-connected', call('import.put', bp)[1])
ichk('export.socket needs a plain session id', call('export.socket', '../x')[1] == 'error:bad-session-id', '')
shutil.rmtree(imd, ignore_errors=True)

# ---- "Report a problem": the scrub through the DLL, the v2 bundle (docs/dev/diagnostics.md) ----
import zipfile, subprocess, shutil
def q(s): return '"' + s.replace('"', '""') + '"'   # the engine hands strings over SQF-literal style
fxs = json.load(open(os.path.join(HERE, '..', 'tests', 'report_redaction.fixtures.json'), encoding='utf-8'))['cases']
for c in fxs:
    got = call('report.redact', q(c['in']), size=65536)[1]
    check('report.redact v1 %r' % c['in'][:40], got == c['out'], 'got %r want %r' % (got, c['out']))
v2 = json.load(open(os.path.join(HERE, '..', 'tests', 'fixtures', 'report_scrub_v2.json'), encoding='utf-8'))
for c in v2['cases']:
    got = call('report.redact', q(c['in']), v2['user'], size=65536)[1]
    check('report.redact v2 %r' % c['in'][:40], got == c['out'], 'got %r want %r' % (got, c['out']))
# C10: an answer longer than the buffer is cut on a character boundary, never inside a UTF-8 sequence.
_buf = ctypes.create_string_buffer(51)
_arr = (ctypes.c_char_p * 1)(q('x' + '\u00e9' * 100).encode('utf-8'))
dll.RVExtensionArgs(_buf, 51, b'report.redact', _arr, 1)
try:
    _cut_ok = _buf.value.decode('utf-8') == 'x' + '\u00e9' * 24
except UnicodeDecodeError:
    _cut_ok = False
check('copyOut cuts a long answer on a UTF-8 character boundary', _cut_ok, repr(_buf.value[-4:]))
# C6: known secrets and their encodings, split hex, pass/pwd (same vectors as eem-common's scrub_secret_fixtures)
sx = json.load(open(os.path.join(HERE, '..', 'tests', 'fixtures', 'report_secrets.json'), encoding='utf-8'))['cases']
for c in sx:
    got = call('report.redact', q(c['in']), '', q('\n'.join(c['secrets'])), size=65536)[1]
    leaks = [x for x in c['mustNotContain'] if x in got]
    check('report.redact secrets %r' % c['in'][:40], got == c['out'] and not leaks, 'got %r want %r leaks %r' % (got, c['out'], leaks))

TREE = os.path.join(HERE, '..', 'tests', 'fixtures', 'report_tree.json')
tree = json.load(open(TREE, encoding='utf-8'))
rroot = tempfile.mkdtemp(prefix='eem-ext-rep-')
rla = os.path.join(rroot, 'la')
# The mission folder only counts when it sits in a missions folder of a profile and holds mission.sqm.
mroot = os.path.join(rroot, 'prof', 'missions', 'Test.Altis')
tops = {'la': rla, 'tmp': os.path.join(rroot, 'tmp'), 'data': os.path.join(rroot, 'data'), 'mission': mroot}
now = time.time()
for rel, v in tree['files'].items():
    body, age = (v, 0) if isinstance(v, str) else (v.get('text', ''), v.get('ageHours', 0))
    top, rest = rel.split('/', 1)
    p = os.path.join(tops[top], *rest.split('/'))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w', encoding='utf-8', newline='').write(body.replace('{RPT_FILLER}', 'filler line\n' * 300))
    os.utime(p, (now - age * 3600, now - age * 3600))
for d in tops.values(): os.makedirs(d, exist_ok=True)
# The native app's own log: the report carries it as logs/app.log (the 0.6 launcher log is logs/launcher-0.6.log).
open(os.path.join(tops['data'], 'eem-app.log'), 'w').write('{"event":"app.start"}\n')
env_prev = {k: os.environ.get(k, '') for k in ('LOCALAPPDATA', 'TEMP', 'EEM_DATA', 'USERNAME')}
for k, v in (('LOCALAPPDATA', rla), ('TEMP', tops['tmp']), ('EEM_DATA', tops['data']), ('USERNAME', tree['user'])):
    kernel.SetEnvironmentVariableW(k, v)
def wait_report():
    st = ''
    for _ in range(240):
        time.sleep(0.25); st = call('report.status', size=65536)[1]
        if st.startswith('done') or st.startswith('error'): break
    return st
# eem/*.json come from SQF in pieces (report.put); the name is allowlisted.
check('report.reset', call('report.reset')[1] == 'ok', '')
check('report.put refuses a name outside the list', call('report.put', 'evil', q('{}'))[1] == 'error:bad-name', '')
call('report.put', 'state', q('{"user":"Zorg'))
check('report.put appends', call('report.put', 'state', q('lub","code":"K7QX2P","peer":"203.0.113.77"}'))[1] == 'ok|56', '')
call('report.put', 'errors', q('[{"t":1,"lvl":"error","comp":"apply","msg":"create failed","n":3}]'))
# keys that end in a secret word must keep their JSON values (a number, a boolean, an object)
call('report.put', 'counters', q('{"refuse.bad-resume-token":4,"log.error":2,"has_password":true}'))
call('report.put', 'extension', q('{"calls":{"server.token":{"n":1,"avgUs":3}},"secret":null}'))
# the profile name and the peers' names: masked as whole words in any case, never written themselves
check('report.put names', call('report.put', 'names', q('\n'.join(tree['names'] + ['ab'])))[1] == 'ok|%d' % len(tree['names']), '')
before = set(os.listdir(os.path.join(rla, 'EEM', 'reports'))) if os.path.isdir(os.path.join(rla, 'EEM', 'reports')) else set()
# the engine's output buffer is 10240 bytes: the plan must parse at that size
plan = json.loads(call('report.plan', q('dumps=1;mission=0'))[1])
tk = [r[0] for r in plan if r[3] == 1]
check('report.plan lists what would go in, before anything is written',
      'eem/state.json' in tk and 'hosting/hosting.json' in tk and any(p.startswith('logs/rpt/') for p in tk) and any(p.startswith('dumps/') for p in tk) and not any(p.startswith('mission/') for p in tk), str(tk))
for i in range(400): open(os.path.join(mroot, 'f%03d.sqf' % i), 'w').write('x')
big = call('report.plan', q('mission=1;missionDir=' + mroot))[1]
check('report.plan of a big mission still parses inside 10240 bytes', len(big) < 10240 and json.loads(big)[-1][0].endswith('more files)'), big[-120:])
for i in range(400): os.remove(os.path.join(mroot, 'f%03d.sqf' % i))
# .eem-backup grows with every synced replacement. The old walk listed (and timed) all of it: 21 ms on the
# game thread for 20000 backed-up files. Dot entries are skipped now, as the mission-file watcher does.
bdir = os.path.join(mroot, '.eem-backup', '20261209-120000'); os.makedirs(bdir)
for i in range(3000): open(os.path.join(bdir, 'b%04d.sqf' % i), 'w').write('x')
t0 = time.perf_counter(); bk = call('report.plan', q('mission=1;missionDir=' + mroot))[1]; bk_ms = (time.perf_counter() - t0) * 1000
check('report.plan leaves .eem-backup out of the mission', '.eem-backup' not in bk and 'b0001.sqf' not in bk, bk[-160:])
check('report.plan with a big .eem-backup stays within a frame', bk_ms < 16, '%.1f ms' % bk_ms)
shutil.rmtree(os.path.join(mroot, '.eem-backup'))
check('report.plan writes no zip', (set(os.listdir(os.path.join(rla, 'EEM', 'reports'))) if os.path.isdir(os.path.join(rla, 'EEM', 'reports')) else set()) == before, '')
rc, out = call('report.bundle', '0', '', '', '', q('addon=0.7.0\ngame.version=2.18.152405\nlanguage=English'))
check('report.bundle starts', out == 'ok|started', out)
st = wait_report()
check('report.bundle finishes', st.startswith('done|'), st)
if st.startswith('done|'):
    zp = st.split('|')[1]
    check('zip is in the reports folder', os.path.dirname(zp) == os.path.join(rla, 'EEM', 'reports') and os.path.basename(zp).startswith('EEM-report-'), zp)
    zf = zipfile.ZipFile(zp); nm = [n for n in zf.namelist() if not n.endswith('/')]   # tar adds folder entries
    for n in ('manifest.json', 'README.txt', 'REDACTION.txt', 'crash/dumps.txt', 'hosting/hosting.json', 'logs/extension.log', 'logs/server.log', 'logs/app.log', 'eem/state.json', 'eem/errors.json'):
        check('zip holds ' + n, n in nm, str(nm))
    rpts = [n for n in nm if n.startswith('logs/rpt/')]
    check('the 3 newest RPTs of the last 7 days, not older', len(rpts) == 3 and not [n for n in nm if 'old_8days' in n], str(rpts))
    check('no dump, no mission unless asked', not [n for n in nm if n.startswith('dumps/') or n.startswith('mission/')], str(nm))
    allb = b''.join(zf.read(n) for n in nm).decode('utf-8', 'replace')
    low = allb.lower()
    for s in tree['planted']:
        check('planted value is not in the zip: ' + s[:6] + '...', s.lower() not in low, '')
    for k in tree['kept']:
        check('kept in the zip: ' + k, k in allb, '')
    bad = []
    for n in nm:
        if n.endswith('.json'):
            try: json.loads(zf.read(n))
            except Exception as e: bad.append('%s: %s' % (n, e))
    check('every JSON file of the zip still parses after masking', not bad, str(bad))
    cn = json.loads(zf.read('eem/counters.json')); ex = json.loads(zf.read('eem/extension.json'))
    check('JSON values after secret-word keys are kept', cn.get('refuse.bad-resume-token') == 4 and cn.get('has_password') is True and ex['calls']['server.token']['n'] == 1, str(cn))
    man = json.loads(zf.read('manifest.json'))
    check('manifest: schema, builder, versions', man['schema'] == 'eem-report/2' and man['builtBy'] == 'eden' and man['eden'] is True and man['eem']['addon'] == '0.7.0' and man['eem']['extension'] == '1.6.0' and man['game']['version'] == '2.18.152405', json.dumps(man)[:300])
    check('manifest lists every file it holds', set(f['path'] for f in man['files']) | {'manifest.json'} == set(nm), '')
    newest = zf.read([n for n in rpts if 'r1' in n][0]).decode('utf-8', 'replace')
    check('newest RPT is trimmed and keeps the EEM error', 'lines omitted' in newest and '[EEM] error apply create failed' in newest, newest[-400:])
    check('engine error in mission code: file and line only', 'Error in expression <omitted: not EEM code>' in newest and 'init.sqf..., line 3' in newest, '')
    check('engine error in EEM code: kept whole', '_q = _x select 9;' in newest, '')
    # the maintainer's reader agrees: no leak, and it can triage the zip
    rr = subprocess.run(['node', os.path.join(HERE, '..', 'tools', 'report_read.cjs'), '--redact', zp, '--planted', TREE], capture_output=True, text=True)
    check('report_read --redact finds no leak', rr.returncode == 0, rr.stdout[-600:] + rr.stderr[-300:])
    rr = subprocess.run(['node', os.path.join(HERE, '..', 'tools', 'report_read.cjs'), '--json', zp], capture_output=True, text=True)
    tri = json.loads(rr.stdout) if rr.returncode == 0 else {}
    check('report_read triages the zip', tri.get('layout') == 'eem-report/2', rr.stdout[:300] + rr.stderr[-300:])
rc, out = call('report.bundle', '1', '', '', '', '', q('dumps=1;mission=1;perf=0;missionDir=' + mroot + '\\'))
st = wait_report()
if st.startswith('done|'):
    zf = zipfile.ZipFile(st.split('|')[1]); nm = zf.namelist()
    check('dumps are added only when asked, flagged unmasked', any(n.startswith('dumps/') for n in nm) and b'NOT redacted' in zf.read('REDACTION.txt'), str(nm))
    check('mission text files are added when asked, binaries are not', 'mission/mission.sqm' in nm and not [n for n in nm if n.endswith('.paa')], str(nm))
    check('the mission copy is masked too', tree['user'].lower().encode() not in zf.read('mission/mission.sqm').lower(), '')
    man = json.loads(zf.read('manifest.json'))
    check('manifest records the opt-ins', man['options']['dumps'] is True and man['options']['mission'] is True, str(man['options']))
else:
    check('second bundle finishes', False, st)
rc, out = call('report.bundle', '0', '', '', '', '', q('mission=1;missionDir=' + os.path.join(rroot, 'tmp')))
st = wait_report()
check('a folder that is not a mission folder is never read', st.startswith('done|') and not [n for n in zipfile.ZipFile(st.split('|')[1]).namelist() if n.startswith('mission/')], st[:200])
if st.startswith('done|'):
    _z = zipfile.ZipFile(st.split('|')[1])
    check('a refused mission folder is listed as left out', 'SKIPPED.txt' in _z.namelist() and 'mission/' in _z.read('SKIPPED.txt').decode('utf-8', 'replace'), '')
check('report.dir', call('report.dir')[1] == os.path.join(rla, 'EEM', 'reports'), call('report.dir')[1])
call('report.reset')
for k, v in env_prev.items(): kernel.SetEnvironmentVariableW(k, v or None)

# ---- stats and log.level -----------------------------------------------------------------------
sj = json.loads(call('stats')[1])
check('stats: frames and bytes are counted', sj['net']['sendN'] > 0 and sj['net']['sendB'] > 0 and sj['net']['recvN'] > 0, json.dumps(sj['net']))
check('stats: connects counted', sj['conn']['connects'] > 0 and sj['conn']['fails'] > 0, json.dumps(sj['conn']))
check('stats: per-command time on the game thread', sj['calls'].get('report.bundle', {}).get('n', 0) >= 3 and sj['calls'].get('connect', {}).get('n', 0) > 0, ','.join(sj['calls'].keys()))
call('stats', '1', size=65536); sj3 = json.loads(call('stats', size=65536)[1])
check('stats reset clears the per-window call table', set(sj3['calls'].keys()) <= {'stats'}, ','.join(sj3['calls'].keys()))
check('log.level debug', call('log.level', 'debug')[1] == 'debug', '')
check('log.level refuses an unknown level', call('log.level', 'loud')[1].startswith('error:'), '')
check('log.level back to info', call('log.level', 'info')[1] == 'info', '')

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
# 0.7.0 keys, at trace (whole frames): the identity secret going out in a join and coming back in
# identity.state, and a console pass with the `path` that repeats it. The prefix may stay, the hex not.
call('log.level', 'trace')
idt = 'eemid_' + os.urandom(32).hex()
pst = 'eemp_' + os.urandom(32).hex()
lnv = 'eeml_' + os.urandom(32).hex()   # a list invite: out in the join, and in allow.invite's answer
lnv2 = 'eeml_' + os.urandom(32).hex()
sj = '{"v":1,"kind":"session.join","sessionId":"sess_s22","clientId":"client1","idToken":"%s","invite":"%s"}' % (idt, lnv)
call('send', '"' + sj.replace('"', '""') + '"'); time.sleep(0.8)
conns[-1].sendall(ws_frame(json.dumps({"v": 1, "kind": "identity.state", "sessionId": "sess_s22", "clientId": "client1", "idToken": idt}, separators=(",", ":")).encode()))
conns[-1].sendall(ws_frame(json.dumps({"v": 1, "kind": "allow.invite", "sessionId": "sess_s22", "invite": lnv2, "expiresAt": 1}, separators=(",", ":")).encode()))
conns[-1].sendall(ws_frame(json.dumps({"v": 1, "kind": "console.pass.state", "ok": True, "sessionId": "sess_s22", "token": pst, "path": "/admin/#pass=" + pst}, separators=(",", ":")).encode()))
time.sleep(0.8); call('poll', '100', size=65536)
call('log.level', 'info')
lg = tail_log()
check('traffic log at trace: no identity secret (out or in)', idt[6:] not in lg, '')
check('traffic log at trace: no console pass, not even in its path', pst[5:] not in lg, '')
check('traffic log at trace: no list invite (out in a join, in in allow.invite)', lnv[5:] not in lg and lnv2[5:] not in lg, '')
check('traffic log at trace: the invite frames themselves are there', '"kind":"allow.invite"' in lg and '"invite":"eeml_' in lg, '')
check('traffic log at trace: the frames themselves are there', '"kind":"identity.state"' in lg and '"kind":"console.pass.state"' in lg, '')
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
time.sleep(0.3)   # however fresh: a 2 s grace once let the join meant for one address out at the next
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
def private_bytes(now=False):
    k = ctypes.WinDLL('kernel32'); k.GetCurrentProcess.restype = ctypes.c_void_p
    k.K32GetProcessMemoryInfo.argtypes = [ctypes.c_void_p, ctypes.POINTER(PMC), ctypes.c_ulong]
    m = PMC(); m.cb = ctypes.sizeof(PMC); k.K32GetProcessMemoryInfo(k.GetCurrentProcess(), ctypes.byref(m), m.cb)
    return m.PagefileUsage if now else m.PeakPagefileUsage
call('connect', 'ws://127.0.0.1:18090', '', 'client1', 'Tester'); time.sleep(1.5)
peak0 = private_bytes()
bomb = b'{"v":1,"kind":"mfile.manifest","files":[' + b'0,' * (3 * 1024 * 1024) + b'0]}'
conns[-1].sendall(ws_frame(bomb))
time.sleep(4.0)
grow = (private_bytes() - peak0) // (1024 * 1024)
rc, st = call('mfile.status')
check('manifest bomb: process alive, mfile thread answers', rc == 0 and '|' in st, st)
check('manifest bomb: peak memory growth stays small', grow < 150, '%d MiB' % grow)
# Same class, two more queues a server could fill: the names kept per mission file, and the answers held
# for an export while its worker waits 3.1 s between two requests. 90 MiB sent each time.
conns[-1].sendall(ws_frame(b'{"v":1,"kind":"mfile.manifest","sessionId":"s","branch":"main","files":[]}')); time.sleep(0.5)
peak0 = private_bytes(True)
for i in range(30):
    conns[-1].sendall(ws_frame(b'{"v":1,"kind":"mfile.changed","sessionId":"s","branch":"main","path":"f%d.txt","sha256":"%s","byName":"%s"}' % (i, b'a' * 64, b'N' * (3 << 20))))
    time.sleep(0.1)
time.sleep(1.0)
grow = (private_bytes(True) - peak0) // (1024 * 1024)
check('mfile names of 3 MiB each: not kept', grow < 60, '%d MiB' % grow)
la3 = tempfile.mkdtemp(prefix='eem-ext-q-'); la3_prev = os.environ.get('LOCALAPPDATA', '')
kernel.SetEnvironmentVariableW('LOCALAPPDATA', la3)
rc, out = call('export.socket', 'sess_q'); time.sleep(0.5)
check('export over the socket starts', out == 'ok|started', out)
conns[-1].sendall(ws_frame(json.dumps({"v": 1, "kind": "session.exported", "sessionId": "sess_q", "ok": True, "part": 0, "parts": 1, "bytes": 2,
                                       "sha256": hashlib.sha256(b'{}').hexdigest(), "data": "{}"}, separators=(',', ':')).encode()))
time.sleep(0.5); peak0 = private_bytes(True)
for i in range(18): conns[-1].sendall(ws_frame(b'{"v":1,"kind":"session.exported","sessionId":"other","pad":"' + b'P' * (5 << 20) + b'"}'))
time.sleep(1.5)
grow = (private_bytes(True) - peak0) // (1024 * 1024)
check('export answers nobody asked for: the queue is bounded in bytes', grow < 60, '%d MiB' % grow)
call('disconnect'); time.sleep(3.5)
kernel.SetEnvironmentVariableW('LOCALAPPDATA', la3_prev or None)

call('disconnect')
stop.set()
# Hosting layer (server attach / next port, tunnel.*, hosting.*): its own process, temp LOCALAPPDATA, fake children.
import subprocess as _sp
hp_ = _sp.run([sys.executable, os.path.join(HERE, 'hosting_selftest.py'), os.path.abspath(DLL)], capture_output=True, text=True, timeout=600)
for ln in hp_.stdout.splitlines():
    if ln.startswith(('FAIL', 'SKIP')): print('hosting: ' + ln)
check('hosting_selftest.py passes', hp_.returncode == 0, hp_.stdout[-400:] + hp_.stderr[-400:])
# Changing server while the old one stalls, lags or cuts: one process per case.
sw_ = _sp.run([sys.executable, os.path.join(HERE, 'switch_selftest.py'), os.path.abspath(DLL)], capture_output=True, text=True, timeout=600)
for ln in sw_.stdout.splitlines():
    if ln.startswith('FAIL'): print('switch: ' + ln)
check('switch_selftest.py passes', sw_.returncode == 0, sw_.stdout[-400:] + sw_.stderr[-400:])

# A member back through another address: the proof, the address signed, the held join.
seat_ = _sp.run([sys.executable, os.path.join(HERE, 'seat_selftest.py'), os.path.abspath(DLL)], capture_output=True, text=True, timeout=300)
check('seat_selftest.py passes', seat_.returncode == 0, seat_.stdout[-400:] + seat_.stderr[-400:])
print('RESULT', 'OK' if ok else 'FAILED')
sys.exit(0 if ok else 1)
