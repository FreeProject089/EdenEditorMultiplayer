import ctypes, glob, os, shutil, subprocess, sys, tempfile

# Out-of-engine test of what the extension trusts to START (Windows, 64-bit Python).
#   python extension/trust_selftest.py [path\to\EEM_x64.dll]
# The app the game opens (app.open, also the server.start fallback and tunnel.start's cloudflared) comes from this
# mod's own bin\ folder or the installer's folder, never from another Workshop item: any subscribed item can ship
# addons\eem.pbo and a bin\EEM.exe with a higher FileVersion. The DLL finds the game folder from the process
# executable, so the check runs in a child: a small host program built in a scratch "game" folder, loading a copy
# of the DLL from "<game>\@EEM". EEM_OPEN_CAPTURE records what app.open WOULD start; nothing is launched.
# Not proven here: the real game layout, and an EEM.exe installed by the installer on this PC (it may be picked,
# which is fine: it is a trusted place).
HERE = os.path.dirname(os.path.abspath(__file__))

# The child: a small host program compiled here (a copied Store Python cannot load its own modules).
HOST_C = r"""
#include <windows.h>
#include <stdio.h>
typedef int (__stdcall *Fn)(char *, int, const char *, const char **, int);
int main(int argc, char **argv) {
    if (argc < 2) return 2;
    HMODULE h = LoadLibraryA(argv[1]);
    if (!h) { printf("noload %lu", GetLastError()); return 3; }
    Fn f = (Fn)GetProcAddress(h, "RVExtensionArgs");
    if (!f) { printf("noproc"); return 4; }
    char out[1024] = {0};
    const char *args[1] = { "" };
    f(out, sizeof(out), "app.open", args, 0);
    printf("%s", out);
    return 0;
}
"""
def build_host(out_dir):
    vswhere = os.path.join(os.environ.get('ProgramFiles(x86)', r'C:\Program Files (x86)'), 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
    roots = []
    if os.path.exists(vswhere):
        try: roots = subprocess.run([vswhere, '-all', '-products', '*', '-property', 'installationPath'], capture_output=True, text=True, timeout=30).stdout.split('\n')
        except Exception: roots = []
    for r in [x.strip() for x in roots if x.strip()]:
        vc = os.path.join(r, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')
        if not os.path.exists(vc) or not glob.glob(os.path.join(r, 'VC', 'Tools', 'MSVC', '*', 'bin', 'Hostx64', 'x64', 'cl.exe')): continue
        open(os.path.join(out_dir, 'host.c'), 'w').write(HOST_C)
        subprocess.run('call "%s" >nul && cl /nologo /O1 host.c /Fe:host.exe >nul' % vc, shell=True, cwd=out_dir, capture_output=True, text=True, timeout=300)
        if os.path.exists(os.path.join(out_dir, 'host.exe')): return os.path.join(out_dir, 'host.exe')
    return ''

DLL = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, '..', 'build', 'dll', 'EEM_x64.dll'))
fails = 0
def check(name, cond, detail=''):
    global fails
    print(('PASS ' if cond else 'FAIL ') + name + ('' if cond else '  ' + str(detail)))
    if not cond: fails += 1

tmp = tempfile.mkdtemp(prefix='eem-trust-')
game = os.path.join(tmp, 'game')
os.makedirs(game)
# The real interpreter (sys.executable can be a Store alias that cannot be copied).
PYEXE = os.path.join(sys.base_prefix, 'python.exe')
if not os.path.exists(PYEXE): PYEXE = sys.executable
host = build_host(game)
if not host:
    print('SKIP no MSVC with cl.exe on this PC: the host program cannot be built')
    print('RESULT SKIPPED')
    sys.exit(0)
mod = os.path.join(game, '@EEM')
os.makedirs(os.path.join(mod, 'addons'))
shutil.copy2(DLL, os.path.join(mod, 'EEM_x64.dll'))
open(os.path.join(mod, 'addons', 'eem.pbo'), 'wb').write(b'pbo')
# Another Workshop item that also ships addons\eem.pbo and an "EEM.exe" with a high FileVersion (this Python's).
evil = os.path.join(game, '!Workshop', '@notEEM')
os.makedirs(os.path.join(evil, 'addons')); os.makedirs(os.path.join(evil, 'bin'))
open(os.path.join(evil, 'addons', 'eem.pbo'), 'wb').write(b'pbo')
shutil.copy2(PYEXE, os.path.join(evil, 'bin', 'EEM.exe'))

def run(tag):
    cap = os.path.join(tmp, 'opened-%s.txt' % tag)
    env = dict(os.environ, EEM_OPEN_CAPTURE=cap)
    p = subprocess.run([host, os.path.join(mod, 'EEM_x64.dll')], env=env, capture_output=True, text=True, timeout=60)
    got = open(cap, encoding='utf-8', errors='replace').read().strip() if os.path.exists(cap) else ''
    return p.stdout.strip(), got, p.stderr.strip()[-300:]

ans, got, err = run('evil')
check('child ran app.open', ans in ('app', 'download'), (ans, err))
check('an EEM.exe in another Workshop item is never started', '!workshop' not in got.lower(), got)
# The official layout still works: the mod's own bin\EEM.exe (Workshop or local mod folder alike: next to the DLL).
os.makedirs(os.path.join(mod, 'bin'))
shutil.copy2(PYEXE, os.path.join(mod, 'bin', 'EEM.exe'))
ans, got, err = run('bundled')
check('the mod\'s own bin\\EEM.exe is started', got.lower() == ('app ' + os.path.join(mod, 'bin', 'EEM.exe')).lower(), (got, err))
shutil.rmtree(tmp, ignore_errors=True)
print('RESULT ' + ('OK' if fails == 0 else 'FAILED'))
sys.exit(1 if fails else 0)
