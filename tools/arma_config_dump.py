#!/usr/bin/env python3
"""Read-only Arma 3 PBO reader and raP (rapified config.bin) to text converter.

  python tools/arma_config_dump.py <pbo> [--entry config.bin] [--out dir]
  python tools/arma_config_dump.py <pbo> --list

Without --entry every config.bin / config.cpp in the PBO is converted. With
--out the text goes to <dir>/<pboname>__<entry>.cpp, otherwise to stdout.
Nothing is ever written next to the PBO: the game install is only READ.
No dependency. Format: PBO = entries (name\0, method, origSize, reserved,
timestamp, dataSize), the first one may be a 'Vers' product entry carrying
key/value properties; raP = "\0raP" header, class bodies, arrays, extern and
delete markers (community wiki "Raw File Format - raP"). Compressed ('Cprs')
entries are not supported (config.bin is stored plain in all Arma 3 PBOs
checked 2026-10-06); they are skipped with a message.
Re-run after a game update to see what changed, e.g. diff the two outputs.
"""
import os
import struct
import sys


def read_pbo(path):
    with open(path, 'rb') as f:
        data = f.read()
    pos = 0
    entries = []
    props = {}
    n = len(data)
    while pos < n:
        e = data.index(b'\0', pos)
        name = data[pos:e].decode('latin-1')
        pos = e + 1
        method, osz, _res, _ts, dsz = struct.unpack_from('<IIIII', data, pos)
        pos += 20
        if name == '' and method == 0x56657273:  # 'Vers' product entry
            while True:
                e = data.index(b'\0', pos)
                k = data[pos:e].decode('latin-1')
                pos = e + 1
                if k == '':
                    break
                e = data.index(b'\0', pos)
                props[k] = data[pos:e].decode('latin-1')
                pos = e + 1
            continue
        if name == '':
            break
        entries.append([name, method, osz, dsz])
    off = pos
    for ent in entries:
        ent.append(off)
        off += ent[3]
    return data, entries, props


def cstr(b, p):
    e = b.index(b'\0', p)
    return b[p:e].decode('latin-1'), e + 1


def cint(b, p):
    # raP "compressed integer": 7 bits per byte, low bits first, high bit set
    # means another byte follows. Used for every count in the file.
    v = 0
    s = 0
    while True:
        c = b[p]
        p += 1
        v |= (c & 0x7F) << s
        s += 7
        if not c & 0x80:
            return v, p


def fmt_val(t, v):
    if t == 0:
        return '"' + v.replace('"', '""') + '"'
    if t == 1:
        return repr(round(v, 6)) if v != int(v) else str(int(v)) if abs(v) < 1e9 else repr(v)
    return str(v)


def read_elem(b, p):
    t = b[p]
    p += 1
    if t == 0:
        s, p = cstr(b, p)
        return fmt_val(0, s), p
    if t == 1:
        return fmt_val(1, struct.unpack_from('<f', b, p)[0]), p + 4
    if t == 2:
        return str(struct.unpack_from('<i', b, p)[0]), p + 4
    if t == 3:
        c, p = cint(b, p)
        out = []
        for _ in range(c):
            v, p = read_elem(b, p)
            out.append(v)
        return '{' + ', '.join(out) + '}', p
    if t == 4:
        s, p = cstr(b, p)
        return s, p
    raise ValueError('bad array element type %d' % t)


def read_class(b, p, name, out, depth):
    ind = '    ' * depth
    inh, p = cstr(b, p)
    cnt, p = cint(b, p)
    head = 'class %s' % name if name is not None else None
    if head and inh:
        head += ' : ' + inh
    if head:
        out.append(ind + head + ' {')
        depth += 1
        ind = '    ' * depth
    for _ in range(cnt):
        t = b[p]
        p += 1
        if t == 0:
            nm, p = cstr(b, p)
            off = struct.unpack_from('<I', b, p)[0]
            p += 4
            read_class(b, off, nm, out, depth)
        elif t == 1:
            st = b[p]
            p += 1
            nm, p = cstr(b, p)
            if st == 0:
                v, p = cstr(b, p)
                out.append('%s%s = %s;' % (ind, nm, fmt_val(0, v)))
            elif st == 1:
                v = struct.unpack_from('<f', b, p)[0]
                p += 4
                out.append('%s%s = %s;' % (ind, nm, fmt_val(1, v)))
            elif st == 2:
                v = struct.unpack_from('<i', b, p)[0]
                p += 4
                out.append('%s%s = %d;' % (ind, nm, v))
            else:
                raise ValueError('bad value subtype %d' % st)
        elif t == 2 or t == 5:
            # 5 is an array with a flag word in front: 1 means `+=`, 2 means `-=`.
            op = '='
            if t == 5:
                fl = struct.unpack_from('<I', b, p)[0]
                p += 4
                op = '+=' if fl == 1 else '-=' if fl == 2 else '='
            nm, p = cstr(b, p)
            c, p = cint(b, p)
            vs = []
            for _ in range(c):
                v, p = read_elem(b, p)
                vs.append(v)
            out.append('%s%s[] %s {%s};' % (ind, nm, op, ', '.join(vs)))
        elif t == 3:
            nm, p = cstr(b, p)
            out.append('%sclass %s;' % (ind, nm))
        elif t == 4:
            nm, p = cstr(b, p)
            out.append('%sdelete %s;' % (ind, nm))
        else:
            raise ValueError('bad entry type %d at %d' % (t, p))
    if head:
        out.append('    ' * (depth - 1) + '};')


def derap(blob):
    if blob[:4] != b'\0raP':
        return blob.decode('latin-1')  # already text (config.cpp)
    out = []
    # The 16-byte header is the signature, two constant ints and the offset of
    # the enum table (not dumped). The root class body starts right after it.
    read_class(blob, 16, None, out, 0)
    return '\n'.join(out) + '\n'


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    pbo = argv[1]
    entry = None
    outdir = None
    lst = '--list' in argv
    if '--entry' in argv:
        entry = argv[argv.index('--entry') + 1].lower()
    if '--out' in argv:
        outdir = argv[argv.index('--out') + 1]
    data, entries, props = read_pbo(pbo)
    if lst:
        print('props', props)
        for e in entries:
            print('%8d %s' % (e[3], e[0]))
        return 0
    base = os.path.splitext(os.path.basename(pbo))[0]
    for name, method, osz, dsz, off in entries:
        low = name.lower().replace(chr(92), '/')
        leaf = low.split('/')[-1]
        if entry is not None:
            if low != entry and leaf != entry:
                continue
        elif leaf not in ('config.bin', 'config.cpp'):
            continue
        if method != 0:
            sys.stderr.write('skip %s: packing method %#x not supported\n' % (name, method))
            continue
        text = derap(data[off:off + dsz])
        if outdir:
            os.makedirs(outdir, exist_ok=True)
            fn = os.path.join(outdir, '%s__%s.cpp' % (base, low.replace('/', '_')))
            with open(fn, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)
            print('wrote', fn, len(text))
        else:
            sys.stdout.write(text)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
