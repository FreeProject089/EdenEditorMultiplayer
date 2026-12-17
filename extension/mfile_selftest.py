import ctypes, socket, threading, hashlib, base64, struct, time, json, sys, os, subprocess, tempfile, shutil

# Out-of-engine self-test of the mission-file sync in the extension (Windows, 64-bit Python).
#   python extension/mfile_selftest.py [path\to\EEM_x64.dll]
# Starts the REAL server (the Rust eem-server, EEM_SERVER_BIN or server-rs/target/release) on a free port, loads the DLL through the same
# RVExtensionArgs entry point Arma uses (the "Bob" editor), and drives a scripted WebSocket peer (the
# "Alice" host). The mission folder lives in a temp "Documents" (EEM_DOCUMENTS test hook) and the index in
# a temp LOCALAPPDATA, so nothing of the user's is touched.
# Proves: path rules (every vector of tests/mfile_paths.json through mfile.check), bind refused without
# mission.sqm / for an unsaved mission / for a wrong name, cap spliced into the SQF join, upload of local
# files (never mission.sqm or *.bak), atomic remote write (no temp file left), backup of an unsynced local
# version before it is replaced, echo suppression (a received file is not sent back), local edit upload,
# remote delete moved to .eem-backup, conflict markers written and resolved, junction refused, a member (not
# the host) announcing the session's own name, the reference copy (mfile.reference/refinfo), url.workshop.
# NOT proven here: anything inside Arma (getMissionPath in Eden, the Eden save hook, the dock).
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..'))
DLL = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'build', 'dll', 'EEM_x64.dll')

TMP = tempfile.mkdtemp(prefix='eem-mf-')
DOCS = os.path.join(TMP, 'Documents')
LOCAL = os.path.join(TMP, 'Local')
OUTSIDE = os.path.join(TMP, 'outside')
os.makedirs(LOCAL); os.makedirs(OUTSIDE)
os.environ['EEM_DOCUMENTS'] = DOCS          # before the DLL reads it
os.environ['LOCALAPPDATA'] = LOCAL
MISSION = os.path.join(DOCS, 'Arma 3', 'missions', 'OpT.Altis')

fails = []
def check(name, cond, detail=''):
    print(('PASS ' if cond else 'FAIL ') + name + ' ' + str(detail)[:300])
    if not cond: fails.append(name)

def sha(b): return hashlib.sha256(b if isinstance(b, bytes) else b.encode()).hexdigest()
def wait(pred, secs=20, step=0.2):
    end = time.time() + secs
    while time.time() < end:
        v = pred()
        if v: return v
        time.sleep(step)
    return pred()
def rd(p):
    with open(p, 'rb') as f: return f.read()
def wr(p, b):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'wb') as f: f.write(b if isinstance(b, bytes) else b.encode())

# ---------------------------------------------------------------- real server
SERVER_BIN = os.environ.get('EEM_SERVER_BIN') or os.path.join(ROOT, 'server-rs', 'target', 'release', 'eem-server' + ('.exe' if os.name == 'nt' else ''))
if not os.path.exists(SERVER_BIN):
    print('FAIL no server binary at %s: cargo build --release in server-rs, or set EEM_SERVER_BIN' % SERVER_BIN); sys.exit(1)

def start_server(data):
    """The server binary on a free loopback port with its own data and home folders: (process, port)."""
    probe = socket.socket(); probe.bind(('127.0.0.1', 0)); p = probe.getsockname()[1]; probe.close()
    env = {k: v for k, v in os.environ.items() if not k.startswith('EEM_')}
    env['EEM_HOME'] = os.path.join(data + '-home')
    env['EEM_MAX_CONN_IP'] = '1000'
    proc = subprocess.Popen([SERVER_BIN, '--port', str(p), '--data', data, '--dedicated'], stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, cwd=ROOT, env=env, text=True, encoding='utf-8', errors='replace')
    threading.Thread(target=lambda: [None for _ in proc.stdout], daemon=True).start()
    t0 = time.time()
    while time.time() - t0 < 30:
        if proc.poll() is not None: return proc, None
        try:
            c = socket.create_connection(('127.0.0.1', p), timeout=1)
            c.sendall(b'GET /v1/health HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n')
            ok = c.recv(64).startswith(b'HTTP/1.1 200') or False
            c.close()
            if ok: return proc, p
        except OSError: pass
        time.sleep(0.1)
    proc.kill(); return proc, None

srv, port = start_server(os.path.join(TMP, 'data'))
if not port:
    print('FAIL server did not start'); srv.kill(); sys.exit(1)

