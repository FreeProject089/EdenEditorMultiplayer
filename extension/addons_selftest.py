import ctypes, io, json, os, shutil, struct, sys, tempfile, time, zipfile, zlib, random

# Out-of-engine test of "Add an addon" (addons.* in eem_extension.cpp), Windows, 64-bit Python.
#   python extension/addons_selftest.py [path\to\EEM_x64.dll]
# LOCALAPPDATA points at a scratch folder before the DLL is loaded, so %LOCALAPPDATA%\EEM\addons is ours.
# Fixtures are built here: PBOs with and without CfgEEMCompat, folders, stored and deflated zips (zlib's
# deflate checks the extension's own inflate byte for byte), a zip that tries to write outside its folder.
# NOT proven here: Explorer opening (addons.open is not called), the real -mod= line of a running Arma.
HERE = os.path.dirname(os.path.abspath(__file__))
DLL = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', 'build', 'dll', 'EEM_x64.dll'))
TMP = tempfile.mkdtemp(prefix='eem-addons-')
LAD = os.path.join(TMP, 'lad')
os.makedirs(LAD)
ctypes.windll.kernel32.SetEnvironmentVariableW('LOCALAPPDATA', LAD)
os.environ['LOCALAPPDATA'] = LAD
dll = ctypes.WinDLL(DLL)
dll.RVExtensionArgs.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.POINTER(ctypes.c_char_p), ctypes.c_int]
dll.RVExtensionArgs.restype = ctypes.c_int
ROOT = os.path.join(LAD, 'EEM', 'addons')

fails = 0
def check(name, cond, detail=''):
    global fails
    if not cond: fails += 1
    print(('PASS ' if cond else 'FAIL ') + name + ('' if cond else '  ' + str(detail)))

def call(fn, *args, size=20480):
    buf = ctypes.create_string_buffer(size)
    arr = (ctypes.c_char_p * max(1, len(args)))(*[a.encode('utf-8') for a in args])
    dll.RVExtensionArgs(buf, size, fn.encode(), arr, len(args))
    return buf.value.decode('utf-8')

def run(fn, *args, size=20480):
    r = call(fn, *args)
    if not r.startswith('ok|'): return r, None
    t0 = time.time()
    while time.time() - t0 < 60:
        st = call('addons.status', size=size)
        if st != 'running':
            if st.startswith('done|'): return st, json.loads(st[5:])
            return st, None
        time.sleep(0.05)
    return 'timeout', None

def pbo(files, product=False):
    # files: [(name, bytes)]; header entries, terminator, then the data in entry order (packing 0).
    # product: a leading "Vers" entry with properties, as packed PBOs carry (prefix, product).
    h = b''
    if product:
        h += b'\0' + struct.pack('<5I', 0x56657273, 0, 0, 0, 0) + b'prefix\0x\\good\0product\0arma3\0\0'
    for n, d in files: h += n.encode() + b'\0' + struct.pack('<5I', 0, len(d), 0, 0, len(d))
    h += b'\0' + struct.pack('<5I', 0, 0, 0, 0, 0)
    return h + b''.join(d for _, d in files)

COMPAT = pbo([('config.cpp', b'class CfgPatches { class x {}; }; class CfgEEMCompat { class X {}; };')])
COMPAT_VERS = pbo([('config.cpp', b'class CfgEEMCompat { class V {}; };')], product=True)
CODE = pbo([('config.cpp', b'class CfgPatches { class y {}; }; class CfgEEMCompat {}; class CfgFunctions {};'), ('fn_a.sqf', b'hint "x";')])
PLAIN = pbo([('config.cpp', b'class CfgPatches { class z {}; };')])
OFFICIAL_ONLY = pbo([('config.cpp', b'class CfgEEMCompatOfficial { class Q {}; };')])

def mod(path, pbos, extra=None):
    os.makedirs(os.path.join(path, 'addons'), exist_ok=True)
    for n, d in pbos: open(os.path.join(path, 'addons', n), 'wb').write(d)
    for n, d in (extra or {}).items(): open(os.path.join(path, n), 'wb').write(d)

def zipf(path, files, method=zipfile.ZIP_STORED):
    with zipfile.ZipFile(path, 'w', method) as z:
        for n, d in files: z.writestr(n, d)

