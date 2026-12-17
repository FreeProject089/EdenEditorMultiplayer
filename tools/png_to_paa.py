"""PNG -> PAA (DXT5 by default, type 0xFF05; --argb for ARGB8888). Needs Pillow, nothing else.

    python tools/png_to_paa.py in.png out.paa           write DXT5
    python tools/png_to_paa.py in.png out.paa --argb    write ARGB8888 (not used by the repo any more)
    python tools/png_to_paa.py --read out.paa           decode it back and print the header

tools/gen_icons.py and tools/gen_logo.py import it and call encode().

Layout (Bohemia wiki, "PAA File Format"):
    u16 type            0xFF05 = DXT5 (what Arma Tools writes and what the vanilla UI
                        textures use), 0x8888 = ARGB8888 (stored B,G,R,A per pixel)
    tags                'GGAT' + name(4) + u32 length + data:
                        CGVA average colour, CXAM max colour, GALF flags,
                        SFFO u32[16] mip offsets (absolute, 0 = unused)
    u16 palette count   0
    mips                u16 width, u16 height, u24 byte length, data  (x N)
    u16 0 + 4 bytes     end of mips (vanilla files carry six zero bytes)
Width and height must be powers of two. The header layout and the mip framing were
compared byte for byte with a vanilla file (3den.pbo, Display3DEN\\ToolBar\\flashlight_off_ca.paa:
type FF05, tags CGVA/CXAM/GALF/SFFO, uncompressed DXT5 mips 64,32,16,8,4). The engine
itself was NOT run on the output: --read only proves the file matches that layout.
"""
import struct
import sys


def _pow2(n):
    return n > 0 and (n & (n - 1)) == 0


def _c565(r, g, b):
    return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)


def _from565(c):
    r, g, b = (c >> 11) & 31, (c >> 5) & 63, c & 31
    return ((r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2))