# ---------------------------------------------------------------- scripted peer (Alice, host)
class Peer:
    def __init__(self, port):
        self.s = socket.create_connection(('127.0.0.1', port))
        key = base64.b64encode(os.urandom(16))
        self.s.sendall(b'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + b'\r\nSec-WebSocket-Version: 13\r\n\r\n')
        d = b''
        while b'\r\n\r\n' not in d: d += self.s.recv(4096)
        assert b' 101 ' in d.split(b'\r\n')[0], d[:100]
        self.buf = d.split(b'\r\n\r\n', 1)[1]
        self.frames = []; self.lock = threading.Lock()
        threading.Thread(target=self.reader, daemon=True).start()
    def reader(self):
        buf = self.buf
        while True:
            while len(buf) >= 2:
                op = buf[0] & 0x0F; ln = buf[1] & 0x7F; off = 2
                if ln == 126:
                    if len(buf) < 4: break
                    ln = struct.unpack('>H', buf[2:4])[0]; off = 4
                elif ln == 127:
                    if len(buf) < 10: break
                    ln = struct.unpack('>Q', buf[2:10])[0]; off = 10
                if len(buf) < off + ln: break
                pl = buf[off:off + ln]; buf = buf[off + ln:]
                if op == 1:
                    with self.lock: self.frames.append(json.loads(pl.decode('utf-8')))
            try:
                d = self.s.recv(1 << 20)
            except Exception:
                return
            if not d: return
            buf += d
    def send(self, obj):
        data = json.dumps(obj).encode()
        mk = os.urandom(4); n = len(data)
        h = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else (bytes([0x80 | 126]) + struct.pack('>H', n) if n < 65536 else bytes([0x80 | 127]) + struct.pack('>Q', n)))
        self.s.sendall(h + mk + bytes(b ^ mk[i % 4] for i, b in enumerate(data)))
    def take(self, pred, secs=10):
        end = time.time() + secs
        while time.time() < end:
            with self.lock:
                for i, f in enumerate(self.frames):
                    if pred(f): return self.frames.pop(i)
            time.sleep(0.05)
        return None
    def manifest(self):
        with self.lock: self.frames = [f for f in self.frames if f.get('kind') != 'mfile.manifest']
        self.send({'v': 1, 'kind': 'mfile.list', 'sessionId': SID})
        return self.take(lambda f: f.get('kind') == 'mfile.manifest')
    def entry(self, p):
        m = self.manifest()
        for e in (m or {}).get('files', []):
            if e['path'].lower() == p.lower(): return e
        return None
    def put(self, p, content, base=''):
        b = content if isinstance(content, bytes) else content.encode()
        self.send({'v': 1, 'kind': 'mfile.put', 'sessionId': SID, 'path': p, 'sha256': sha(b), 'size': len(b), 'baseSha': base, 'enc': 'base64', 'i': 0, 'n': 1, 'data': base64.b64encode(b).decode()})
        return self.take(lambda f: (f.get('kind') == 'mfile.ack' and f.get('path') == p and f.get('done')) or (f.get('kind') == 'mfile.refused' and f.get('path') == p))
    def get(self, p):
        self.send({'v': 1, 'kind': 'mfile.get', 'sessionId': SID, 'path': p, 'i': 0})
        f = self.take(lambda f: f.get('kind') == 'mfile.data' and f.get('path', '').lower() == p.lower())
        return base64.b64decode(f['data']) if f else None

SID = 'sess_mf_ext'
alice = Peer(port)
alice.send({'v': 1, 'kind': 'session.create', 'sessionId': SID, 'clientId': 'mf_alice', 'name': 'Alice', 'caps': ['frag', 'mfile'], 'settings': {'visibility': 'private', 'world': 'Altis'}})
check('peer: session created', alice.take(lambda f: f.get('kind') == 'session.created') is not None)
alice.send({'v': 1, 'kind': 'mfile.mission', 'sessionId': SID, 'name': 'OpT', 'world': 'Altis'})
m = alice.take(lambda f: f.get('kind') == 'mfile.manifest' and f.get('mission'))
check('peer: mission OpT.Altis recorded', m is not None and m['mission'] == {'name': 'OpT', 'world': 'Altis'}, m and m.get('mission'))
check('peer: remote.txt stored', (alice.put('remote.txt', 'hello from alice\n') or {}).get('done'))
check('peer: shared.txt stored', (alice.put('shared.txt', 'server version\n') or {}).get('done'))
check('peer: scripts/a.sqf stored', (alice.put('scripts/a.sqf', 'hint "a";\n') or {}).get('done'))

# ---------------------------------------------------------------- the DLL (Bob)
dll = ctypes.WinDLL(os.path.abspath(DLL))
dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
dll.RVExtensionArgs.restype = ctypes.c_int
def call(fn, *args, size=10240):
    buf = ctypes.create_string_buffer(size)
    arr = (ctypes.c_char_p * max(1, len(args)))(*[a.encode('utf-8') for a in args])
    rc = dll.RVExtensionArgs(buf, size, fn.encode(), arr, len(args))
    return rc, buf.value.decode('utf-8')
notes = []
def pump():
    rc, out = call('poll')
    try:
        for f in json.loads(out):
            if isinstance(f, str):
                try: f = json.loads(f)
                except Exception: continue
            if isinstance(f, dict) and f.get('kind') == 'mfile.note': notes.append(f)
    except Exception:
        pass
def status():
    pump()
    return call('mfile.status')[1].split('|')
def note(action, path):
    def p():
        pump()
        return any(n['action'] == action and n['path'].lower() == path.lower() for n in notes)
    return p

