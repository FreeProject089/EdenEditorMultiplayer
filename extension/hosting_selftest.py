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
int main(int argc, char **argv) {
    int i, port = 0;
    if (argc > 1 && strcmp(argv[1], "tunnel") == 0) {          /* fake cloudflared */
        fprintf(stderr, "INF Requesting new quick Tunnel on trycloudflare.com...\n");
        fprintf(stderr, "INF |  https://fake-quick-tunnel.trycloudflare.com                    |\n");
        fflush(stderr);
        Sleep(600000);
        return 0;
    }
    for (i = 1; i + 1 < argc; i++) if (strcmp(argv[i], "--port") == 0) port = atoi(argv[i + 1]);
    {                                                          /* fake eem-server: 200 to everything */
        WSADATA w; SOCKET s, c; struct sockaddr_in a; char b[512];
        const char *r = "HTTP/1.0 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
        WSAStartup(MAKEWORD(2, 2), &w);
        s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        memset(&a, 0, sizeof(a)); a.sin_family = AF_INET; a.sin_port = htons((u_short)port); a.sin_addr.s_addr = htonl(INADDR_ANY);
        if (bind(s, (struct sockaddr *)&a, sizeof(a)) != 0 || listen(s, 16) != 0) return 3;
        for (;;) { c = accept(s, NULL, NULL); if (c == INVALID_SOCKET) continue; recv(c, b, sizeof(b), 0); send(c, r, (int)strlen(r), 0); closesocket(c); }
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

class Health(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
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
if fake: shutil.copy(fake, os.path.join(mod, 'bin', 'eem-server.exe'))
la_prev = os.environ.get('LOCALAPPDATA')
setenv('LOCALAPPDATA', la)
setenv('EEM_TUNNEL_TEST_DIR', os.path.join(tmp, 'cf-none'))   # never the user's real cloudflared
HFILE = os.path.join(la, 'EEM', 'hosting.json')

dll = ctypes.WinDLL(os.path.join(mod, 'EEM_x64.dll'))
dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
dll.RVExtensionArgs.restype = ctypes.c_int
def call(fn, *args):
    buf = ctypes.create_string_buffer(10240)
    arr = (ctypes.c_char_p * max(1, len(args)))(*[a.encode('utf-8') for a in args])
    dll.RVExtensionArgs(buf, 10240, fn.encode(), arr, len(args))
    return buf.value.decode('utf-8')
def hread(): return json.loads(call('hosting.read'))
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
    # --- empty, mode, session ---
    h = hread()
    check('hosting.read with no file: nothing owned', h['owner'] == '' and h['server']['state'] == 'stopped', h)
    check('hosting.invite with nothing running is empty', call('hosting.invite') == '', call('hosting.invite'))
    check('hosting.mode refuses an unknown mode', call('hosting.mode', 'cloud', '') == 'error:bad-mode')
    check('hosting.mode refuses credentials in the shared url', call('hosting.mode', 'shared', 'wss://u:p@eem.example.org') == 'error:bad-url')
    check('hosting.mode refuses http://', call('hosting.mode', 'shared', 'http://eem.example.org') == 'error:bad-url')
    check('hosting.mode shared + url', call('hosting.mode', 'shared', 'wss://eem.example.org:8443/') == 'ok')
    h = json.load(open(HFILE))
    check('hosting.json written: mode and shared url (trailing / dropped)', h['mode'] == 'shared' and h['shared']['url'] == 'wss://eem.example.org:8443', h)
    check('hosting.session refuses a path as id', call('hosting.session', '../x', 'AB12', 't') == 'error:bad-arg')
    check('hosting.session ok', call('hosting.session', 'sess_1', 'AB12', 'Op Night') == 'ok')
    check('no tmp file left next to hosting.json', not [f for f in os.listdir(os.path.dirname(HFILE)) if f.endswith('.tmp') or f == 'hosting.lock'], os.listdir(os.path.dirname(HFILE)))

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
    check('server.token: the token from the owner file', call('server.token') == 'tok_abcdefghijkl', '(not printed)')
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
    check('server.stop when attached: detaches, error:not-owner|app', r == 'error:not-owner|app', r)
    check('the app server is untouched', json.load(open(HFILE))['owner'] == 'app', '')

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
        # --- a foreign (non-EEM) process holds the asked port ---
        p0 = free_port()
        while not bindable(p0 + 1): p0 = free_port()
        foreign = socket.socket(); foreign.bind(('127.0.0.1', p0)); foreign.listen(4)   # accepts, never answers HTTP
        expect = next(p for p in range(p0 + 1, p0 + 11) if bindable(p))
        r = call('server.start', str(p0))
        check('foreign process on the port: the next free port is used and returned', r.startswith('starting|%d|' % expect), r)
        h = json.load(open(HFILE))
        check('hosting.json: owner game = this pid, the real port, starting', h['owner'] == 'game' and h['pid'] == os.getpid() and h['server']['port'] == expect and h['server']['state'] == 'starting', h)
        check('hosting.json: token FILE only', h['server']['tokenFile'].endswith('\\local-server.token') and 'token' not in json.dumps({k: v for k, v in h['server'].items() if k != 'tokenFile'}), h['server'])
        st = ''
        for _ in range(40):
            st = call('server.status')
            if st.endswith('|healthy'): break
            time.sleep(0.25)
        check('own server healthy', st == 'running|%d|%s|healthy' % (expect, r.split('|')[2]), st)
        check('hosting.json flips to running', json.load(open(HFILE))['server']['state'] == 'running', json.load(open(HFILE))['server'])
        check('server.start again: already', call('server.start', str(p0)).startswith('already|%d|' % expect), '')
        # the app reads the same file: launcher/src/hosting.ts sanitize keeps owner, port and state
        node = subprocess.run(['node', '-e', "const h=require(process.argv[1]);const s=h.sanitize(JSON.parse(require('fs').readFileSync(process.argv[2],'utf8')));process.stdout.write(s.owner+'|'+s.server.port+'|'+s.server.state+'|'+s.mode)",
                               os.path.join(ROOT, 'launcher', 'src', 'hosting.ts'), HFILE], capture_output=True, text=True, timeout=60)
        check('the app side (hosting.ts sanitize) reads the file the game wrote', node.stdout == 'game|%d|running|' % expect, node.stdout + node.stderr[-200:])
        foreign.close()

        # --- tunnel: pin checks, then a fake cloudflared ---
        cf = os.path.join(tmp, 'cf'); os.makedirs(cf)
        setenv('EEM_TUNNEL_TEST_DIR', cf)
        check('tunnel.start with no pin: error:no-pin', call('tunnel.start') == 'error:no-pin', call('tunnel.start'))
        sha = hashlib.sha256(open(fake, 'rb').read()).hexdigest()
        open(os.path.join(cf, 'cloudflared.json'), 'w').write(json.dumps({'version': 'test', 'url': 'https://github.com/cloudflare/cloudflared/releases/download/x/cloudflared-windows-amd64.exe', 'sha256': sha}))
        check('tunnel.start with no program: error:not-installed', call('tunnel.start') == 'error:not-installed', call('tunnel.start'))
        check('hosting.json carries the error code for the app', json.load(open(HFILE))['tunnel'] == {'state': 'failed', 'url': '', 'error': 'not-installed'}, json.load(open(HFILE))['tunnel'])
        open(os.path.join(cf, 'cloudflared.exe'), 'wb').write(b'MZ not the pinned program')
        check('tunnel.start with a wrong hash: error:hash-mismatch (not run)', call('tunnel.start') == 'error:hash-mismatch', call('tunnel.start'))
        shutil.copy(fake, os.path.join(cf, 'cloudflared.exe'))
        r = call('tunnel.start')
        check('tunnel.start: starting on the server port', r == 'starting|%d' % expect, r)
        st = ''
        for _ in range(40):
            st = call('tunnel.status')
            if st.startswith('up|'): break
            time.sleep(0.25)
        check('tunnel.status up with the wss url', st == 'up|wss://fake-quick-tunnel.trycloudflare.com|game|', st)
        check('invite: tunnel first', call('hosting.invite').split('|')[0] == 'wss://fake-quick-tunnel.trycloudflare.com', call('hosting.invite'))
        check('hosting.json tunnel up', json.load(open(HFILE))['tunnel'] == {'state': 'up', 'url': 'wss://fake-quick-tunnel.trycloudflare.com', 'error': ''}, json.load(open(HFILE))['tunnel'])
        check('tunnel.start again: already', call('tunnel.start') == 'already|wss://fake-quick-tunnel.trycloudflare.com', '')
        logs = ''.join(open(f, errors='replace').read() for f in glob.glob(os.path.join(la, '**', '*.log'), recursive=True))
        check('the tunnel url is not in the logs', 'fake-quick-tunnel' not in logs, '')
        check('tunnel.stop', call('tunnel.stop') == 'stopped', '')
        check('tunnel.status after stop', call('tunnel.status') == 'stopped|||', call('tunnel.status'))
        check('tunnel.start then server.stop: both gone', call('tunnel.start').startswith('starting|'), '')
        r = call('server.stop')
        check('server.stop on own server: ok', r == 'ok', r)
        h = json.load(open(HFILE))
        check('hosting.json cleared on stop', h['owner'] == '' and h['pid'] == 0 and h['server']['state'] == 'stopped' and h['tunnel']['state'] == 'stopped', h)
        check('tunnel.status after server.stop', call('tunnel.status') == 'stopped|||', call('tunnel.status'))
finally:
    setenv('EEM_TUNNEL_TEST_DIR', None)
    setenv('LOCALAPPDATA', la_prev)

print('RESULT', 'OK' if ok else 'FAILED')
sys.exit(0 if ok else 1)