def row(js, folder):
    for r in js['rows']:
        if r['folder'].lower() == folder.lower(): return r
    return None

# 1. A folder dropped in the addons folder, with addon.json: read, ok, its details.
os.makedirs(ROOT, exist_ok=True)
manifest = json.dumps({'id': 'good', 'name': 'Good Addon', 'version': '1.2.0', 'authors': ['Ann', 'Bob'], 'target': 'GoodMod',
                       'url': 'https://evil.example.com/x', 'source': 'https://github.com/a/b', 'role': 'content', 'workshopId': '123456'}).encode()
mod(os.path.join(ROOT, '@Good'), [('good.pbo', COMPAT)], {'addon.json': manifest})
mod(os.path.join(ROOT, '@Vers'), [('v.pbo', COMPAT_VERS)])
# Links whose host is not what it looks like: userinfo (the host is evil.example), a port that is not one.
for fo, src_url in (('@LinkAt', 'https://github.com:x@evil.example/a'), ('@LinkAt2', 'https://github.com@evil.example/a'),
                    ('@LinkPort', 'https://github.com:x/a'), ('@LinkOk', 'https://github.com:443/a/b')):
    mod(os.path.join(ROOT, fo), [('l.pbo', COMPAT)], {'addon.json': json.dumps({'name': fo, 'source': src_url}).encode()})
mod(os.path.join(ROOT, '@Plain'), [('plain.pbo', PLAIN)])
mod(os.path.join(ROOT, '@Eem'), [('eem.pbo', COMPAT)])
mod(os.path.join(ROOT, '@Official'), [('o.pbo', OFFICIAL_ONLY)])
mod(os.path.join(ROOT, '@Code'), [('c.pbo', CODE)], {'meta.cpp': b'name = "Code Mod";\npublishedid = 987654;\n'})
mod(os.path.join(ROOT, '@Bad;Name'), [('b.pbo', COMPAT)])
# 2. Zips dropped there: stored, deflated (zlib's deflate against our inflate), and hostile ones.
big = bytes(random.Random(7).getrandbits(8) for _ in range(70000)) + b'abc' * 40000
zipf(os.path.join(ROOT, 'stored.zip'), [('pack/@Zipped/addons/x.pbo', COMPAT), ('pack/@Zipped/readme.txt', b'hi'), ('pack/notes.txt', b'x')])
zipf(os.path.join(ROOT, 'deflated.zip'), [('@Deflated/addons/x.pbo', COMPAT), ('@Deflated/data/big.bin', big), ('@Deflated/empty.txt', b'')], zipfile.ZIP_DEFLATED)
zipf(os.path.join(ROOT, 'evil.zip'), [('@E/addons/x.pbo', COMPAT), ('../../outside.txt', b'x')])
zipf(os.path.join(ROOT, 'plain.zip'), [('@P/addons/p.pbo', PLAIN)])
open(os.path.join(ROOT, 'broken.zip'), 'wb').write(b'PK\x03\x04 not really a zip')
# Names Windows does not write as listed: a device name (the file would be the NUL device), and two
# entries that are one file once case is folded (the second would replace the first).
zipf(os.path.join(ROOT, 'device.zip'), [('@Dev/addons/x.pbo', COMPAT), ('@Dev/NUL.txt', b'x')])
zipf(os.path.join(ROOT, 'twice.zip'), [('@Twice/addons/x.pbo', COMPAT), ('@Twice/addons/X.PBO', PLAIN)])
zipf(os.path.join(ROOT, 'trail.zip'), [('@Trail/addons/x.pbo', COMPAT), ('@Trail/readme.txt.', b'x')])
enc = io.BytesIO(); zipf(enc, [('@Enc/addons/x.pbo', COMPAT)]); eb = bytearray(enc.getvalue())
cd = eb.find(b'PK\x01\x02'); eb[cd + 8] |= 1
open(os.path.join(ROOT, 'enc.zip'), 'wb').write(bytes(eb))

