#!/usr/bin/env python3
"""Minimal unsigned PBO packer for EEM (no Arma 3 Tools needed).

Usage:
    python tools/pack_pbo.py [addon_dir] [out_pbo]

Defaults: addon/ -> build/@EEM/addons/eem.pbo
Also ships the extension: build/dll/EEM_x64.dll -> <mod>/EEM_x64.dll (the root of
the mod folder, where Arma loads callExtension DLLs from). Nothing is ever
written to the Arma root.
Reads optional addon/$PBOPREFIX$ for the prefix file content (default: pbo stem).

Format: uncompressed entries, empty terminator entry, concatenated data.
Unsigned PBOs load fine in local Eden/SP; servers with verifySignatures=2
require .bisign (use Arma 3 Tools DSSignFile for release builds).
"""
import os
import shutil
import struct
import hashlib
import sys
import time

HEADER = struct.Struct('<5I')  # packing, origsize, reserved, timestamp, datasize


def collect(root):
    files = []
    for dirpath, _dirnames, filenames in os.walk(root):
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, root).replace(os.sep, '\\')
            if rel == '$PBOPREFIX$':
                continue  # emitted first, explicitly
            with open(full, 'rb') as f:
                files.append((rel, f.read()))
    files.sort(key=lambda t: t[0].lower())
    prefix_path = os.path.join(root, '$PBOPREFIX$')
    if os.path.isfile(prefix_path):
        with open(prefix_path, 'rb') as f:
            prefix = f.read().decode('utf-8').strip()
    else:
        prefix = None
    return files, prefix


def pack(addon_dir, out_pbo, prefix_default='eem'):
    files, prefix = collect(addon_dir)
    prefix = prefix or prefix_default
    # BI/DSSignFile-compatible header: a product entry (packing=0x56657273, "sreV")
    # carrying properties, followed by normal file entries. Emitting only a
    # $PBOPREFIX$ file entry makes DSSignFile reject the PBO with "Cannot get the hash".
    blob = bytearray()
    blob += b'\x00' + HEADER.pack(0x56657273, 0, 0, 0, 0)
    blob += b'prefix\x00' + prefix.encode('utf-8') + b'\x00\x00'
    for name, data in files:
        blob += name.encode('ascii', errors='replace') + b'\x00'
        blob += HEADER.pack(0, len(data), 0, 0, len(data))
    blob += b'\x00' + HEADER.pack(0, 0, 0, 0, 0)  # terminator
    for _name, data in files:
        blob += data
    # Trailing checksum (0x00 + SHA-1 of everything before it). DSSignFile reads it and
    # answers "Cannot get the hash" when it is missing.
    blob += bytes(1) + hashlib.sha1(bytes(blob)).digest()
    os.makedirs(os.path.dirname(os.path.abspath(out_pbo)), exist_ok=True)
    with open(out_pbo, 'wb') as f:
        f.write(blob)
    print(f'packed {len(files)} files (prefix={prefix}) -> {out_pbo} '
          f'({len(blob)} bytes)')


def build(addon_dir, out_pbo, force_autotest=False):
    """Copy addon to a staging dir (optionally forcing the autotest hook),
    then pack."""
    import shutil
    import tempfile
    stage = tempfile.mkdtemp(prefix='eem_stage_')
    try:
        for entry in os.listdir(addon_dir):
            src = os.path.join(addon_dir, entry)
            dst = os.path.join(stage, entry)
            if os.path.isdir(src):
                shutil.copytree(src, dst)
            else:
                shutil.copy2(src, dst)
        if force_autotest:
            init = os.path.join(stage, 'scripts', 'init3DEN.sqf')
            with open(init, 'r', encoding='utf-8') as f:
                text = f.read()
            old = 'if (!isNil "_at" && {_at isEqualTo 1}) then {'
            assert old in text, 'autotest hook not found in init3DEN.sqf'
            text = text.replace(old, 'if (true) then { // FORCED by --force-autotest (test build only)')
            with open(init, 'w', encoding='utf-8') as f:
                f.write(text)
            print('force-autotest: hook enabled unconditionally')
        pack(stage, out_pbo)
    finally:
        shutil.rmtree(stage, ignore_errors=True)


DLL_NAME = 'EEM_x64.dll'


def ship_dll(out_pbo, base):
    """Copy the built extension into the mod folder next to addons/.

    The DLL used to live only in build/dll and, by hand, in the Arma root. The
    mod folder shipped without it, so a launcher install produced a mod whose
    every callExtension failed ('server OFFLINE' while the server ran), and a
    stale root copy shadowed whatever was built. The DLL is now part of the mod.
    Returns True when it was copied.
    """
    src = os.path.join(base, 'build', 'dll', DLL_NAME)
    mod_dir = os.path.dirname(os.path.dirname(os.path.abspath(out_pbo)))
    if not os.path.isfile(src):
        print('WARNING: %s not found: the mod is built WITHOUT its extension, '
              'every callExtension will fail. Build extension/ first.' % src)
        return False
    dst = os.path.join(mod_dir, DLL_NAME)
    shutil.copy2(src, dst)
    print('shipped %s -> %s (%d bytes)' % (DLL_NAME, dst, os.path.getsize(dst)))
    return True