# path rules: every vector, same verdict as the server
vec = json.load(open(os.path.join(ROOT, 'tests', 'mfile_paths.json'), encoding='utf-8'))
bad = [c['path'] for c in vec['valid'] if not call('mfile.check', c if isinstance(c, str) else c['path'])[1].startswith('ok|')]
check('path rules: %d valid vectors accepted' % len(vec['valid']), not bad, bad)
wrong = []
# ctypes passes C strings: a vector holding NUL cannot reach the DLL intact (Arma cannot send one either).
for c in [c for c in vec['invalid'] if '\x00' not in c['path']]:
    got = call('mfile.check', c['path'])[1]
    if got != c['error']: wrong.append((c['path'], got, c['error']))
check('path rules: %d invalid vectors refused with the server code' % len([c for c in vec['invalid'] if '\x00' not in c['path']]), not wrong, wrong[:5])
check('sha256 (CNG) matches hashlib', call('mfile.sha256', 'abc')[1] == sha('abc'))

rc, out = call('connect', 'ws://127.0.0.1:%d' % port, SID, 'mf_bob', 'Bob')
check('connect', out == 'ok', out)
call('send', json.dumps({'v': 1, 'kind': 'session.join', 'sessionId': SID, 'clientId': 'mf_bob', 'name': 'Bob', 'caps': ['frag'], 'world': 'Altis'}))
check('cap spliced into the SQF join: the server sends Bob a manifest', wait(lambda: status()[0] in ('waiting-save', 'no-server', 'off') and call('mfile.status')[1].split('|')[4] == 'OpT.Altis', 10), call('mfile.status')[1])

# bind refusals
call('mfile.bind', 'tempMissionSP', 'Altis', '', '', '0')
check('unsaved mission: not bound', wait(lambda: 'not saved' in status()[8], 5), status())
os.makedirs(MISSION)            # folder without mission.sqm
call('mfile.bind', 'OpT', 'Altis', '', MISSION, '0')
check('folder without mission.sqm: not bound', wait(lambda: 'no saved mission folder' in status()[8], 5), status())
wr(os.path.join(DOCS, 'Arma 3', 'missions', 'Other.Altis', 'mission.sqm'), 'version=54;\n')
call('mfile.bind', 'OpT', 'Altis', '', os.path.join(DOCS, 'Arma 3', 'missions', 'Other.Altis'), '0')
check('getMissionPath of another mission: not bound', wait(lambda: status()[0] == 'waiting-save', 5), status())

# the real folder: mission.sqm, a .bak, local files, an unsynced local version of shared.txt, a junction
SQM = b'version=54;\nclass Mission {};\n'
wr(os.path.join(MISSION, 'mission.sqm'), SQM)
wr(os.path.join(MISSION, 'mission.sqm.bak'), b'old')
wr(os.path.join(MISSION, 'init.sqf'), 'line1\nline2\nline3\n')
wr(os.path.join(MISSION, 'img', 'flag.paa'), bytes([1, 2, 0, 3]))
wr(os.path.join(MISSION, 'shared.txt'), 'my unsynced local version\n')
junction = subprocess.run(['cmd', '/c', 'mklink', '/J', os.path.join(MISSION, 'evil'), OUTSIDE], capture_output=True, text=True)
check('junction created for the containment test', junction.returncode == 0, junction.stdout + junction.stderr)
call('mfile.bind', 'OpT', 'Altis', '', '', '0')   # no getMissionPath: found through Documents\Arma 3\missions
check('bound through the Documents candidates', wait(lambda: status()[8].lower() == MISSION.lower(), 8), status())
check('bound note to SQF', wait(note('bound', ''), 5), notes[-1:] if notes else None)

check('remote file written', wait(lambda: os.path.exists(os.path.join(MISSION, 'remote.txt')) and rd(os.path.join(MISSION, 'remote.txt')) == b'hello from alice\n', 15))
# C1: scripts (.sqf/.ext and the reference) move only with THIS PC's consent for THIS session (mfile.allowCode,
# sent by fn_codeConsent), whatever the server's manifest says. Plain files move without it.
time.sleep(4)
check('no consent: the remote script is not written', not os.path.exists(os.path.join(MISSION, 'scripts', 'a.sqf')))
check('no consent: the local init.sqf is not uploaded', alice.entry('init.sqf') is None, alice.entry('init.sqf'))
check('no consent: status field 8 says code is off here', status()[7] == '0', status())
check('mfile.allowCode refuses a bad session id', call('mfile.allowCode', '1', '../x')[1] == 'error:bad-session')
check('consent for another session answers on', call('mfile.allowCode', '1', 'sess_other')[1] == 'on')
time.sleep(3)
check('consent for another session: the script is still not written', not os.path.exists(os.path.join(MISSION, 'scripts', 'a.sqf')))
check('consent for this session answers on', call('mfile.allowCode', '1', SID)[1] == 'on')
check('consent: status field 8 says code is on', wait(lambda: status()[7] == '1', 5), status())
check('remote file in a sub folder written', wait(lambda: os.path.exists(os.path.join(MISSION, 'scripts', 'a.sqf')), 10))
check('unsynced local version replaced by the session one', wait(lambda: rd(os.path.join(MISSION, 'shared.txt')) == b'server version\n', 10))
bk = os.path.join(MISSION, '.eem-backup')
def backups(name):
    out = []
    for dp, dn, fn in os.walk(bk):
        for f in fn:
            if f == name: out.append(os.path.join(dp, f))
    return out
