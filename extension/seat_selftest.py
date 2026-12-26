# A member back through another address (Windows, 64-bit Python), out of the engine.
#   python extension/seat_selftest.py [path\to\EEM_x64.dll]
# The proof against the rows the server's own test reads (tests/fixtures/seat_proof.json), the address
# as this DLL dials it, and a held connection that sends no join before SQF does.
# ext_selftest.py runs this file too.
import ctypes, json, os, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from switch_selftest import Server, until   # the scripted WebSocket server

DLL = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', 'build', 'dll', 'EEM_x64.dll'))
VEC = json.load(open(os.path.join(HERE, '..', 'tests', 'fixtures', 'seat_proof.json'), encoding='utf-8'))
fails = 0

def check(name, ok, detail=''):
    global fails
    if not ok: fails += 1
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)))

def main():
    dll = ctypes.WinDLL(DLL)
    dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
    def call(fn, *args):
        buf = ctypes.create_string_buffer(65536)
        # Arma hands string arguments over quoted.
        arr = (ctypes.c_char_p * max(1, len(args)))(*[('"' + a + '"').encode('utf-8') for a in args])
        dll.RVExtensionArgs(buf, 65536, fn.encode(), arr, len(args))
        return buf.value.decode('utf-8', 'replace')

    for v in VEC['vectors']:
        row = [v[k] for k in ('token', 'url', 'sessionId', 'clientId', 'nonce', 'serverNonce', 'proof')]
        check('the proof of ' + v['url'] + ' ' + v['sessionId'], call('seat.check', *row) == 'ok', call('seat.check', *row))
        # Anything else in any one field is another question.
        for i, other in [(0, 'e' * 64), (1, v['url'] + 'x'), (2, v['sessionId'] + 'x'), (3, v['clientId'] + 'x'),
                         (4, v['serverNonce']), (5, v['nonce']), (6, ('0' if v['proof'][0] != '0' else '1') + v['proof'][1:])]:
            r = list(row); r[i] = other
            check('  another field %d is refused' % i, call('seat.check', *r) == 'no', call('seat.check', *r))
    r = [VEC['vectors'][0][k] for k in ('token', 'url', 'sessionId', 'clientId', 'nonce', 'serverNonce', 'proof')]
    for i, junk in [(0, ''), (4, ''), (5, 'zz'), (6, ''), (6, r[6][:-1]), (6, r[6].upper())]:
        q = list(r); q[i] = junk
        check('not a proof: field %d %r' % (i, junk[:4]), call('seat.check', *q) == 'bad', call('seat.check', *q))

    check('no address before a connection', call('seat.ask').startswith('error:'), call('seat.ask'))
    for raw, want in VEC['urls']:
        c = call('connect', raw, '', 'c', 'n', 'hold')
        if want == '': check('address %a is refused' % raw, c.startswith('bad') or call('seat.url').startswith('error:'), (c, call('seat.url')))
        else: check('address %r' % raw, call('seat.url') == want, call('seat.url'))
        call('disconnect')

    S = Server()
    call('connect', S.url, 'sess_a', 'cli_ann', 'Ann', 'hold')
    until(lambda: call('state').startswith('up'), 5)
    a, b = call('seat.ask').split('|'), call('seat.ask').split('|')
    check('a question names the address dialled', a[1] == S.url and len(a[0]) == 64, a)
    check('and never repeats its nonce', a[0] != b[0], '')
    time.sleep(0.5)
    check('a held connection sends no join of its own', S.frames == [], S.frames)
    # Cut while the answer is awaited: the reconnect has nothing to replay and must not invent it either.
    import socket
    S.conns[0].shutdown(socket.SHUT_RDWR); S.conns[0].close(); until(lambda: len(S.conns) > 1, 8); time.sleep(0.5)
    check('nor after a reconnect', len(S.conns) > 1 and S.frames == [], (len(S.conns), S.frames))
    call('disconnect')
    S = Server()
    call('connect', S.url, 'sess_a', 'cli_ann', 'Ann')
    check('without "hold" it still does', until(lambda: S.got('session.join'), 5), S.frames)
    call('disconnect')
    print('%d failed' % fails)
    return 1 if fails else 0

if __name__ == '__main__':
    sys.exit(main())