st, js = run('addons.check')
check('check finishes with a JSON answer', js is not None, st[:200])
js = js or {'rows': [], 'dir': ''}
check('dir is %LOCALAPPDATA%\\EEM\\addons', js['dir'].lower() == ROOT.lower(), js['dir'])
g = row(js, '@Good') or {}
check('folder with addon.json: ok, name, authors, version, role', g.get('ok') and g.get('name') == 'Good Addon' and g.get('authors') == ['Ann', 'Bob'] and g.get('version') == '1.2.0' and g.get('role') == 'content', g)
check('a link off steamcommunity.com / github.com is dropped, the Workshop id gives one', g.get('url') == 'https://steamcommunity.com/sharedfiles/filedetails/?id=123456' and g.get('source') == 'https://github.com/a/b', g)
check('source with userinfo (github.com:x@evil.example): dropped', (row(js, '@LinkAt') or {}).get('source', '') == '' and (row(js, '@LinkAt2') or {}).get('source', '') == '', (row(js, '@LinkAt'), row(js, '@LinkAt2')))
check('source with a ":" that is not a port: dropped', (row(js, '@LinkPort') or {}).get('source', '') == '', row(js, '@LinkPort'))
check('source with a real port: kept', (row(js, '@LinkOk') or {}).get('source') == 'https://github.com:443/a/b', row(js, '@LinkOk'))
check('a PBO with a product header (Vers entry) is read past it', (row(js, '@Vers') or {}).get('ok') is True, row(js, '@Vers'))
check('no CfgEEMCompat: not-addon', (row(js, '@Plain') or {}).get('reason') == 'not-addon', row(js, '@Plain'))
check('only CfgEEMCompatOfficial: not-addon', (row(js, '@Official') or {}).get('reason') == 'not-addon', row(js, '@Official'))
check('eem.pbo inside: is-eem', (row(js, '@Eem') or {}).get('reason') == 'is-eem', row(js, '@Eem'))
c = row(js, '@Code') or {}
check('scripts in the PBO: code=true, meta.cpp name and id', c.get('ok') and c.get('code') is True and c.get('name') == 'Code Mod' and c.get('workshopId') == '987654', c)
check('no scripts: code=false', g.get('code') is False, g)
check('a name a -mod= line cannot carry: bad-name', (row(js, '@Bad;Name') or {}).get('reason') == 'bad-name', row(js, '@Bad;Name'))
z = row(js, '@Zipped') or {}
check('stored zip unpacked into @Zipped, new, from zip', z.get('ok') and z.get('new') and z.get('from') == 'zip', z)
check('only the mod folder of the zip is unpacked', os.path.isfile(os.path.join(ROOT, '@Zipped', 'readme.txt')) and not os.path.exists(os.path.join(ROOT, 'notes.txt')))
check('an unpacked zip moves to .zips', os.path.isfile(os.path.join(ROOT, '.zips', 'stored.zip')) and not os.path.exists(os.path.join(ROOT, 'stored.zip')))
d = row(js, '@Deflated') or {}
ok = d.get('ok') and open(os.path.join(ROOT, '@Deflated', 'data', 'big.bin'), 'rb').read() == big if d.get('ok') else False
check('deflated zip unpacked byte for byte', ok, d)
check('zip with ../ : unsafe-name, nothing outside', (row(js, 'evil.zip') or {}).get('reason') == 'unsafe-name' and not os.path.exists(os.path.join(LAD, 'EEM', 'outside.txt')) and not os.path.exists(os.path.join(ROOT, '@E')), row(js, 'evil.zip'))
check('zip without CfgEEMCompat: not-addon, nothing kept', (row(js, 'plain.zip') or {}).get('reason') == 'not-addon' and not os.path.exists(os.path.join(ROOT, '@P')), row(js, 'plain.zip'))
check('not a zip: bad-zip', (row(js, 'broken.zip') or {}).get('reason') == 'bad-zip', row(js, 'broken.zip'))
check('encrypted zip: bad-zip', (row(js, 'enc.zip') or {}).get('reason') == 'bad-zip', row(js, 'enc.zip'))
for zn, why in (('device.zip', 'a device name (NUL.txt)'), ('twice.zip', 'two entries one file once case is folded'), ('trail.zip', 'a name ending with a dot')):
    r = row(js, zn) or {}
    check('zip with %s: unsafe-name up front, nothing unpacked' % why, r.get('reason') == 'unsafe-name' and not any(n.startswith(('@Dev', '@Twice', '@Trail')) for n in os.listdir(ROOT)), r)
