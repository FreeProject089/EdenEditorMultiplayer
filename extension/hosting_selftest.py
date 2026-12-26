import ctypes, socket, threading, hashlib, json, os, shutil, subprocess, sys, tempfile, time, glob
import http.server

# Out-of-engine self-test of the hosting layer (server.* attach / next port, tunnel.*, hosting.*).
#   python extension/hosting_selftest.py [path\to\EEM_x64.dll]
# Everything runs in a temp folder: LOCALAPPDATA points there, the DLL is copied there with a FAKE
# bin\eem-server.exe, and EEM_TUNNEL_TEST_DIR points at a FAKE cloudflared.exe (the SHA-256 pin is still
# checked). The fakes are one small C program compiled with MSVC (vswhere); without a compiler the cases
# that need them are a measured SKIP. Children run in the DLL's kill-on-close job: they die with this
# process. Nothing outside the temp folder is started, stopped or written.
# NOT proven here: a real cloudflared, a real eem-server, the Eden panel.
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC_DLL = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'build', 'dll', 'EEM_x64.dll')
kernel = ctypes.WinDLL('kernel32', use_last_error=True)
kernel.SetEnvironmentVariableW.argtypes = [ctypes.c_wchar_p, ctypes.c_wchar_p]

ok = True
def check(name, cond, detail=''):
    global ok
    print(('PASS ' if cond else 'FAIL ') + name + ('' if cond else '  -> ' + str(detail)[:300]))
    if not cond: ok = False
def skip(name, why):
    print('SKIP ' + name + '  (' + why + ')')
def setenv(k, v):
    kernel.SetEnvironmentVariableW(k, v)   # the DLL reads the process block, not os.environ
    if v is None: os.environ.pop(k, None)
    else: os.environ[k] = v

FAKE_C = r'''
#include <winsock2.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(int argc, char **argv, char **envp) {
    int i, port = 0;
    if (getenv("EEM_FAKE_ENVOUT")) {                           /* report the EEM_TUNNEL entries it got (never the token) */
        FILE *f = fopen(getenv("EEM_FAKE_ENVOUT"), "w");
        if (f) { for (i = 0; envp[i]; i++) if (_strnicmp(envp[i], "EEM_TUNNEL=", 11) == 0) fprintf(f, "%s\n", envp[i]); fprintf(f, "end\n"); fclose(f); }
    }
    if (getenv("EEM_FAKE_SILENT")) { Sleep(600000); return 0; } /* a server that never listens */
    if (argc > 1 && strcmp(argv[1], "tunnel") == 0) {          /* fake cloudflared */
        fprintf(stderr, "INF Requesting new quick Tunnel on trycloudflare.com...\n");
        fprintf(stderr, "INF |  https://fake-quick-tunnel.trycloudflare.com                    |\n");
        fflush(stderr);
        Sleep(600000);
        return 0;
    }
    for (i = 1; i + 1 < argc; i++) if (strcmp(argv[i], "--port") == 0) port = atoi(argv[i + 1]);
    {                                                          /* fake eem-server: 200 to everything */
        WSADATA w; SOCKET s, c; struct sockaddr_in a; char b[4096];
        const char *r = "HTTP/1.0 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
        WSAStartup(MAKEWORD(2, 2), &w);
        s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        memset(&a, 0, sizeof(a)); a.sin_family = AF_INET; a.sin_port = htons((u_short)port); a.sin_addr.s_addr = htonl(INADDR_ANY);
        if (bind(s, (struct sockaddr *)&a, sizeof(a)) != 0 || listen(s, 16) != 0) return 3;
        for (;;) { c = accept(s, NULL, NULL); if (c == INVALID_SOCKET) continue; i = recv(c, b, sizeof(b) - 1, 0); b[i > 0 ? i : 0] = 0;
            if (strncmp(b, "POST ", 5) == 0 && getenv("EEM_FAKE_POSTS")) {   /* what it is told: path, owner's key or not, body */
                char *e = strstr(b, "\r\n\r\n"); FILE *f;
                if (e && !e[4]) { i = recv(c, e + 4, (int)(sizeof(b) - 1 - (e + 4 - b)), 0); e[4 + (i > 0 ? i : 0)] = 0; }
                f = fopen(getenv("EEM_FAKE_POSTS"), "a");
                if (f) { fprintf(f, "%.*s %s %s\n", (int)strcspn(b + 5, " "), b + 5, strstr(b, "x-eem-admin: ") ? "key" : "nokey", e ? e + 4 : ""); fclose(f); }
            }
            send(c, r, (int)strlen(r), 0); closesocket(c); }
    }
}
'''