check('... and backed up first in .eem-backup', any(rd(p) == b'my unsynced local version\n' for p in backups('shared.txt')), backups('shared.txt'))
# EEM-S24: each backup gets its own folder (<stamp>-<n>), so two in the same second cannot overwrite each other.
import re as _re
check('backup folders are unique per backup (stamp-counter)', all(_re.fullmatch(r'\d{8}-\d{6}-\d+', d) for d in os.listdir(bk)), os.listdir(bk))
check('no temp file left (atomic write)', not any(f.startswith('.eem-tmp') for dp, dn, fn in os.walk(MISSION) for f in fn))
check('local init.sqf uploaded', wait(lambda: (alice.entry('init.sqf') or {}).get('sha256') == sha('line1\nline2\nline3\n'), 15))
check('local binary uploaded', wait(lambda: (alice.entry('img/flag.paa') or {}).get('sha256') == sha(bytes([1, 2, 0, 3])), 10))
man = alice.manifest()
paths = [e['path'].lower() for e in man['files']]
check('mission.sqm never sent', 'mission.sqm' not in paths and not any(p.endswith('.bak') for p in paths), paths)
check('.eem-backup never sent', not any(p.startswith('.eem-backup') for p in paths), paths)
check('mission.sqm untouched', rd(os.path.join(MISSION, 'mission.sqm')) == SQM)

# echo suppression: what Bob received is not sent back
time.sleep(5)
e = alice.entry('remote.txt')
check('echo suppression: remote.txt still rev by Alice', e and e['by'] == 'mf_alice', e)
e = alice.entry('shared.txt')
check('echo suppression: shared.txt not re-sent', e and e['by'] == 'mf_alice', e)

# remote edit -> atomic rewrite
r = alice.put('remote.txt', 'hello v2\n', sha('hello from alice\n'))
check('remote edit fast-forwards', r and r.get('done'), r)
check('remote edit written', wait(lambda: rd(os.path.join(MISSION, 'remote.txt')) == b'hello v2\n', 10))
check('no backup for a file that matched the last sync', not backups('remote.txt'), backups('remote.txt'))

# local edit -> upload with baseSha (fast-forward)
wr(os.path.join(MISSION, 'init.sqf'), 'line1\nline2 bob\nline3\n')
check('local edit uploaded', wait(lambda: (alice.entry('init.sqf') or {}).get('sha256') == sha('line1\nline2 bob\nline3\n'), 15))

# remote delete -> moved to .eem-backup
before = rd(os.path.join(MISSION, 'scripts', 'a.sqf'))
alice.send({'v': 1, 'kind': 'mfile.del', 'sessionId': SID, 'path': 'scripts/a.sqf', 'baseSha': sha(before)})
check('remote delete applied', wait(lambda: not os.path.exists(os.path.join(MISSION, 'scripts', 'a.sqf')), 10))
check('... the file moved to .eem-backup', any(rd(p) == before for p in backups('a.sqf')), backups('a.sqf'))

# conflict: both edit line 1 while Bob is paused, then Bob resumes
call('mfile.enable', '0')
time.sleep(0.5)
base = sha('line1\nline2 bob\nline3\n')
r = alice.put('init.sqf', 'line1 alice\nline2 bob\nline3\n', base)
check('Alice edits line 1', r and r.get('done'), r)
wr(os.path.join(MISSION, 'init.sqf'), 'line1 bob\nline2 bob\nline3\n')
time.sleep(0.5)
call('mfile.enable', '1')
def marked():
    try: t = rd(os.path.join(MISSION, 'init.sqf')).decode()
    except Exception: return False
    return '<<<<<<< Alice' in t and '>>>>>>> Bob' in t
check('conflict markers written locally', wait(marked, 20), rd(os.path.join(MISSION, 'init.sqf')))
check('status counts the conflict', wait(lambda: status()[3] == '1' and status()[6] == '1', 5), status())
check('conflict note (code file) to SQF', wait(note('conflict', 'init.sqf'), 5))
call('mfile.resolve', 'theirs')
check('resolve "theirs" via the extension', wait(lambda: rd(os.path.join(MISSION, 'init.sqf')) == b'line1 bob\nline2 bob\nline3\n', 15), rd(os.path.join(MISSION, 'init.sqf')))
check('no conflict left', wait(lambda: status()[3] == '0', 5), status())

# containment: a junction inside the folder is never written through
r = alice.put('evil/x.txt', 'escape\n')
check('server accepts the path (it is valid)', r and r.get('done'), r)
time.sleep(4)
check('junction: nothing written outside the folder', not os.listdir(OUTSIDE), os.listdir(OUTSIDE))
check('junction: refused note', wait(note('refused', 'evil/x.txt'), 5), [n for n in notes if n['action'] == 'refused'][-2:])
# containment on the READ side: a file of the folder that is a hard link to a file outside it is the
# outside file's content. The scan sees a plain file; the read (mfReadLocal) refuses it, so it is
# never uploaded. (A symbolic link needs admin rights here; a junction is not walked at all.)
SECRET_DIR = os.path.join(os.path.dirname(OUTSIDE), 'secret-outside')
os.makedirs(SECRET_DIR, exist_ok=True)
wr(os.path.join(SECRET_DIR, 'secret.txt'), b'outside the mission folder\n')
try:
    os.link(os.path.join(SECRET_DIR, 'secret.txt'), os.path.join(MISSION, 'hardlinked.txt'))
    linked = True
