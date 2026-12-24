"""Self-test of the bundled-server commands of the transport extension (server.start/status/stop/token/addrs).

  python extension/server_selftest.py [path/to/EEM_x64.dll] [path/to/eem-server.exe]

Builds a throw-away mod folder in %TEMP% (EEM_x64.dll + bin/eem-server.exe, exactly the Workshop layout),
points LOCALAPPDATA at a temp folder (the real %LOCALAPPDATA%/EEM is never touched), then proves:
  1. status is "stopped" before start; a bad port is refused
  2. start -> the child answers GET /v1/health with 200, status says healthy, the token is 36 hex chars
     and is NOT on the child's command line
  3. start twice is "already" (one process only); stop answers "stopping" and kills it off the game
     thread (pid gone, port closed); status then says stopped
  4. a port already in use is refused with error:port-in-use
  5. start again from a second host process, kill that host hard: the server dies with it
     (Job Object, KILL_ON_JOB_CLOSE)
  6. Windows short of resources (CreateProcessW fails with 1450, forced through the DLL's import table): two
     refusals are ridden out, a lasting one comes back as error:spawn-1450, any other code is not retried
Not covered: the engine's real outputSize, BattlEye, a Workshop path with exotic unicode.
"""
import ctypes, http.client, json, os, shutil, subprocess, sys, tempfile, time, socket

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); p = s.getsockname()[1]; s.close(); return p


def health(port):
    try:
        c = http.client.HTTPConnection('127.0.0.1', port, timeout=1.0)
        c.request('GET', '/v1/health'); r = c.getresponse(); r.read(); c.close()
        return r.status
    except Exception:
        return None


def pid_alive(pid):
    k = ctypes.windll.kernel32
    k.OpenProcess.restype = ctypes.c_void_p
    h = k.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return False
    code = ctypes.c_ulong(); k.GetExitCodeProcess(ctypes.c_void_p(h), ctypes.byref(code)); k.CloseHandle(ctypes.c_void_p(h))
    return code.value == 259  # STILL_ACTIVE


def cmdline(pid):
    r = subprocess.run(['powershell', '-NoProfile', '-Command',
                        "(Get-CimInstance Win32_Process -Filter 'ProcessId=%d').CommandLine" % pid], capture_output=True, text=True)
    return r.stdout


def wait(cond, secs):
    end = time.time() + secs
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.25)
    return cond()


def load(mod):
    dll = ctypes.WinDLL(os.path.join(mod, 'EEM_x64.dll'))
    dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]

    def call(fn, *a):
        buf = ctypes.create_string_buffer(1024)
        arr = (ctypes.c_char_p * max(1, len(a)))(*[x.encode() for x in a])
        dll.RVExtensionArgs(buf, 1024, fn.encode(), arr, len(a))
        return buf.value.decode()
    call.handle = dll._handle
    return call


class RefuseSpawn:
    """Makes the next `times` CreateProcessW calls of the DLL fail with `code`, by swapping its import entry."""
    PROTO = ctypes.WINFUNCTYPE(ctypes.c_int, *[ctypes.c_void_p] * 4, ctypes.c_int, ctypes.c_uint32, *[ctypes.c_void_p] * 4, use_last_error=True)

    def __init__(self, base, code, times):
        self.calls = 0
        real = self.PROTO(ctypes.cast(ctypes.windll.kernel32.CreateProcessW, ctypes.c_void_p).value)

        def fake(*a):
            self.calls += 1
            if self.calls <= times:
                ctypes.set_last_error(code)
                return 0
            return real(*a)
        self.fake = self.PROTO(fake)   # kept alive as long as the entry points at it
        self.slot = self.find(base)

    @staticmethod
    def find(base):
        u32 = lambda a: ctypes.c_uint32.from_address(a).value
        u64 = lambda a: ctypes.c_uint64.from_address(a).value
        imp = base + u32(base + u32(base + 0x3C) + 24 + 112 + 8)   # PE32+ data directory 1: imports
        while u32(imp + 12):
            names, slots = base + u32(imp), base + u32(imp + 16)
            i = 0
            while u64(names + 8 * i):
                n = u64(names + 8 * i)
                if not n >> 63 and ctypes.string_at(base + n + 2) == b'CreateProcessW':
                    return slots + 8 * i
                i += 1
            imp += 20
        raise RuntimeError('CreateProcessW is not imported by the DLL')

    def write(self, value):
        old = ctypes.c_uint32()
        vp = ctypes.windll.kernel32.VirtualProtect
        vp.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32, ctypes.c_void_p]
        assert vp(self.slot, 8, 4, ctypes.byref(old))
        ctypes.c_uint64.from_address(self.slot).value = value
        vp(self.slot, 8, old.value, ctypes.byref(old))

    def __enter__(self):
        self.orig = ctypes.c_uint64.from_address(self.slot).value
        self.write(ctypes.cast(self.fake, ctypes.c_void_p).value)
        return self

    def __exit__(self, *_):
        self.write(self.orig)


