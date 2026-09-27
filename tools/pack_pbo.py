#!/usr/bin/env python3
"""Minimal unsigned PBO packer for EEM (no Arma 3 Tools needed).

Usage:
    python tools/pack_pbo.py [addon_dir] [out_pbo]

Defaults: addon/ -> build/@EEM/addons/eem.pbo
Reads optional addon/$PBOPREFIX$ for the prefix file content (default: pbo stem).

Format: uncompressed entries, empty terminator entry, concatenated data.
Unsigned PBOs load fine in local Eden/SP; servers with verifySignatures=2
require .bisign (use Arma 3 Tools DSSignFile for release builds).
"""
import os
import struct
import sys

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
    entries = [('$PBOPREFIX$', prefix.encode('utf-8'))] + files
    blob = bytearray()
    for name, data in entries:
        blob += name.encode('ascii', errors='replace') + b'\x00'
        blob += HEADER.pack(0, len(data), 0, 0, len(data))
    blob += b'\x00' + HEADER.pack(0, 0, 0, 0, 0)  # terminator
    for _name, data in entries:
        blob += data
    os.makedirs(os.path.dirname(os.path.abspath(out_pbo)), exist_ok=True)
    with open(out_pbo, 'wb') as f:
        f.write(blob)
    print(f'packed {len(files)} files (+$PBOPREFIX$={prefix}) -> {out_pbo} '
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


if __name__ == '__main__':
    base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    force_at = '--force-autotest' in sys.argv
    addon = args[0] if len(args) > 0 else os.path.join(base, 'addon')
    if force_at:
        out = args[1] if len(args) > 1 else os.path.join(base, 'build', '@EEM-TEST', 'addons', 'eem.pbo')
    else:
        out = args[1] if len(args) > 1 else os.path.join(base, 'build', '@EEM', 'addons', 'eem.pbo')
    build(addon, out, force_at)
