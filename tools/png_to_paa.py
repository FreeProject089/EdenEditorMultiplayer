"""PNG -> PAA (ARGB8888, uncompressed, full mip chain). Needs Pillow, nothing else.

    python tools/png_to_paa.py in.png out.paa        write
    python tools/png_to_paa.py --read out.paa        decode it back and print the header

Layout (Bohemia wiki, "PAA File Format"):
    u16 type            0x8888 = ARGB8888 (stored B,G,R,A per pixel)
    tags                'GGAT' + name(4) + u32 length + data:
                        CGVA average colour, CXAM max colour, GALF flags,
                        SFFO u32[16] mip offsets (absolute, 0 = unused)
    u16 palette count   0
    mips                u16 width, u16 height, u24 byte length, data  (x N)
    u16 0               end of mips
Width and height must be powers of two. This is NOT verified inside the engine
(no Arma Tools here): tools/png_to_paa.py --read only proves the file matches
this description. If the game rejects it, swap in a DXT5 file made by Arma
Tools' ImageToPAA; the file names stay the same.
"""
import struct
import sys


def _pow2(n):
    return n > 0 and (n & (n - 1)) == 0


def encode(png_path):
    from PIL import Image
    im = Image.open(png_path).convert('RGBA')
    w, h = im.size
    if not (_pow2(w) and _pow2(h)):
        raise SystemExit('size %dx%d is not a power of two' % (w, h))
    mips = []
    cur = im
    while True:
        mips.append(cur)
        if cur.size == (1, 1) or len(mips) == 16:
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
        px = m.tobytes()
        data = bytearray(len(px))
        data[0::4], data[1::4], data[2::4], data[3::4] = px[2::4], px[1::4], px[0::4], px[3::4]
        offsets.append(pos)
        chunk = struct.pack('<HH', mw, mh) + struct.pack('<I', len(data))[:3] + bytes(data)
        body += chunk
        pos += len(chunk)
    offsets += [0] * (16 - len(offsets))
    out = struct.pack('<H', 0x8888)
    out += b'GGATCGVA' + struct.pack('<I', 4) + bgra(avg)
    out += b'GGATCXAM' + struct.pack('<I', 4) + bgra(mx)
    out += b'GGATGALF' + struct.pack('<I', 4) + struct.pack('<I', 0)
    out += b'GGATSFFO' + struct.pack('<I', 64) + struct.pack('<16I', *offsets)
    out += struct.pack('<H', 0)
    assert len(out) == head_len, (len(out), head_len)
    return out + body + struct.pack('<H', 0)


def read(path):
    """Independent reader: returns (type, tags, [(w, h, rgba bytes)]). Raises on any mismatch."""
    b = open(path, 'rb').read()
    typ = struct.unpack_from('<H', b, 0)[0]
    if typ != 0x8888:
        raise ValueError('type 0x%04x, not 8888' % typ)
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
        if offs[k] != p:
            raise ValueError('mip %d offset %d != %d' % (k, offs[k], p))
        h = struct.unpack_from('<H', b, p + 2)[0]
        ln = int.from_bytes(b[p + 4:p + 7], 'little')
        if ln != w * h * 4:
            raise ValueError('mip %d length %d != %d' % (k, ln, w * h * 4))
        d = b[p + 7:p + 7 + ln]
        rgba = bytearray(ln)
        rgba[0::4], rgba[1::4], rgba[2::4], rgba[3::4] = d[2::4], d[1::4], d[0::4], d[3::4]
        mips.append((w, h, bytes(rgba)))
        p += 7 + ln
        k += 1
    if p != len(b):
        raise ValueError('%d trailing bytes' % (len(b) - p))
    return typ, tags, mips


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--read':
        t, tg, m = read(sys.argv[2])
        print('PAA type 0x%04x, tags %s, mips %s' % (t, sorted(tg), [(w, h) for w, h, _ in m]))
    elif len(sys.argv) == 3:
        data = encode(sys.argv[1])
        open(sys.argv[2], 'wb').write(data)
        print('%s: %d bytes' % (sys.argv[2], len(data)))
    else:
        raise SystemExit(__doc__)