except OSError as e:
    linked = False
    print('SKIP hard link not possible here: %s' % e)
if linked:
    check('hard link inside the folder: refused note', wait(note('refused', 'hardlinked.txt'), 15), [n for n in notes if n['action'] == 'refused'][-2:])
    check('hard link inside the folder: never uploaded', alice.entry('hardlinked.txt') is None, alice.entry('hardlinked.txt'))
    os.remove(os.path.join(MISSION, 'hardlinked.txt'))

# unbind
call('mfile.unbind', 'test')
check('unbind', wait(lambda: status()[0] == 'waiting-save', 5), status())
# missionName may not be the folder name in Eden (unmeasured): the getMissionPath leaf wins
call('mfile.bind', 'Some briefing title', 'Altis', '', MISSION + '\\', '0')
check('name taken from the getMissionPath leaf', wait(lambda: status()[8].lower() == MISSION.lower(), 8), status())
check('status has 10 fields, none empty', len(status()) == 10 and all(f != '' for f in status()), status())

# the same session id on a server that knows no file (re-created session, wiped data): nothing is deleted
# locally, the files are sent again
before_files = sorted(f for f in os.listdir(MISSION) if not f.startswith('.'))
srv2, port2 = start_server(os.path.join(TMP, 'data2'))
alice2 = Peer(port2)
alice2.send({'v': 1, 'kind': 'session.create', 'sessionId': SID, 'clientId': 'mf_alice', 'name': 'Alice', 'caps': ['frag', 'mfile'], 'settings': {'visibility': 'private', 'world': 'Altis'}})
alice2.take(lambda f: f.get('kind') == 'session.created')
alice2.send({'v': 1, 'kind': 'mfile.mission', 'sessionId': SID, 'name': 'OpT', 'world': 'Altis'})
alice2.take(lambda f: f.get('kind') == 'mfile.manifest' and f.get('mission'))
call('connect', 'ws://127.0.0.1:%d' % port2, SID, 'mf_bob', 'Bob')
call('send', json.dumps({'v': 1, 'kind': 'session.join', 'sessionId': SID, 'clientId': 'mf_bob', 'name': 'Bob', 'caps': ['frag'], 'world': 'Altis'}))
check('re-created session: files sent again', wait(lambda: (alice2.entry('remote.txt') or {}).get('sha256') == sha('hello v2\n'), 20), alice2.manifest() and [e['path'] for e in alice2.manifest()['files']])
time.sleep(3)
after_files = sorted(f for f in os.listdir(MISSION) if not f.startswith('.'))
check('re-created session: nothing deleted locally', before_files == after_files and os.path.exists(os.path.join(MISSION, 'init.sqf')), (before_files, after_files))

# a mission name with a space: Eden may spell the folder Op%20T.Altis
call('mfile.unbind', 'test')
SPACED = os.path.join(DOCS, 'Arma 3', 'missions', 'Op%20T.Altis')
wr(os.path.join(SPACED, 'mission.sqm'), SQM)
call('mfile.bind', 'Op T', 'Altis', '', '', '0')
check('folder Op%20T.Altis bound for the mission "Op T"', wait(lambda: status()[8].lower() == SPACED.lower(), 8), status())
check('... and seen as another mission than OpT', wait(lambda: status()[0] == 'wrong-mission', 5), status())
call('disconnect')
try: alice2.s.close()
except Exception: pass
srv2.kill()