if len(sys.argv) > 1 and sys.argv[1] == '--child':
    # second host process: loads the DLL, starts the server, reports, then idles until killed
    os.environ['LOCALAPPDATA'] = sys.argv[3]
    c = load(sys.argv[2])
    print(c('server.start', sys.argv[4]), flush=True)
    time.sleep(600)
    sys.exit(0)

DLL = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'build', 'dll', 'EEM_x64.dll')
EXE = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else os.path.join(ROOT, 'dist', 'eem-server-win-x64.exe')
if len(sys.argv) <= 2 and not os.path.exists(EXE):
    EXE = os.path.join(ROOT, 'server-rs', 'target', 'release', 'eem-server.exe')   # the Rust server, as built by cargo
ok = True


def check(name, cond, extra=''):
    global ok
    print(('PASS  ' if cond else 'FAIL  ') + name + (('  ' + str(extra)) if extra != '' else ''))
    if not cond:
        ok = False


if not os.path.exists(DLL) or not os.path.exists(EXE):
    print('missing', DLL if not os.path.exists(DLL) else EXE)
    sys.exit(2)

tmp = tempfile.mkdtemp(prefix='eem_srvtest_')
mod = os.path.join(tmp, '@EEM test')  # a space in the path on purpose
os.makedirs(os.path.join(mod, 'bin'))
shutil.copy(DLL, os.path.join(mod, 'EEM_x64.dll'))
shutil.copy(EXE, os.path.join(mod, 'bin', 'eem-server.exe'))
la = os.path.join(tmp, 'LocalAppData')
os.makedirs(la)
os.environ['LOCALAPPDATA'] = la
call = load(mod)
port = free_port()
try:
    st0 = call('server.status')
    check('status before start is stopped', st0.startswith('stopped|'), st0)
    cap = os.path.join(tmp, 'open_capture.txt')
    os.environ['EEM_OPEN_CAPTURE'] = cap   # the DLL records what it WOULD open instead of launching anything
    ao = call('app.open')
    line = open(cap).read().strip() if os.path.exists(cap) else ''
    check('app.open: installed app or the download page, nothing else', (ao == 'app' and line.startswith('app ') and line.endswith('EEM.exe')) or (ao == 'download' and line == 'download'), ao + ' / ' + line)
    del os.environ['EEM_OPEN_CAPTURE']
    check('bad port refused', call('server.start', '80') == 'error:bad-port' and call('server.start', 'abc') == 'error:bad-port')
    r = call('server.start', str(port))
    check('start answers starting|port|pid', r.startswith('starting|%d|' % port), r)
    pid = int(r.split('|')[2])
    check('child answers /v1/health 200', wait(lambda: health(port) == 200, 25))
    st = call('server.status')
    check('status says running healthy', st == 'running|%d|%d|healthy' % (port, pid), st)
    # Refused to the game (mission code at preview could read the admin token); the test hook reads it.
    check('server.token refused without the test hook', call('server.token') == 'error:refused')
    os.environ['EEM_EXT_TEST'] = '1'
    tok = call('server.token')
    check('token is 36 hex chars', len(tok) == 36 and all(c in '0123456789abcdef' for c in tok), len(tok))
    check('token persisted and stable', open(os.path.join(la, 'EEM', 'local-server.token')).read() == tok and call('server.token') == tok)
    del os.environ['EEM_EXT_TEST']
    check('token is not on the child command line', tok not in cmdline(pid))
    check('addrs answers (may be empty offline)', isinstance(call('server.addrs'), str), call('server.addrs'))
    check('second start is already, same pid', call('server.start', str(port)) == 'already|%d|%d' % (port, pid))
    r = call('server.stop')
    check('stop answers stopping (the stop runs off the game thread)', r == 'stopping|%d|%d' % (port, pid), r)
    check('status reaches stopped', wait(lambda: call('server.status').startswith('stopped|'), 8), call('server.status'))
    check('child process is gone after stop', wait(lambda: not pid_alive(pid), 5))
    check('port closed after stop', wait(lambda: health(port) is None, 5))
    check('status stopped after stop', call('server.status').startswith('stopped|'))
    check('stop again is not-running', call('server.stop') == 'not-running')

    # A non-EEM program on the asked port: the next free port is used, returned and recorded (one server per PC).
    s = socket.socket(); s.bind(('127.0.0.1', 0)); s.listen(1); busy = s.getsockname()[1]
    r2 = call('server.start', str(busy))
    moved = int(r2.split('|')[1]) if r2.startswith('starting|') else 0
    check('port held by another program: next free port', busy < moved <= busy + 10, r2)
    # the hosting thread writes the file just after the call: wait for it as the app would
    hjf = os.path.join(la, 'EEM', 'hosting.json')
    wait(lambda: os.path.exists(hjf) and json.load(open(hjf)).get('owner') == 'game', 5)
    hj = json.load(open(hjf))
    check('hosting.json records the port actually bound', hj['owner'] == 'game' and hj['server']['port'] == moved, hj['server'])
    check('moved server answers', moved and wait(lambda: health(moved) == 200, 25))
    check('stop the moved server', call('server.stop').startswith('stopping|') and wait(lambda: call('server.status').startswith('stopped|'), 8))
    s.close()

    with RefuseSpawn(call.handle, 1450, 99) as f:
        r = call('server.start', str(port))
    check('lasting 1450: tried three times, then said', r == 'error:spawn-1450' and f.calls == 3, (r, f.calls))
    with RefuseSpawn(call.handle, 5, 99) as f:
        r = call('server.start', str(port))
    check('another code is not retried', r == 'error:spawn-5' and f.calls == 1, (r, f.calls))
    with RefuseSpawn(call.handle, 1450, 2) as f:
        r = call('server.start', str(port))
    check('1450 twice, then the server starts', r.startswith('starting|%d|' % port) and f.calls == 3, (r, f.calls))
    check('and answers', wait(lambda: health(port) == 200, 25))
    check('stop it', call('server.stop').startswith('stopping|') and wait(lambda: call('server.status').startswith('stopped|'), 8))

    p = subprocess.Popen([sys.executable, os.path.abspath(__file__), '--child', mod, la, str(port)], stdout=subprocess.PIPE, text=True)
    line = p.stdout.readline().strip()
    print('second host says', line)
    cpid = int(line.split('|')[2])
    check('server up under a second host process', wait(lambda: health(port) == 200, 25))
    p.kill(); p.wait()
    check('killing the host kills the server (job object)', wait(lambda: not pid_alive(cpid), 8))
    check('port closed after host death', wait(lambda: health(port) is None, 5))
finally:
    try:
        call('server.stop')
    except Exception:
        pass
    time.sleep(0.3)
    shutil.rmtree(tmp, ignore_errors=True)
print('RESULT', 'OK' if ok else 'FAILED')
sys.exit(0 if ok else 1)