def build_fake(out_dir):
    """Compile the fake with the first MSVC that really has cl.exe. Returns the exe path or ''."""
    vswhere = os.path.join(os.environ.get('ProgramFiles(x86)', r'C:\Program Files (x86)'), 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
    roots = []
    if os.path.exists(vswhere):
        try: roots = subprocess.run([vswhere, '-all', '-products', '*', '-property', 'installationPath'], capture_output=True, text=True, timeout=30).stdout.split('\n')
        except Exception: roots = []
    for r in [x.strip() for x in roots if x.strip()]:
        vc = os.path.join(r, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')
        if not os.path.exists(vc) or not glob.glob(os.path.join(r, 'VC', 'Tools', 'MSVC', '*', 'bin', 'Hostx64', 'x64', 'cl.exe')): continue
        src = os.path.join(out_dir, 'fake.c'); exe = os.path.join(out_dir, 'fake.exe')
        open(src, 'w').write(FAKE_C)
        p = subprocess.run('call "%s" >nul && cl /nologo /O1 fake.c ws2_32.lib /Fe:fake.exe >nul' % vc, shell=True, cwd=out_dir, capture_output=True, text=True, timeout=300)
        if os.path.exists(exe): return exe
    return ''

def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p
def bindable(port):
    for host in ('127.0.0.1', '0.0.0.0'):
        s = socket.socket()
        try: s.bind((host, port))
        except OSError: return False
        finally: s.close()
    return True

WS_GOT = []   # text frames the DLL sent to the fake app server over a WebSocket
class Health(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        key = self.headers.get('Sec-WebSocket-Key')
        if key:   # the DLL's connect: a WebSocket that only records what it is sent
            import base64, hashlib, struct
            acc = base64.b64encode(hashlib.sha1(key.encode() + b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest())
            self.wfile.write(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + b'\r\n\r\n')
            self.wfile.flush()
            r = self.rfile
            try:
                while True:
                    h = r.read(2)
                    if len(h) < 2: return
                    op, n = h[0] & 0x0F, h[1] & 0x7F
                    if n == 126: n = struct.unpack('>H', r.read(2))[0]
                    elif n == 127: n = struct.unpack('>Q', r.read(8))[0]
                    mk = r.read(4) if h[1] & 0x80 else b'\0\0\0\0'
                    pl = bytes(b ^ mk[i % 4] for i, b in enumerate(r.read(n)))
                    if op == 1: WS_GOT.append(pl.decode('utf-8', 'replace'))
                    if op == 8: return
            except OSError:
                return
        self.send_response(200 if self.path == '/v1/health' else 404); self.send_header('Content-Length', '2'); self.end_headers(); self.wfile.write(b'ok')
    def log_message(self, *a): pass
class QuietServer(http.server.ThreadingHTTPServer):
    def handle_error(self, request, client_address): pass   # the DLL's probe closes after the status line
def health_server():
    hs = QuietServer(('127.0.0.1', 0), Health)
    threading.Thread(target=hs.serve_forever, daemon=True).start()
    return hs, hs.server_address[1]

tmp = tempfile.mkdtemp(prefix='eem-hosting-')
la = os.path.join(tmp, 'la'); os.makedirs(la)
mod = os.path.join(tmp, 'mod'); os.makedirs(os.path.join(mod, 'bin'))
shutil.copy(SRC_DLL, os.path.join(mod, 'EEM_x64.dll'))
fake = build_fake(tmp)
if fake:
    shutil.copy(fake, os.path.join(mod, 'bin', 'eem-server.exe'))
    shutil.copy(fake, os.path.join(mod, 'bin', 'EEM.exe'))   # a bundled app for app.find (any exe will do)
la_prev = os.environ.get('LOCALAPPDATA')
setenv('LOCALAPPDATA', la)
setenv('EEM_TUNNEL_TEST_DIR', os.path.join(tmp, 'cf-none'))   # never the user's real cloudflared
HFILE = os.path.join(la, 'EEM', 'hosting.json')

dll = ctypes.WinDLL(os.path.join(mod, 'EEM_x64.dll'))
dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
dll.RVExtensionArgs.restype = ctypes.c_int
LAST_MS = [0.0]
def call(fn, *args):
    buf = ctypes.create_string_buffer(10240)
    arr = (ctypes.c_char_p * max(1, len(args)))(*[a.encode('utf-8') for a in args])
    t0 = time.perf_counter()
    dll.RVExtensionArgs(buf, 10240, fn.encode(), arr, len(args))
    LAST_MS[0] = (time.perf_counter() - t0) * 1000
    return buf.value.decode('utf-8')
def timed(fn, *args):
    """(answer, milliseconds on the calling thread): the game thread waits exactly that long."""
    r = call(fn, *args); return r, LAST_MS[0]
FRAME_MS = 16    # one frame at 60 fps: a call that takes longer is a visible hitch in Eden
def hread(): return json.loads(call('hosting.read'))
def hfile_when(pred, secs=6):
    """hosting.json as the APP reads it. The hosting thread writes it (under hosting.lock, which the app
    may hold for a while), so the file follows the call instead of being written during it."""
    end = time.time() + secs; h = {}
    while time.time() < end:
        try: h = json.load(open(HFILE))
        except Exception: h = {}
        if h and pred(h): return h
        time.sleep(0.05)
    return h
def status_when(fn, pred, secs=8):
    end = time.time() + secs; st = ''
    while time.time() < end:
        st = call(fn)
        if pred(st): return st
        time.sleep(0.05)
    return st
def hold_lock():
    """hosting.lock as the app holds it mid-write: fresh, so the extension may not take it over."""
    k32 = ctypes.WinDLL('kernel32', use_last_error=True); k32.CreateFileW.restype = ctypes.c_void_p
    k32.CreateFileW.argtypes = [ctypes.c_wchar_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p]
    os.makedirs(os.path.dirname(HFILE), exist_ok=True)
    h = k32.CreateFileW(os.path.join(os.path.dirname(HFILE), 'hosting.lock'), 0x40000000, 4, None, 1, 0x80 | 0x04000000, None)
    return lambda: k32.CloseHandle(ctypes.c_void_p(h))

# The engine calls RVExtensionVersion when it loads the DLL: the EEM.exe search warms its cache then,
# so the first app.find (preStart, init3DEN) no longer pays GetFileVersionInfo on the game thread
# (40 to 280 ms measured on a cold exe with the old DLL).
# 3 s, as preStart waits before its app.find. The copy was written a moment ago, so the first look at it
# is slow (antivirus, version resource): exactly the cost the warm-up thread takes off the game thread.
vbuf = ctypes.create_string_buffer(64); dll.RVExtensionVersion(vbuf, 32)
time.sleep(3.0)
def hwrite(d):
    os.makedirs(os.path.dirname(HFILE), exist_ok=True)
    base = {'v': 1, 'owner': '', 'pid': 0, 'server': {'state': 'stopped', 'port': 0, 'lanAddrs': [], 'tokenFile': ''},
            'tunnel': {'state': 'stopped', 'url': '', 'error': ''}, 'shared': {'url': ''}, 'mode': '', 'session': {'id': '', 'code': '', 'title': ''}, 'updatedAt': 0}
    for k, v in d.items():
        if isinstance(v, dict): base[k].update(v)
        else: base[k] = v
    open(HFILE, 'w').write(json.dumps(base))
def dead_pid():
    p = subprocess.Popen(['cmd', '/c', 'exit 0']); p.wait(); return p.pid

try:
    if fake:
        r, ms = timed('app.find')
        check('app.find after the load warm-up: answered from the cache within a frame', r == 'app' and ms < FRAME_MS, '%s %.1f ms' % (r, ms))
    else:
        skip('app.find warm-up', 'no MSVC: no exe to stand in for the bundled app')
    # --- empty, mode, session ---
    h = hread()
    check('hosting.read with no file: nothing owned', h['owner'] == '' and h['server']['state'] == 'stopped', h)
    check('hosting.invite with nothing running is empty', call('hosting.invite') == '', call('hosting.invite'))
    check('hosting.mode refuses an unknown mode', call('hosting.mode', 'cloud', '') == 'error:bad-mode')
    check('hosting.mode refuses credentials in the shared url', call('hosting.mode', 'shared', 'wss://u:p@eem.example.org') == 'error:bad-url')
    check('hosting.mode refuses http://', call('hosting.mode', 'shared', 'http://eem.example.org') == 'error:bad-url')
    check('hosting.mode shared + url', call('hosting.mode', 'shared', 'wss://eem.example.org:8443/') == 'ok')
    h = hfile_when(lambda h: h.get('mode') == 'shared')
    check('hosting.json written: mode and shared url (trailing / dropped)', h['mode'] == 'shared' and h['shared']['url'] == 'wss://eem.example.org:8443', h)
    check('hosting.session refuses a path as id', call('hosting.session', '../x', 'AB12', 't') == 'error:bad-arg')
    check('hosting.session ok', call('hosting.session', 'sess_1', 'AB12', 'Op Night') == 'ok')
    hfile_when(lambda h: h['session']['id'] == 'sess_1')
    time.sleep(0.2)
    check('no tmp file left next to hosting.json', not [f for f in os.listdir(os.path.dirname(HFILE)) if f.endswith('.tmp') or f == 'hosting.lock'], os.listdir(os.path.dirname(HFILE)))

    # --- the app holds hosting.lock: the game thread does not wait for it ---
    # Old DLL: 1.56 s for every write while the lock was held (50 tries 20 ms apart, then written anyway).
    release = hold_lock()
    r, ms = timed('hosting.mode', 'lan', '')
    check('hosting.mode with the lock held: ok within a frame', r == 'ok' and ms < FRAME_MS, '%s %.1f ms' % (r, ms))
    check('hosting.read shows the new mode at once (read your own writes)', hread()['mode'] == 'lan', hread())
    check('hosting.json is not written behind the lock', json.load(open(HFILE))['mode'] == 'shared', json.load(open(HFILE))['mode'])
    release()
    check('hosting.json gets the mode once the lock is free', hfile_when(lambda h: h['mode'] == 'lan').get('mode') == 'lan', '')
    check('the app fields survive the deferred write', json.load(open(HFILE))['session']['id'] == 'sess_1', json.load(open(HFILE))['session'])

    # --- stale owner ---
    hwrite({'owner': 'app', 'pid': dead_pid(), 'server': {'state': 'running', 'port': free_port(), 'lanAddrs': ['10.0.0.9'], 'tokenFile': 'C:\\x\\admin.token'},
            'tunnel': {'state': 'up', 'url': 'wss://old-one.trycloudflare.com'}, 'session': {'id': 'keep_me', 'code': 'K1', 'title': 'Kept'}})
    h = hread()
    check('stale owner (dead pid) reads as nothing running', h['owner'] == '' and h['server']['state'] == 'stopped' and h['tunnel']['state'] == 'stopped', h)
    check('stale owner: the session fields are kept', h['session']['id'] == 'keep_me', h)
    check('stale owner: tunnel.status stopped', call('tunnel.status') == 'stopped|||', call('tunnel.status'))
    check('tunnel.start with no server: error:no-server', call('tunnel.start') == 'error:no-server', call('tunnel.start'))

    # --- attach to the app's server ---
    hs, hp = health_server()
    tokdir = os.path.join(tmp, 'appdata'); os.makedirs(tokdir)
    tokfile = os.path.join(tokdir, 'admin.token'); open(tokfile, 'w').write('tok_abcdefghijkl\n')
    hwrite({'owner': 'app', 'pid': os.getpid(), 'server': {'state': 'running', 'port': hp, 'lanAddrs': ['192.168.50.7', '999.1.1.1', 'x'], 'tokenFile': tokfile},
            'tunnel': {'state': 'stopped'}, 'shared': {'url': 'wss://eem.example.org:8443'}})
    r = call('server.start', '8090')
    check('server.start attaches to the app server (nothing started)', r == 'attached|%d|%d|app' % (hp, os.getpid()), r)
    st = call('server.status')
    check('server.status: running on the app port, attached:app', st == 'running|%d|%d|healthy|attached:app' % (hp, os.getpid()), st)
    # server.token is refused to the game (anything that can call the extension, mission code at preview
    # included, could read the admin token); only the test hook EEM_EXT_TEST=1 reads it.
    check('server.token: refused without the test hook', call('server.token') == 'error:refused', '(not printed)')
    setenv('EEM_EXT_TEST', '1')
    check('server.token: the token from the owner file', call('server.token') == 'tok_abcdefghijkl', '(not printed)')
    setenv('EEM_EXT_TEST', None)
    inv = call('hosting.invite').split('|')
    check('invite: shared then LAN; invalid addresses dropped', inv == ['wss://eem.example.org:8443', 'ws://192.168.50.7:%d' % hp], inv)
    check('tunnel.start on the app server: error:not-owner|app', call('tunnel.start') == 'error:not-owner|app', call('tunnel.start'))
    hwrite({'owner': 'app', 'pid': os.getpid(), 'server': {'state': 'running', 'port': hp, 'lanAddrs': ['192.168.50.7'], 'tokenFile': tokfile},
            'tunnel': {'state': 'up', 'url': 'wss://abc-def-ghi.trycloudflare.com'}})
    check('tunnel.status shows the app tunnel', call('tunnel.status') == 'up|wss://abc-def-ghi.trycloudflare.com|app|', call('tunnel.status'))
    check('tunnel.start with the app tunnel up: attached', call('tunnel.start') == 'attached|wss://abc-def-ghi.trycloudflare.com|app', call('tunnel.start'))
    check('tunnel.stop never stops the app tunnel', call('tunnel.stop') == 'error:not-owner|app', call('tunnel.stop'))
    check('invite: the tunnel first', call('hosting.invite').split('|')[0] == 'wss://abc-def-ghi.trycloudflare.com', call('hosting.invite'))
    hwrite({'owner': 'app', 'pid': os.getpid(), 'server': {'state': 'running', 'port': hp, 'tokenFile': tokfile}, 'tunnel': {'state': 'up', 'url': 'wss://evil.example.com'}})
    check('a tunnel url that is not *.trycloudflare.com is dropped', hread()['tunnel']['url'] == '', hread()['tunnel'])
    r = call('server.stop')
    check('server.stop on the app server: refused, error:not-owner|app', r == 'error:not-owner|app', r)
    check('server.stop on the app server: still attached (the game keeps using it)', call('server.status').endswith('|attached:app'), call('server.status'))
    check('the app server is untouched', json.load(open(HFILE))['owner'] == 'app', '')

    # --- "adminToken":"@local" on the socket to that server: filled only into a listing frame whose
    # OWN (top-level) kind is ui.query/session.list and whose OWN adminToken is the placeholder.
    # Taking the first "kind" anywhere would let a nested {"kind":"ui.query"} put the admin token
    # into a session.join, where it opens admin overrides. The token is never printed.
    TOK = 'tok_abcdefghijkl'
    hwrite({'owner': 'app', 'pid': os.getpid(), 'server': {'state': 'running', 'port': hp, 'tokenFile': tokfile}, 'tunnel': {'state': 'stopped'}})
    call('server.start', '8090')
    call('connect', 'ws://127.0.0.1:%d' % hp, '', 'client1', 'Tester'); time.sleep(1.5)
    def sent(frame):
        return call('send', '"' + frame.replace('"', '""') + '"')
    def got(tag):
        for _ in range(30):
            m = [json.loads(f) for f in WS_GOT if tag in f]
            if m: return m
            time.sleep(0.1)
        return []
    sent('{"v":1,"kind":"ui.query","view":"sessions","reqId":"t_list","adminToken":"@local"}')
    m = got('t_list')
    check('@local: a top-level ui.query on the own server gets the admin token (control)', len(m) == 1 and m[0].get('adminToken') == TOK, '(not printed) n=%d' % len(m))
    sent('{"v":1,"x":{"kind":"ui.query"},"kind":"session.join","sessionId":"t_join","adminToken":"@local"}')
    m = got('t_join')
    check('@local: a session.join with a nested "kind":"ui.query" reaches the server with adminToken ""', len(m) == 1 and m[0].get('adminToken') == '' and TOK not in WS_GOT[-1], '(not printed) n=%d' % len(m))
    sent('{"v":1,"kind":"ui.query","reqId":"t_nest","x":{"adminToken":"@local"}}')
    m = got('t_nest')
    check('@local: a nested placeholder is not the frame\'s adminToken: ""', len(m) == 1 and m[0]['x'].get('adminToken') == '' and 'adminToken' not in m[0], '(not printed) n=%d' % len(m))
    r = sent('{"v":1,"kind":"ui.query","reqId":"t_twice","adminToken":"@local","x":{"adminToken":"@local"}}')
    time.sleep(1.0)
    check('@local twice: refused, nothing reaches the server', r == 'refused' and not any('t_twice' in f for f in WS_GOT), r)
    check('@local: the admin token went out exactly once (the control)', sum(TOK in f for f in WS_GOT) == 1, '(not printed)')
    call('disconnect'); time.sleep(0.3)

    # --- an unrecorded EEM on the port ---
    os.remove(HFILE)
    r = call('server.start', str(hp))
    check('unrecorded EEM answering on the port: attached as other', r == 'attached|%d|0|other' % hp, r)
    check('server.status attached:other', call('server.status').endswith('|attached:other'), call('server.status'))
    check('server.stop detaches from it (not-running)', call('server.stop') == 'not-running', '')
    hs.shutdown()

    if not fake:
        skip('foreign process on the port -> next port; tunnel with a fake cloudflared', 'no MSVC with cl.exe found to build the fake')
    else:
        # --- our server runs but does not listen yet: the status polls stay inside a frame ---
        # Old DLL: each loopback probe of a closed port waited its full 250 ms (Windows retries the SYN),
        # on every 1 Hz poll of the dock, and once more in every server.start (the free-port check).
        setenv('EEM_FAKE_SILENT', '1')   # the child inherits it and sleeps instead of listening
        # Run the new exe once first: the antivirus scan of a never-run exe (about 250 ms here) is not
        # what this case measures.
        warm = subprocess.Popen([os.path.join(mod, 'bin', 'eem-server.exe')]); time.sleep(0.3); warm.kill(); warm.wait()
        # The server the game starts is told a cloudflared tunnel may sit in front (EEM_TUNNEL=cloudflared):
        # the game opens its tunnel later, and the server reads the variable once at start, so it is set at
        # spawn, exactly once; an EEM_TUNNEL the game itself inherited is not passed on.
        # (set after the warm run above, which inherits this script's own environment)
        envout = os.path.join(tmp, 'server-env.txt')
        if os.path.exists(envout): os.remove(envout)
        setenv('EEM_FAKE_ENVOUT', envout)
        setenv('EEM_TUNNEL', 'inherited-value')
        r, ms = timed('server.start', str(free_port()))
        setenv('EEM_FAKE_SILENT', None)
        setenv('EEM_TUNNEL', None)
        check('server.start answers starting', r.startswith('starting|'), r)
        t_env = time.time()
        while time.time() - t_env < 5 and not (os.path.exists(envout) and open(envout).read().endswith('end\n')): time.sleep(0.1)
        got_env = open(envout).read().split() if os.path.exists(envout) else []
        setenv('EEM_FAKE_ENVOUT', None)
        check('the started server gets EEM_TUNNEL=cloudflared, once, the inherited value stripped', got_env == ['EEM_TUNNEL=cloudflared', 'end'], got_env)
        # Its time is printed, not checked: CreateProcess (and the antivirus look at the exe) dominates and
        # varies with the PC. The probe it does not wait on is checked through the status polls below.
        print('INFO server.start took %.1f ms (old DLL: about 300, 250 of them the closed-port probe)' % ms)
        for fn in ('server.status', 'hosting.read', 'hosting.invite', 'tunnel.status'):
            # best of 3: one slow read of a file the antivirus is scanning is not the probe (that was every call)
            best = min(timed(fn)[1] for _ in range(3))
            check(fn + ' while our server does not listen: within a frame', best < FRAME_MS, '%.1f ms' % best)
        check('server.status says starting', call('server.status').endswith('|starting'), call('server.status'))
        r = call('server.stop')
        check('server.stop answers stopping', r.startswith('stopping|'), r)
        check('then status reaches stopped', status_when('server.status', lambda s: s.startswith('stopped|')).startswith('stopped|'), call('server.status'))
        hfile_when(lambda h: h['owner'] == '')

        # --- a foreign (non-EEM) process holds the asked port ---
        p0 = free_port()
        while not bindable(p0 + 1): p0 = free_port()
        foreign = socket.socket(); foreign.bind(('127.0.0.1', p0)); foreign.listen(4)   # accepts, never answers HTTP
        expect = next(p for p in range(p0 + 1, p0 + 11) if bindable(p))
        posts = os.path.join(tmp, 'posts.txt')
        setenv('EEM_FAKE_POSTS', posts)
        r = call('server.start', str(p0))
        setenv('EEM_FAKE_POSTS', None)
        def told(n):   # what the server was told of its tunnel, once it was told n times
            t = time.time()
            while time.time() - t < 5 and (not os.path.exists(posts) or open(posts).read().count('\n') < n): time.sleep(0.05)
            return [l.split(' ', 2) for l in (open(posts).read().splitlines() if os.path.exists(posts) else [])]
        check('foreign process on the port: the next free port is used and returned', r.startswith('starting|%d|' % expect), r)
        h = hfile_when(lambda h: h['owner'] == 'game')
        check('hosting.json: owner game = this pid, the real port, starting', h['owner'] == 'game' and h['pid'] == os.getpid() and h['server']['port'] == expect and h['server']['state'] == 'starting', h)
        check('hosting.json: token FILE only', h['server']['tokenFile'].endswith('\\local-server.token') and 'token' not in json.dumps({k: v for k, v in h['server'].items() if k != 'tokenFile'}), h['server'])
        st = ''
        for _ in range(40):
            st = call('server.status')
            if st.endswith('|healthy'): break
            time.sleep(0.25)
        check('own server healthy', st == 'running|%d|%s|healthy' % (expect, r.split('|')[2]), st)
        check('hosting.json flips to running', hfile_when(lambda h: h['server']['state'] == 'running')['server']['state'] == 'running', json.load(open(HFILE))['server'])
        check('server.start again: already', call('server.start', str(p0)).startswith('already|%d|' % expect), '')
        # The app reads the same file: app-native/src/core/hosting.rs sanitize() and its unit tests cover that side
        # (the check that ran the retired launcher/src/hosting.ts on this very file went with it).
        foreign.close()

        # --- tunnel: pin checks, then a fake cloudflared ---
        cf = os.path.join(tmp, 'cf'); os.makedirs(cf)
        setenv('EEM_TUNNEL_TEST_DIR', cf)
        check('tunnel.start with no pin: error:no-pin', call('tunnel.start') == 'error:no-pin', call('tunnel.start'))
        sha = hashlib.sha256(open(fake, 'rb').read()).hexdigest()
        open(os.path.join(cf, 'cloudflared.json'), 'w').write(json.dumps({'version': 'test', 'url': 'https://github.com/cloudflare/cloudflared/releases/download/x/cloudflared-windows-amd64.exe', 'sha256': sha}))
        check('tunnel.start with no program: error:not-installed', call('tunnel.start') == 'error:not-installed', call('tunnel.start'))
        check('hosting.json carries the error code for the app', hfile_when(lambda h: h['tunnel']['error'] == 'not-installed')['tunnel'] == {'state': 'failed', 'url': '', 'error': 'not-installed'}, json.load(open(HFILE))['tunnel'])
        open(os.path.join(cf, 'cloudflared.exe'), 'wb').write(b'MZ not the pinned program')
        r = call('tunnel.start')
        check('tunnel.start on an unknown file: starting, hashed off the game thread', r == 'starting|%d' % expect, r)
        st = ''
        for _ in range(40):
            st = call('tunnel.status')
            if not st.startswith('starting|'): break
            time.sleep(0.25)
        check('a wrong hash fails in tunnel.status (not run)', st == 'failed||game|hash-mismatch', st)
        check('hosting.json carries hash-mismatch', hfile_when(lambda h: h['tunnel']['error'] == 'hash-mismatch')['tunnel'] == {'state': 'failed', 'url': '', 'error': 'hash-mismatch'}, json.load(open(HFILE))['tunnel'])
        cache = os.path.join(la, 'EEM', 'cloudflared.sha256.json')
        c = json.load(open(cache, encoding='utf-8-sig'))
        e = c.get('entries', [])
        bad_sha = hashlib.sha256(b'MZ not the pinned program').hexdigest()
        check('hash cache written: v1, path, size, integer mtime, sha256, no verdict',
              c.get('v') == 1 and len(e) == 1 and e[0].get('sha256') == bad_sha and e[0].get('size') == 25
              and isinstance(e[0].get('mtimeMs'), int) and e[0].get('path', '').lower().endswith('cloudflared.exe')
              and set(e[0].keys()) == {'path', 'size', 'mtimeMs', 'sha256'}, c)
        check('no tmp file left beside the cache', not [f for f in os.listdir(os.path.dirname(cache)) if 'cloudflared.sha256' in f and f != 'cloudflared.sha256.json'], os.listdir(os.path.dirname(cache)))
        r = call('tunnel.start')
        check('same file again: the cached hash answers at once, error:hash-mismatch', r == 'error:hash-mismatch', r)
        shutil.copy(fake, os.path.join(cf, 'cloudflared.exe'))
        r = call('tunnel.start')
        check('tunnel.start: starting on the server port', r == 'starting|%d' % expect, r)
        st = ''
        for _ in range(40):
            st = call('tunnel.status')
            if st.startswith('up|'): break
            time.sleep(0.25)
        check('tunnel.status up with the wss url', st == 'up|wss://fake-quick-tunnel.trycloudflare.com|game|', st)
        check('the server is told the tunnel is its address, with the owner key',
              [(a, k, json.loads(b)) for a, k, b in told(1)] == [('/admin/api/address', 'key', {'slot': 'tunnel', 'url': 'wss://fake-quick-tunnel.trycloudflare.com'})], told(1))
        check('invite: tunnel first', call('hosting.invite').split('|')[0] == 'wss://fake-quick-tunnel.trycloudflare.com', call('hosting.invite'))
        check('hosting.json tunnel up', hfile_when(lambda h: h['tunnel']['state'] == 'up')['tunnel'] == {'state': 'up', 'url': 'wss://fake-quick-tunnel.trycloudflare.com', 'error': ''}, json.load(open(HFILE))['tunnel'])
        check('tunnel.start again: already', call('tunnel.start') == 'already|wss://fake-quick-tunnel.trycloudflare.com', '')
        logs = ''.join(open(f, errors='replace').read() for f in glob.glob(os.path.join(la, '**', '*.log'), recursive=True))
        check('the tunnel url is not in the logs', 'fake-quick-tunnel' not in logs, '')
        # tunnel.stop with the app holding hosting.lock: old DLL 1.57 s (the write waited for the lock).
        release = hold_lock()
        r, ms = timed('tunnel.stop')
        # 100 ms: what is checked is that it does not wait for the lock (1.57 s measured when it did); the
        # cloudflared teardown itself (TerminateProcess, then waiting for the exit) is a few ms, more on a busy PC.
        check('tunnel.stop with the lock held: does not wait for the lock', r == 'stopped' and ms < 100, '%s %.1f ms' % (r, ms))
        check('told again when the tunnel was already up (the server may be a new one), and that it is not any more once stopped', [json.loads(b)['url'] for _, _, b in told(3)] == ['wss://fake-quick-tunnel.trycloudflare.com'] * 2 + [''], told(3))
        check('tunnel.status after stop', call('tunnel.status') == 'stopped|||', call('tunnel.status'))
        release()
        check('hosting.json tunnel stopped once the lock is free', hfile_when(lambda h: h['tunnel']['state'] == 'stopped')['tunnel']['state'] == 'stopped', json.load(open(HFILE))['tunnel'])
        check('tunnel.start then server.stop: both gone', call('tunnel.start').startswith('starting|'), '')
        status_when('tunnel.status', lambda s: s.startswith('up|'))
        # server.stop with the lock held: waiting there cost 1.56 s on the game thread (0.35 s more when
        # joined to its own server: the session.leave drain), so the hosting thread stops it.
        release = hold_lock()
        r, ms = timed('server.stop')
        check('server.stop with the lock held: answers stopping within a frame', r.startswith('stopping|%d|' % expect) and ms < FRAME_MS, '%s %.1f ms' % (r, ms))
        worst = 0.0
        for fn in ('server.status', 'tunnel.status', 'hosting.read', 'hosting.invite'):
            worst = max(worst, max(timed(fn)[1] for _ in range(3)))
        # 100 ms, not a frame: this guards against a poll waiting on the stop (a mutex held across the 1.5 s
        # lock wait would show here as 1500 ms), not against one slow file read on a busy PC.
        check('the status polls do not wait for the stop', worst < 100, '%.1f ms' % worst)
        check('server.status says stopping while the file cannot be written', call('server.status').startswith('stopping|%d|' % expect), call('server.status'))
        check('server.start during the stop is refused', call('server.start', str(p0)) == 'error:stopping', '')
        release()
        st = status_when('server.status', lambda s: s.startswith('stopped|'))
        check('server.status reaches stopped', st == 'stopped|0|0|no', st)
        h = json.load(open(HFILE))
        check('hosting.json cleared before stopped is said', h['owner'] == '' and h['pid'] == 0 and h['server']['state'] == 'stopped' and h['tunnel']['state'] == 'stopped', h)
        check('tunnel.status after server.stop', call('tunnel.status') == 'stopped|||', call('tunnel.status'))
        check('server.stop again: not-running', call('server.stop') == 'not-running', '')
finally:
    setenv('EEM_TUNNEL_TEST_DIR', None)
    setenv('LOCALAPPDATA', la_prev)

print('RESULT', 'OK' if ok else 'FAILED')
sys.exit(0 if ok else 1)