# a member (not the host) starts file sync: the host never saved, Bob saves under the session's own name
# (mfile.bind 6th argument), the extension announces it and the server locks it; a wrong name is not announced
srv3, port3 = start_server(os.path.join(TMP, 'data3'))
SID3 = 'sess_mf_member'
alice3 = Peer(port3)
alice3.send({'v': 1, 'kind': 'session.create', 'sessionId': SID3, 'clientId': 'mf_alice', 'name': 'Alice', 'caps': ['frag', 'mfile'], 'settings': {'visibility': 'private', 'world': 'Altis', 'title': 'Night Raid'}})
alice3.take(lambda f: f.get('kind') == 'session.created')
call('mfile.unbind', 'test')
call('connect', 'ws://127.0.0.1:%d' % port3, SID3, 'mf_bob', 'Bob')
call('send', json.dumps({'v': 1, 'kind': 'session.join', 'sessionId': SID3, 'clientId': 'mf_bob', 'name': 'Bob', 'caps': ['frag'], 'world': 'Altis'}))
# The reference is a mission.sqm: code (C4). connect cleared the consent; this member accepts this session's scripts.
check('mfile.check: the reference copy counts as code', call('mfile.check', 'eem_reference/mission_reference.sqm')[1] == 'ok|sqm|1|0', call('mfile.check', 'eem_reference/mission_reference.sqm')[1])
call('mfile.allowCode', '1', SID3)
NR = os.path.join(DOCS, 'Arma 3', 'missions', 'Night_Raid.Altis')
OTHER = os.path.join(DOCS, 'Arma 3', 'missions', 'my_test.Altis')
SQM3 = b'version=54;\nclass Mission { night=1; };\n'
wr(os.path.join(NR, 'mission.sqm'), SQM3)
wr(os.path.join(NR, 'notes.txt'), 'from bob\n')
wr(os.path.join(OTHER, 'mission.sqm'), SQM3)
wait(lambda: status()[0] in ('waiting-save', 'off', 'no-server'), 8)
call('mfile.bind', 'my_test', 'Altis', '', OTHER, '0', 'Night_Raid')
time.sleep(2)
alice3.send({'v': 1, 'kind': 'mfile.list', 'sessionId': SID3})
m3 = alice3.take(lambda f: f.get('kind') == 'mfile.manifest' and f.get('sessionId') == SID3)
check('member saved under another name: nothing announced', m3 is not None and not m3.get('mission'), m3 and m3.get('mission'))
call('mfile.bind', 'Night_Raid', 'Altis', '', NR, '0', 'Night_Raid')
m3 = alice3.take(lambda f: f.get('kind') == 'mfile.manifest' and f.get('mission'), 15)
check('member saved under the session name: announced and locked', m3 is not None and (m3['mission'] or {}).get('name', '').lower() == 'night_raid', m3 and m3.get('mission'))
def entry3(path):
    with alice3.lock: alice3.frames = [f for f in alice3.frames if f.get('kind') != 'mfile.manifest']
    alice3.send({'v': 1, 'kind': 'mfile.list', 'sessionId': SID3})
    mm = alice3.take(lambda f: f.get('kind') == 'mfile.manifest')
    for e in (mm or {}).get('files', []):
        if e['path'].lower() == path.lower(): return e
    return None
check('member files uploaded once locked', wait(lambda: (entry3('notes.txt') or {}).get('sha256') == sha('from bob\n'), 15), entry3('notes.txt'))

# reference copy: mfile.reference copies mission.sqm to eem_reference/mission_reference.sqm and uploads it
REF = 'eem_reference/mission_reference.sqm'
check('mission.sqm itself is never uploaded', entry3('mission.sqm') is None)
check('mfile.reference answers', call('mfile.reference')[1] == 'requested')
check('reference copy written locally', wait(lambda: os.path.exists(os.path.join(NR, 'eem_reference', 'mission_reference.sqm')) and rd(os.path.join(NR, 'eem_reference', 'mission_reference.sqm')) == SQM3, 10))
check('reference copy uploaded', wait(lambda: (entry3(REF) or {}).get('sha256') == sha(SQM3), 15), entry3(REF))
check('refinfo names the author', wait(lambda: call('mfile.refinfo')[1].startswith('Bob|'), 10), call('mfile.refinfo')[1])
# the host's newer reference (stale base) wins whole and lands on Bob's PC; refinfo follows
NEWREF = b'version=54;\nclass Mission { host=1; };\n'
with alice3.lock: alice3.frames = []
alice3.send({'v': 1, 'kind': 'mfile.put', 'sessionId': SID3, 'path': REF, 'sha256': sha(NEWREF), 'size': len(NEWREF), 'baseSha': '', 'enc': 'base64', 'i': 0, 'n': 1, 'data': base64.b64encode(NEWREF).decode()})
ack = alice3.take(lambda f: f.get('kind') in ('mfile.ack', 'mfile.refused') and f.get('path') == REF)
check('host reference with a stale base accepted whole', ack is not None and ack.get('kind') == 'mfile.ack' and not ack.get('conflicted'), ack)
check('host reference written on the member PC', wait(lambda: rd(os.path.join(NR, 'eem_reference', 'mission_reference.sqm')) == NEWREF, 15))
ri = wait(lambda: call('mfile.refinfo')[1] if call('mfile.refinfo')[1].startswith('Alice|') else None, 10)
check('refinfo: author and age in seconds', bool(ri) and ri.split('|')[1].isdigit() and int(ri.split('|')[1]) < 60, ri)
check('Eden mission.sqm untouched by the reference', rd(os.path.join(NR, 'mission.sqm')) == SQM3)
check('no conflict copy of the reference', not any('mission_reference' in f and f != 'mission_reference.sqm' for f in os.listdir(os.path.join(NR, 'eem_reference'))), os.listdir(os.path.join(NR, 'eem_reference')))
call('disconnect')
try: alice3.s.close()
except Exception: pass
srv3.kill()

# url.workshop: only a numeric Workshop id, the URL is built in the DLL on a fixed https host
kernel = ctypes.WinDLL('kernel32', use_last_error=True)
cap = os.path.join(TMP, 'opened.txt')
kernel.SetEnvironmentVariableW('EEM_OPEN_CAPTURE', cap)
bad_ids = ['', 'abc', '12a', '-1', '0', '000', '1' * 21, 'https://evil.example/x', '123 456', '123&x=1']
wrong_ids = [i for i in bad_ids if call('url.workshop', i)[1] != 'error:bad-id']
check('url.workshop refuses %d malformed ids' % len(bad_ids), not wrong_ids, wrong_ids)
check('url.workshop accepts a numeric id', call('url.workshop', '843425103')[1] == 'ok')
check('url.workshop accepts a quoted id', call('url.workshop', '"450814997"')[1] == 'ok')
opened = open(cap, encoding='utf-8').read().split() if os.path.exists(cap) else []
check('only the two Workshop URLs were opened', opened == ['https://steamcommunity.com/sharedfiles/filedetails/?id=843425103', 'https://steamcommunity.com/sharedfiles/filedetails/?id=450814997'], opened)
lim = [call('url.workshop', '843425103')[1] for _ in range(6)]
check('url.workshop rate limit: 6 pages per 10 s', lim[:4] == ['ok'] * 4 and lim[4:] == ['error:rate-limited'] * 2, lim)
kernel.SetEnvironmentVariableW('EEM_OPEN_CAPTURE', None)