def ship_mod_files(out_pbo, base):
    """mod.cpp and its PAA images (tools/mod/*.paa) go next to addons/."""
    mod_dir = os.path.dirname(os.path.dirname(os.path.abspath(out_pbo)))
    shutil.copy2(os.path.join(base, 'tools', 'mod.cpp'), os.path.join(mod_dir, 'mod.cpp'))
    src = os.path.join(base, 'tools', 'mod')
    for fn in sorted(os.listdir(src)) if os.path.isdir(src) else []:
        if fn.endswith('.paa'):
            shutil.copy2(os.path.join(src, fn), os.path.join(mod_dir, fn))
    print('shipped mod.cpp + images -> %s' % mod_dir)


def resign(out_pbo, base):
    """A repack changes the PBO bytes, so any .bisign beside it is now wrong.

    tools/sign_pbo.cjs --after-pack re-signs with the owner's key when one is
    configured (EEM_SIGN_KEY or tools/signing.local.json, never in the repo) and
    otherwise only warns; tools/workshop.cjs then refuses the stale signature.
    Signing never blocks a local dev build.
    """
    mod_dir = os.path.dirname(os.path.dirname(os.path.abspath(out_pbo)))
    node = shutil.which('node')
    if not node:
        print('sign: node not found; run node tools/sign_pbo.cjs before a Workshop build')
        return
    import subprocess
    try:
        subprocess.run([node, os.path.join(base, 'tools', 'sign_pbo.cjs'), mod_dir, '--after-pack'], check=False, timeout=180)
    except Exception as e:  # signing is never a reason to lose a dev build
        print('sign: skipped (%s)' % e)


def warn_stale_root_dll(game_dir):
    """A DLL in the Arma root may shadow the mod's copy. Report it, never delete it."""
    stale = os.path.join(game_dir, DLL_NAME)
    if os.path.isfile(stale):
        print('WARNING: stale %s in the game root (%d bytes). It may shadow the '
              'copy shipped in the mod: delete it by hand (not touched).'
              % (stale, os.path.getsize(stale)))


def install(out, mod_name, game_dir=None):
    """Copy the built @mod folder next to the game.

    This step was manual (a Copy-Item line in docs/BUILD.md) and that is exactly
    why a whole engine run was spent testing a build from an hour earlier: the
    packer wrote build/, Arma loaded its own copy, and nothing compared the two.
    The RPT showed `<size=1.15>` errors for markup that had been deleted from the
    source two commits earlier, which is the only reason the mismatch was noticed
    at all. A build you have to remember to install is a build you will forget to
    install.
    """
    game_dir = game_dir or os.environ.get('EEM_ARMA_DIR') or \
        r'C:\Program Files (x86)\Steam\steamapps\common\Arma 3'
    if not os.path.isdir(game_dir):
        print('install: game dir not found, set EEM_ARMA_DIR  (%s)' % game_dir)
        return False
    # out is build/<mod>/addons/eem.pbo, so two dirnames up is build/<mod>.
    # Three would give build/<mod>/<mod>, which is what an extra level here
    # produced: the copy silently reported "has not been built" and installed
    # nothing, which looks exactly like the staleness it was meant to prevent.
    src = os.path.dirname(os.path.dirname(out))
    dst = os.path.join(game_dir, os.path.basename(src))
    if not os.path.isdir(src):
        print('install: %s has not been built' % mod_name)
        return False
    if os.path.isdir(dst):
        shutil.rmtree(dst, ignore_errors=True)
    shutil.copytree(src, dst)
    warn_stale_root_dll(game_dir)
    if not os.path.isfile(os.path.join(dst, DLL_NAME)):
        print('install: FAILED, %s is not in %s (no build/dll/%s to ship)'
              % (DLL_NAME, dst, DLL_NAME))
        return False
    pbo = os.path.join(dst, 'addons', 'eem.pbo')
    stamp = ''
    if os.path.isfile(pbo):
        stamp = '  (%d bytes, %s)' % (os.path.getsize(pbo),
                                      time.strftime('%H:%M:%S', time.localtime(os.path.getmtime(pbo))))
    print('install: %s -> %s%s' % (mod_name, dst, stamp))
    return True


if __name__ == '__main__':
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    force_at = '--force-autotest' in sys.argv
    want_install = '--install' in sys.argv
    addon = args[0] if len(args) > 0 else os.path.join(base, 'addon')
    if force_at:
        out = args[1] if len(args) > 1 else os.path.join(base, 'build', '@EEM-TEST', 'addons', 'eem.pbo')
    else:
        out = args[1] if len(args) > 1 else os.path.join(base, 'build', '@EEM', 'addons', 'eem.pbo')
    build(addon, out, force_at)
    ship_dll(out, base)
    ship_mod_files(out, base)
    if not force_at:
        resign(out, base)
    if want_install:
        install(out, '@EEM-TEST' if force_at else '@EEM')