check('refused zips stay where they are', os.path.isfile(os.path.join(ROOT, 'evil.zip')))
check('no staging folder left behind', not any(n.startswith('.import-') for n in os.listdir(ROOT)), os.listdir(ROOT))
check('not started with -mod=: onLine false', g.get('onLine') is False, g)

# 3. Add from a path: a folder copied, then again (exists); a zip from outside; bad paths.
src = os.path.join(TMP, 'src', '@My Addon')
mod(src, [('m.pbo', COMPAT)])
st, js = run('addons.add', src)
a = (js or {}).get('add', {})
check('add a folder: copied as @My_Addon, new', (js or {}).get('hasAdd') and a.get('ok') and a.get('new') and a.get('folder') == '@My_Addon' and os.path.isdir(os.path.join(ROOT, '@My_Addon')), st[:300])
check('the source folder is left alone', os.path.isdir(src))
st, js = run('addons.add', src)
check('add the same again: exists', (js or {}).get('add', {}).get('reason') == 'exists', st[:300])
zp = os.path.join(TMP, 'src', 'other.zip'); zipf(zp, [('@Other/addons/o.pbo', COMPAT)], zipfile.ZIP_DEFLATED)
st, js = run('addons.add', '"' + zp + '"')
check('add a zip from a path: unpacked, the zip stays', (js or {}).get('add', {}).get('ok') and os.path.isfile(zp) and os.path.isdir(os.path.join(ROOT, '@Other')), st[:300])
st, js = run('addons.add', os.path.join(TMP, 'nope'))
check('a path that does not exist: not-found', (js or {}).get('add', {}).get('reason') == 'not-found', st[:300])
plain = os.path.join(TMP, 'src', '@Plainy'); mod(plain, [('p.pbo', PLAIN)])
st, js = run('addons.add', plain)
check('add a folder that is not an addon: not-addon, nothing copied', (js or {}).get('add', {}).get('reason') == 'not-addon' and not os.path.exists(os.path.join(ROOT, '@Plainy')), st[:300])
check('a relative path: error:bad-path', call('addons.add', 'relative\\x') == 'error:bad-path')
check('an empty path: error:bad-path', call('addons.add', '') == 'error:bad-path')

# 4. A small buffer: the answer stays valid JSON and counts what it left out.
st = call('addons.status', size=1500)
try:
    small = json.loads(st[5:]); okj = st.startswith('done|') and small['more'] > 0 and len(st) < 1500
except Exception as e:
    okj = False
check('small buffer: valid JSON, rows left out counted in more', okj, st[:120])

# 4b. Every entry name of the shared vector file (the app runs the same file in eem-common names.rs).
FIX = os.path.join(HERE, '..', 'tests', 'fixtures', 'entry_names.json')
check('without the test hook, addons.nameCheck is refused', call('addons.nameCheck', 'a') == 'error:refused')
ctypes.windll.kernel32.SetEnvironmentVariableW('EEM_EXT_TEST', '1')
cases = json.load(open(FIX, encoding='utf-8'))['cases']
wrong = [(c['name'][:40], c['ok']) for c in cases if (call('addons.nameCheck', c['name']) == 'ok') != c['ok']]
check('entry_names.json: every one of %d names gets its verdict' % len(cases), not wrong and len(cases) > 40, wrong)
ctypes.windll.kernel32.SetEnvironmentVariableW('EEM_EXT_TEST', None)

# 5. The preview latch refuses the commands that write or open.
call('preview.state', '1')
check('preview: addons.check refused', call('addons.check') == 'error:preview')
check('preview: addons.add refused', call('addons.add', src) == 'error:preview')
check('preview: addons.open refused', call('addons.open') == 'error:preview')
call('preview.state', '0')
check('addons.dir answers the folder', call('addons.dir').lower() == ROOT.lower())

shutil.rmtree(TMP, ignore_errors=True)
print('addons selftest: %d failure(s)' % fails)
sys.exit(1 if fails else 0)