# ---------------------------------------------------------------- session file over the socket (0.7.0)
# export.socket and import.put against the REAL server, the DLL joined with caps ["frag"] as the game
# is: the export parts arrive as frag frames the DLL reassembles, the upload goes out in 128 KiB chunks
# paced by the acks, and the small answers (session.import.inspect, session.imported) reach "SQF" (poll).
srv4, port4 = start_server(os.path.join(TMP, 'data4'))
check('server 4 (session file) started', bool(port4))
got4 = []
def pump4():
    rc, out = call('poll', size=10240)
    try:
        for f in json.loads(out):
            if isinstance(f, str):
                try: f = json.loads(f)
                except Exception: continue
            if isinstance(f, dict): got4.append(f)
    except Exception:
        pass
def take4(kind, secs=20, pred=lambda f: True):
    def one():
        pump4()
        for i, f in enumerate(got4):
            if f.get('kind') == kind and pred(f): return got4.pop(i)
        return None
    return wait(one, secs, 0.1)
def status4(fn, secs=60):
    return wait(lambda: (lambda v: v if (v.startswith('done') or v.startswith('error') or v.startswith('sent')) else None)(call(fn)[1]), secs, 0.2) or call(fn)[1]
if port4:
    SID4 = 'sess_sx'
    call('connect', 'ws://127.0.0.1:%d' % port4, '', 'sx_bob', 'Bob')
    time.sleep(1.0)
    call('send', json.dumps({'v': 1, 'kind': 'session.create', 'sessionId': SID4, 'clientId': 'sx_bob', 'name': 'Bob', 'caps': ['frag'], 'world': 'Altis', 'visibility': 'public'}))
    check('sx: session created', bool(take4('session.state', 15)))
    # 70 objects with 2.5 KB descriptions: an archive past 128 KiB, so the export comes in parts.
    for i in range(70):
        call('send', json.dumps({'v': 1, 'kind': 'op.submit', 'op': {'operationId': 'op_sx_%d' % i, 'clientId': 'sx_bob', 'sessionId': SID4, 'revision': 0, 'entityId': 'ent_sx_%03d' % i, 'baseRevision': 0, 'type': 'entity.create', 'payload': {'kind': 'Object', 'class': 'Land_Box_F', 'position': [i, 2, 0], 'rotation': [0, 0, 0], 'attrs': {'description': ('café "q" \\ ' * 220) + str(i)}}, 'timestamp': 0}}))
    acks = wait(lambda: (pump4() or True) and len([f for f in got4 if f.get('kind') == 'op.ack']) >= 70 and True, 30, 0.2)
    check('sx: 70 ops acked', acks, len([f for f in got4 if f.get('kind') == 'op.ack']))
    check('export.socket starts', call('export.socket', SID4)[1] == 'ok|started', call('export.status')[1])
    check('export.socket: a second job is refused while one runs', call('export.socket', SID4)[1] == 'error:busy', '')
    st4 = status4('export.status', 60)
    check('export.socket finishes', st4.startswith('done|'), st4)
    jp4 = st4.split('|')[1] if st4.startswith('done|') else ''
    body4 = rd(jp4) if jp4 and os.path.exists(jp4) else b''
    try: arch4 = json.loads(body4.decode('utf-8'))
    except Exception: arch4 = {}
    check('export.socket: the archive is the session (eem.history, 70 entities)', arch4.get('kind') == 'eem.history' and (arch4.get('stats') or {}).get('entities') == 70, (arch4.get('stats'), len(body4)))
    check('export.socket: it came in more than one part (past 128 KiB)', len(body4) > 131072, len(body4))
    md4 = st4.split('|')[3] if st4.count('|') >= 3 else ''
    check('export.socket: the md summary follows', bool(md4) and os.path.exists(md4) and rd(md4).startswith(b'#'), md4)
    check('export.socket: no .part left, names built here', jp4 and not [f for f in os.listdir(os.path.dirname(jp4)) if f.endswith('.part')] and os.path.basename(jp4).startswith(SID4 + '-'), jp4)
    check('sx: no export frame leaked to SQF', not [f for f in got4 if f.get('kind') in ('session.exported', 'frag')], [f.get('kind') for f in got4][:8])
    # Import that very file back as a new session.
    put = call('import.put', jp4)[1]
    check('import.put starts', put.startswith('ok|started|%d|' % len(body4)), put)
    st5 = status4('import.status', 60)
    check('import.put: every chunk acked and sent', st5.startswith('sent|'), st5)
    ins4 = take4('session.import.inspect', 20)
    check('import.put: SQF gets the server\'s inspect (staged, 70 entities, same bytes)', bool(ins4) and ins4.get('ok') is True and ins4.get('staged') is True and ins4.get('entities') == 70 and ins4.get('bytes') == len(body4), ins4)
    check('sx: no ack leaked to SQF on a good upload', not [f for f in got4 if f.get('kind') == 'session.import.ack'], '')
    call('send', json.dumps({'v': 1, 'kind': 'session.import', 'action': 'commit', 'mode': 'new', 'visibility': 'private', 'title': 'Copy'}))
    imp4 = take4('session.imported', 20)
    check('commit new: a new session of the server\'s choosing, with its code', bool(imp4) and imp4.get('ok') is True and str(imp4.get('sessionId', '')).startswith('imp_') and bool(imp4.get('code')), imp4)
    call('send', json.dumps({'v': 1, 'kind': 'session.import', 'action': 'commit', 'mode': 'new'}))
    again4 = take4('session.imported', 20)
    check('commit again: nothing-staged (one upload, one import)', bool(again4) and again4.get('error') == 'nothing-staged', again4)
    # Replace needs its flag; the staged copy survives a refusal.
    time.sleep(3.2)
    call('import.put', jp4); status4('import.status', 60); take4('session.import.inspect', 20)
    call('send', json.dumps({'v': 1, 'kind': 'session.import', 'action': 'commit', 'mode': 'replace'}))
    rf4 = take4('session.imported', 20)
    check('commit replace without replace:true is refused (replace-needs-flag)', bool(rf4) and rf4.get('error') == 'replace-needs-flag', rf4)
    call('send', json.dumps({'v': 1, 'kind': 'session.import', 'action': 'commit', 'mode': 'replace', 'replace': True}))
    rp4 = take4('session.imported', 20)
    check('commit replace by the host: replaced, or no-trash on a server without a project folder', bool(rp4) and ((rp4.get('ok') is True and rp4.get('replaced') is True) or rp4.get('error') in ('no-trash',)), rp4)
    # Again at once. The server's own machine is outside the 3 s upload pace (a stranger is not:
    # server-rs/tests/imports.rs a_cut_or_empty_archive_is_never_staged_and_this_machine_has_no_upload_pace),
    # and this test runs on it, so the upload goes through and its inspect is taken here: left in
    # the DLL's queue, it would be read as the answer to the next file.
    call('send', json.dumps({'v': 1, 'kind': 'session.import', 'action': 'cancel'}))
    take4('session.import.ack', 10)
    put2 = call('import.put', jp4)[1]
    st6 = status4('import.status', 30)
    ins6 = take4('session.import.inspect', 20)
    check('import.put again at once from the server\'s own machine: no pace, sent and inspected', put2.startswith('ok|') and st6.startswith('sent|') and bool(ins6) and ins6.get('ok') is True, (put2, st6, ins6))
    check('sx: no ack leaked to SQF on that upload', not [f for f in got4 if f.get('kind') == 'session.import.ack'], [f for f in got4 if f.get('kind') == 'session.import.ack'][:2])
    # A one-chunk file (most session files): the extension stops listening once its only chunk is
    # out, so the server's answer, refusal included, reaches SQF (fn_sessImport "acked"/"inspected").
    small = os.path.join(TMP, 'small.json')
    with open(small, 'wb') as fh: fh.write(b'{"v":1,"kind":"eem.history","format":1}')
    time.sleep(3.2)
    got4.clear()
    call('import.put', small); st7 = status4('import.status', 20)
    first = take4('session.import.inspect', 10)
    check('one chunk: sent, the server\'s inspect reaches SQF (refused: not a whole archive)', st7 == 'sent|1' and bool(first) and first.get('ok') is False and bool(first.get('error')), (st7, first))
    call('send', json.dumps({'v': 1, 'kind': 'session.import', 'action': 'commit', 'mode': 'new'}))
    nc = take4('session.imported', 20)
    check('one chunk: nothing of it can be committed (nothing-staged)', bool(nc) and nc.get('error') == 'nothing-staged', nc)
    call('import.put', small); st8 = status4('import.status', 20)
    ref = take4('session.import.inspect', 10)
    check('one chunk again at once: the same refusal reaches SQF with its code', st8 == 'sent|1' and bool(ref) and ref.get('ok') is False and ref.get('error') == (first or {}).get('error'), (st8, ref))
    # Export again at once: the server's one export per 3 s answers part 0 with its code, which the
    # extension reports as the job's error (the frame carries the session id it waits for).
    call('export.socket', SID4); status4('export.status', 60)
    check('export.socket right after another', call('export.socket', SID4)[1] == 'ok|started', '')
    st9 = status4('export.status', 20)
    check('export.socket inside 3 s: error:export-rate-limited, not a timeout', st9 == 'error:export-rate-limited', st9)
    call('disconnect')
    srv4.kill()

try: alice.s.close()
except Exception: pass
srv.kill()
try:
    subprocess.run(['cmd', '/c', 'rmdir', os.path.join(MISSION, 'evil')], capture_output=True)
    shutil.rmtree(TMP, ignore_errors=True)
except Exception:
    pass
print('RESULT ' + ('OK' if not fails else 'FAIL ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