def _dxt5_block(px):
    """px: 16 (r,g,b,a) tuples, row-major 4x4. Returns the 16 byte DXT5 block."""
    al = [p[3] for p in px]
    a0, a1 = max(al), min(al)          # a0 >= a1: 8-value interpolation mode
    if a0 == a1:
        aidx = [0] * 16
    else:
        pal = [a0, a1] + [((7 - i) * a0 + i * a1) // 7 for i in range(1, 7)]
        aidx = [min(range(8), key=lambda k: abs(pal[k] - a)) for a in al]
    abits = 0
    for i, v in enumerate(aidx):
        abits |= v << (3 * i)
    # colour: bounding-box endpoints (the icons are one hue plus alpha, so this is enough)
    lo = [min(p[c] for p in px) for c in range(3)]
    hi = [max(p[c] for p in px) for c in range(3)]
    c0, c1 = _c565(*hi), _c565(*lo)
    if c0 < c1:
        c0, c1 = c1, c0
    cidx = [0] * 16
    if c0 != c1:
        e0, e1 = _from565(c0), _from565(c1)
        pal = [e0, e1,
               tuple((2 * e0[k] + e1[k]) // 3 for k in range(3)),
               tuple((e0[k] + 2 * e1[k]) // 3 for k in range(3))]
        cidx = [min(range(4), key=lambda j: sum((pal[j][k] - p[k]) ** 2 for k in range(3))) for p in px]
    cbits = 0
    for i, v in enumerate(cidx):
        cbits |= v << (2 * i)
    return (bytes([a0, a1]) + abits.to_bytes(6, 'little')
            + struct.pack('<HH', c0, c1) + cbits.to_bytes(4, 'little'))


def _dxt5(im):
    w, h = im.size
    pix = im.load()
    out = bytearray()
    for by in range(0, h, 4):
        for bx in range(0, w, 4):
            blk = [pix[min(bx + x, w - 1), min(by + y, h - 1)] for y in range(4) for x in range(4)]
            out += _dxt5_block(blk)
    return bytes(out)


def _undxt5(data, w, h):
    out = bytearray(w * h * 4)
    p = 0
    for by in range(0, h, 4):
        for bx in range(0, w, 4):
            a0, a1 = data[p], data[p + 1]
            abits = int.from_bytes(data[p + 2:p + 8], 'little')
            c0, c1 = struct.unpack_from('<HH', data, p + 8)
            cbits = int.from_bytes(data[p + 12:p + 16], 'little')
            p += 16
            if a0 > a1:
                ap = [a0, a1] + [((7 - i) * a0 + i * a1) // 7 for i in range(1, 7)]
            else:
                ap = [a0, a1] + [((5 - i) * a0 + i * a1) // 5 for i in range(1, 5)] + [0, 255]
            e0, e1 = _from565(c0), _from565(c1)
            cp = [e0, e1, tuple((2 * e0[k] + e1[k]) // 3 for k in range(3)),
                  tuple((e0[k] + 2 * e1[k]) // 3 for k in range(3))]
            for i in range(16):
                x, y = bx + (i & 3), by + (i >> 2)
                if x >= w or y >= h:
                    continue
                c = cp[(cbits >> (2 * i)) & 3]
                o = (y * w + x) * 4
                out[o:o + 4] = bytes([c[0], c[1], c[2], ap[(abits >> (3 * i)) & 7]])
    return bytes(out)


def encode(png_path, fmt='dxt5'):
    from PIL import Image
    im = Image.open(png_path).convert('RGBA')
    w, h = im.size
    if not (_pow2(w) and _pow2(h)):
        raise SystemExit('size %dx%d is not a power of two' % (w, h))
    mips = []
    cur = im
    lim = 4 if fmt == 'dxt5' else 1   # like Arma Tools: DXT chains stop at 4x4
    while True:
        mips.append(cur)
        if min(cur.size) <= lim or len(mips) == 16:
            break
        cur = cur.resize((max(1, cur.size[0] // 2), max(1, cur.size[1] // 2)), Image.LANCZOS)
    raw = im.tobytes()
    n = max(1, len(raw) // 4)
    avg = [sum(raw[i::4]) // n for i in range(4)]
    mx = [max(raw[i::4]) for i in range(4)]
    bgra = lambda c: bytes([c[2], c[1], c[0], c[3]])
    head_len = 2 + (12 + 4) + (12 + 4) + (12 + 4) + (12 + 64) + 2
    offsets, pos, body = [], head_len, b''
    for m in mips:
        mw, mh = m.size
        if fmt == 'dxt5':
            data = _dxt5(m)
        else:
            px = m.tobytes()
            buf = bytearray(len(px))
            buf[0::4], buf[1::4], buf[2::4], buf[3::4] = px[2::4], px[1::4], px[0::4], px[3::4]
            data = bytes(buf)
        offsets.append(pos)
        chunk = struct.pack('<HH', mw, mh) + struct.pack('<I', len(data))[:3] + data
        body += chunk
        pos += len(chunk)
    offsets += [0] * (16 - len(offsets))
    out = struct.pack('<H', 0xFF05 if fmt == 'dxt5' else 0x8888)
    out += b'GGATCGVA' + struct.pack('<I', 4) + bgra(avg)
    out += b'GGATCXAM' + struct.pack('<I', 4) + bgra(mx)
    out += b'GGATGALF' + struct.pack('<I', 4) + struct.pack('<I', 1)
    out += b'GGATSFFO' + struct.pack('<I', 64) + struct.pack('<16I', *offsets)
    out += struct.pack('<H', 0)
    assert len(out) == head_len, (len(out), head_len)
    return out + body + b'\0' * 6


def read(path):
    """Independent reader: returns (type, tags, [(w, h, rgba bytes)]). Raises on any mismatch."""
    b = open(path, 'rb').read()
    typ = struct.unpack_from('<H', b, 0)[0]
    if typ not in (0x8888, 0xFF05):
        raise ValueError('type 0x%04x, neither ARGB8888 nor DXT5' % typ)
    p, tags = 2, {}
    while b[p:p + 4] == b'GGAT':
        name = b[p + 4:p + 8].decode('ascii')
        ln = struct.unpack_from('<I', b, p + 8)[0]
        tags[name] = b[p + 12:p + 12 + ln]
        p += 12 + ln
    if struct.unpack_from('<H', b, p)[0] != 0:
        raise ValueError('palette not empty')
    p += 2
    offs = struct.unpack('<16I', tags['SFFO'])
    mips, k = [], 0
    while True:
        w = struct.unpack_from('<H', b, p)[0]
        if w == 0:
            p += 2
            break
        if w & 0x8000:
            raise ValueError('LZO-compressed mip (written only by Arma Tools)')
        if offs[k] != p:
            raise ValueError('mip %d offset %d != %d' % (k, offs[k], p))
        h = struct.unpack_from('<H', b, p + 2)[0]
        ln = int.from_bytes(b[p + 4:p + 7], 'little')
        d = b[p + 7:p + 7 + ln]
        if typ == 0xFF05:
            want = max(1, (w + 3) // 4) * max(1, (h + 3) // 4) * 16
            if ln != want:
                raise ValueError('mip %d length %d != %d' % (k, ln, want))
            mips.append((w, h, _undxt5(d, w, h)))
        else:
            if ln != w * h * 4:
                raise ValueError('mip %d length %d != %d' % (k, ln, w * h * 4))
            rgba = bytearray(ln)
            rgba[0::4], rgba[1::4], rgba[2::4], rgba[3::4] = d[2::4], d[1::4], d[0::4], d[3::4]
            mips.append((w, h, bytes(rgba)))
        p += 7 + ln
        k += 1
    if len(b) - p not in (0, 4):
        raise ValueError('%d trailing bytes' % (len(b) - p))
    return typ, tags, mips


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != '--argb']
    if len(args) == 2 and args[0] == '--read':
        t, tg, m = read(args[1])
        print('PAA type 0x%04x, tags %s, mips %s' % (t, sorted(tg), [(w, h) for w, h, _ in m]))
    elif len(args) == 2:
        data = encode(args[0], 'argb' if '--argb' in sys.argv else 'dxt5')
        open(args[1], 'wb').write(data)
        print('%s: %d bytes' % (args[1], len(data)))
    else:
        raise SystemExit(__doc__)
