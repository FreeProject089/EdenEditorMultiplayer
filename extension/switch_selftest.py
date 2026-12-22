# Leaving one server for another (Windows, 64-bit Python), out of the engine.
#   python extension/switch_selftest.py [path\to\EEM_x64.dll]
# Two scripted WebSocket servers on free loopback ports: A, the one the player leaves and which does not
# want to be left, and B, the next one. What must hold whatever A does: B is reached in a few seconds, no
# frame meant for one server reaches the other, and nothing A says after that is taken for B's.
# Each case runs in its own process: on a broken build one of them parks the DLL for good.
# ext_selftest.py runs this file too.
import base64, ctypes, hashlib, json, os, socket, struct, subprocess, sys, tempfile, threading, time

HERE = os.path.dirname(os.path.abspath(__file__))
DLL = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', 'build', 'dll', 'EEM_x64.dll'))

def text(payload, declared=None):
    n = len(payload) if declared is None else declared
    if n < 126: h = bytes([0x81, n])
    elif n < 65536: h = bytes([0x81, 126]) + struct.pack('>H', n)
    else: h = bytes([0x81, 127]) + struct.pack('>Q', n)
    return h + payload

class Server:
    """Accepts, and reads only while `reading` is set."""
    def __init__(self, rcvbuf=0, reading=True):
        self.ls = socket.socket()
        if rcvbuf: self.ls.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, rcvbuf)   # inherited by accept()
        self.ls.bind(('127.0.0.1', 0)); self.ls.listen(8)
        self.port = self.ls.getsockname()[1]
        self.url = 'ws://127.0.0.1:%d' % self.port
        self.frames, self.conns = [], []
        self.reading = threading.Event()
        if reading: self.reading.set()
        threading.Thread(target=self.accept, daemon=True).start()
    def accept(self):
        while True:
            try: c, _ = self.ls.accept()
            except OSError: return
            threading.Thread(target=self.serve, args=(c,), daemon=True).start()
    def serve(self, c):
        try:
            buf = b''
            while b'\r\n\r\n' not in buf:
                d = c.recv(4096)
                if not d: return
                buf += d
            key = [l.split(b': ')[1] for l in buf.split(b'\r\n') if l.lower().startswith(b'sec-websocket-key')][0]
            acc = base64.b64encode(hashlib.sha1(key + b'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest())
            c.sendall(b'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + b'\r\n\r\n')
            self.conns.append(c)
            buf = b''
            while True:
                self.reading.wait()
                d = c.recv(65536)
                if not d: return
                buf += d
                while len(buf) >= 2:
                    ln, off = buf[1] & 0x7F, 2
                    if ln == 126 and len(buf) >= 4: ln, off = struct.unpack('>H', buf[2:4])[0], 4
                    elif ln == 127 and len(buf) >= 10: ln, off = struct.unpack('>Q', buf[2:10])[0], 10
                    elif ln > 125: break
                    if len(buf) < off + 4 + ln: break
                    mk, pl = buf[off:off + 4], buf[off + 4:off + 4 + ln]
                    if buf[0] & 0x0F == 1: self.frames.append(bytes(b ^ mk[i % 4] for i, b in enumerate(pl[:400])).decode('utf-8', 'replace'))
                    buf = buf[off + 4 + ln:]
        except OSError:
            pass
    def got(self, what): return any(what in f for f in list(self.frames))

def until(cond, seconds):
    t = time.time()
    while time.time() - t < seconds:
        if cond(): return True
        time.sleep(0.05)
    return bool(cond())

def frame(kind, **kw): return json.dumps(dict({'v': 1, 'kind': kind}, **kw), separators=(',', ':'))
def join(mark): return frame('session.join', sessionId='sess_1', clientId='client1', password=mark, caps=['frag'])

def case(name):
    dll = ctypes.WinDLL(DLL)
    dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
    def call(fn, *args):
        buf = ctypes.create_string_buffer(65536)
        arr = (ctypes.c_char_p * max(1, len(args)))(*[a.encode('utf-8') for a in args])
        dll.RVExtensionArgs(buf, 65536, fn.encode(), arr, len(args))
        return buf.value.decode('utf-8', 'replace')
    def connect(url): return call('connect', url, '', 'client1', 'Tester')
    def send(f): return call('send', '"' + f.replace('"', '""') + '"')
    B = Server()

    if name == 'half-frame':
        # A sends the head of a message and never the rest.
        A = Server(); connect(A.url); until(lambda: A.conns, 5)
        A.conns[0].sendall(text(b'{"v":1,', 5000)); time.sleep(0.6)
        connect(B.url); send(join('PW_B'))
        ok = until(lambda: B.got('PW_B'), 8)
        # A finishes its message late: SQF must not read it as B's.
        try: A.conns[0].sendall(b'"kind":"FROM_A","x":"' + b'x' * (5000 - 7 - 21 - 2) + b'"}')
        except OSError: pass
        time.sleep(0.8)
        return ok and 'FROM_A' not in call('poll', '100'), 'B reached: %s' % ok

    if name == 'slow-reader':
        # A stops reading with frames under way, and reads on once the player has left.
        A = Server(rcvbuf=4096, reading=False); connect(A.url); until(lambda: A.conns, 5)
        for i in range(12): send(frame('mfile.put', i=i, data='A' * 900000))
        time.sleep(1.0)
        connect(B.url); send(join('PW_B')); time.sleep(0.3)
        A.reading.set()
        ok = until(lambda: B.got('PW_B'), 12)
        time.sleep(1.0)
        return ok and not A.got('PW_B') and not B.got('mfile.put'), 'B reached: %s, B\'s join at A: %s, A\'s frames at B: %s' % (ok, A.got('PW_B'), B.got('mfile.put'))

    if name == 'dead-candidate':
        # The walk of fn_srvReach: nothing answers at the first address, the next one is dialled 1.6 s later.
        s = socket.socket(); s.bind(('127.0.0.1', 0)); dead = s.getsockname()[1]; s.close()
        connect('ws://127.0.0.1:%d' % dead); send(join('PW_A')); time.sleep(1.6)
        call('disconnect'); connect(B.url); send(join('PW_B'))
        ok = until(lambda: B.got('PW_B'), 8); time.sleep(0.5)
        return ok and not B.got('PW_A'), 'B reached: %s, A\'s join at B: %s' % (ok, B.got('PW_A'))

    if name == 'cut-send':
        # A cuts the connection in the middle of a frame, right after the player has left.
        A = Server(rcvbuf=4096, reading=False); connect(A.url); until(lambda: A.conns, 5)
        for i in range(3): send(frame('mfile.put', i=i, data='A' * 900000))
        time.sleep(1.0)
        connect(B.url); send(join('PW_B'))
        A.conns[0].setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('hh', 1, 0)); A.conns[0].close()
        ok = until(lambda: B.got('PW_B'), 8); time.sleep(1.0)
        return ok and not B.got('mfile.put'), 'B reached: %s, A\'s frame at B: %s' % (ok, B.got('mfile.put'))

    if name == 'same-server':
        # The other direction: a new connect to the SAME server still delivers what was queued for it.
        connect(B.url); until(lambda: B.conns, 5); call('disconnect')
        send(frame('ui.query', view='sessions', reqId='KEPT')); connect(B.url)
        ok = until(lambda: B.got('KEPT'), 8)
        return ok, 'delivered: %s' % ok
    return False, 'unknown case'

def main():
    if len(sys.argv) > 2:
        good, why = case(sys.argv[2])
        print(why); sys.stdout.flush()
        os._exit(0 if good else 1)   # a parked worker must not hold the exit

    tmp = tempfile.mkdtemp(prefix='eem-switch-')
    env = dict(os.environ, LOCALAPPDATA=tmp, TEMP=tmp, TMP=tmp)
    bad = 0
    for n in ['half-frame', 'slow-reader', 'dead-candidate', 'cut-send', 'same-server']:
        r = subprocess.run([sys.executable, os.path.abspath(__file__), DLL, n], env=env, capture_output=True, text=True, timeout=120)
        if r.returncode: bad += 1
        print(('PASS ' if r.returncode == 0 else 'FAIL ') + n + '  ' + r.stdout.strip() + r.stderr[-300:])
    print('RESULT', 'FAILED' if bad else 'OK')
    sys.exit(1 if bad else 0)

# seat_selftest.py borrows the server above.
if __name__ == '__main__': main()
