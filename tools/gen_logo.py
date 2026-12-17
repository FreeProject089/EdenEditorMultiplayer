"""Regenerate every in-game logo and the mod picture from the existing artwork.

    python tools/gen_logo.py

Sources (nothing is redrawn):
    assets/logo/eem-mark-white.png        the EEM mark, 512 px, transparent background
    assets/banner/eem-poster-wide.png     the Workshop poster, 1280 x 720
The mark is cropped to its bounding box, padded to a square with a small margin and tinted with
the colours of theme/tokens.json. Every file is DXT5 PAA (tools/png_to_paa.py; ARGB8888 was not
accepted by the mod list), power-of-two sized:
    addon/data/logo_ca.paa        128  toolbar button, main-menu button picture (mark as drawn)
    assets/arma/logo.paa          256  main-menu mod strip (text.fg1)
    assets/arma/logo_over.paa     256  main-menu mod strip, under the mouse (accent.strong)
    assets/arma/logo_small.paa     64  small logo in lists (text.fg0)
    assets/arma/picture.paa  1024x512  Expansions window picture (2:1 control): the mark and "EEM",
                                       centred on black (owner's choice, 2026-12-09)
    assets/wordmark/eem-wordmark-black.png, eem-wordmark-topo.png   the two wordmark variants;
                                       picture.paa is encoded from one of them (PICTURE_TOPO)
The "EEM" word is set in Saira Stencil One (assets/font, OFL), the poster's face.
    python tools/gen_logo.py --preview  also writes build/dock-preview/modpicture_*.png: both
                                        variants (black, faint contour lines) in a mock of the window
The assets/arma PAA files go next to mod.cpp (tools/pack_pbo.py); a copy of each goes to
addon/data/mod_*.paa for CfgMods, whose paths point inside the PBO (tools/lib/modinfo.cjs).
The matching .png files are kept next to the assets/arma PAA files (picture: assets/wordmark).
Scratch files (the TTF converted from the WOFF2, the PNG handed to the PAA encoder) go to a
temporary folder, not to the repository.
"""
import json
import os
import shutil
import sys
import tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image
import png_to_paa

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets', 'logo', 'eem-mark-white.png')
POSTER = os.path.join(ROOT, 'assets', 'banner', 'eem-poster-wide.png')
_TMP = []


def scratch(name):
    """A path in this run's temporary folder (made on first use, removed at the end of main)."""
    if not _TMP:
        _TMP.append(tempfile.mkdtemp(prefix='eem-logo-'))
    return os.path.join(_TMP[0], name)


# The poster's ground (measured: RGB 23, 23, 23 at the corners), mapped to black in the mod picture.
BANNER_GROUND = 23
# The Expansions window picture: plain black (False) or faint contour lines (True).
PICTURE_TOPO = True
TOKENS = json.load(open(os.path.join(ROOT, 'theme', 'tokens.json'), encoding='utf-8'))


def rgb(hex_):
    h = hex_.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def square(size, tint=None):
    im = Image.open(SRC).convert('RGBA')
    im = im.crop(im.getbbox())
    if tint:
        flat = Image.new('RGBA', im.size, rgb(tint) + (255,))
        flat.putalpha(im.getchannel('A'))
        im = flat
    side = int(max(im.size) * 1.08)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(im, ((side - im.size[0]) // 2, (side - im.size[1]) // 2))
    return canvas.resize((size, size), Image.LANCZOS)


def banner(w, h):
    im = Image.open(POSTER).convert('RGBA')
    ch = im.size[0] * h // w
    top = (im.size[1] - ch) // 2
    im = im.crop((0, top, im.size[0], top + ch)).resize((w, h), Image.LANCZOS)
    # The Expansions window draws the picture over its own black, in a frame whose ratio can differ
    # from 2:1 (owner's capture, 2026-12-09): the poster's dark grey ground showed as a lighter
    # rectangle. Its ground is taken down to black, so no edge shows whatever the frame; opaque.
    g = BANNER_GROUND
    lut = [0 if v <= g else round((v - g) * 255 / (255 - g)) for v in range(256)]
    r, gr, b, _ = im.split()
    return Image.merge('RGBA', (r.point(lut), gr.point(lut), b.point(lut), Image.new('L', im.size, 255)))


FONT_WOFF2 = os.path.join(ROOT, 'assets', 'font', 'saira-stencil-400-latin.woff2')


def stencil_font(px):
    from PIL import ImageFont
    from fontTools.ttLib import TTFont
    ttf = scratch('saira_stencil.ttf')
    f = TTFont(FONT_WOFF2)
    f.flavor = None
    f.save(ttf)
    return ImageFont.truetype(ttf, px)


def contours(w, h, seed=7):
    """Faint contour lines on black, like the poster's ground, drawn from a smooth random field."""
    import numpy as np
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    f = np.zeros((h, w))
    for _ in range(14):
        cx, cy = rng.uniform(-0.1, 1.1) * w, rng.uniform(-0.1, 1.1) * h
        r = rng.uniform(0.12, 0.35) * w
        f += rng.uniform(-1, 1) * np.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * r * r))
    v = f * 9.0
    d = np.abs(v - np.round(v))
    gy, gx = np.gradient(v)
    g = np.sqrt(gx * gx + gy * gy) + 1e-6
    line = np.clip(1.0 - (d / g) / 0.9, 0, 1)
    return Image.fromarray((line * 255).astype('uint8'), 'L')


def emblem(w, h, topo):
    """The mark and the word EEM, centred, on opaque black; topo adds faint contour lines."""
    from PIL import ImageDraw
    fg = rgb(TOKENS['text']['fg1'])
    canvas = Image.new('RGBA', (w, h), (0, 0, 0, 255))
    if topo:
        lines = contours(w, h).point(lambda v: v * 34 // 255)
        canvas = Image.merge('RGBA', (lines, lines, lines, Image.new('L', (w, h), 255)))
    mark = Image.open(SRC).convert('RGBA')
    mark = mark.crop(mark.getbbox())
    mh = int(h * 0.36)
    mark = mark.resize((round(mark.size[0] * mh / mark.size[1]), mh), Image.LANCZOS)
    tint = Image.new('RGBA', mark.size, fg + (255,))
    tint.putalpha(mark.getchannel('A'))
    font = stencil_font(int(h * 0.30))
    word, track = 'EEM', int(h * 0.03)
    adv = [font.getbbox(ch) for ch in word]
    tw = sum(b[2] - b[0] for b in adv) + track * (len(word) - 1)
    top = min(b[1] for b in adv)
    th = max(b[3] for b in adv) - top
    gap = int(h * 0.07)
    x0 = (w - (mark.size[0] + gap + tw)) // 2
    canvas.alpha_composite(tint, (x0, (h - mh) // 2))
    d = ImageDraw.Draw(canvas)
    x, y = x0 + mark.size[0] + gap, (h - th) // 2 - top
    for ch, b in zip(word, adv):
        d.text((x - b[0], y), ch, font=font, fill=fg + (255,))
        x += (b[2] - b[0]) + track
    return canvas


def window_mock(pic):
    """The Expansions window around the picture: black panel, the picture in a frame wider than
    2:1 (the worst case the owner saw), the overview text as grey bars. A sketch, not a capture."""
    from PIL import ImageDraw
    W, H = 1100, 720
    m = Image.new('RGBA', (W, H), (0, 0, 0, 255))
    d = ImageDraw.Draw(m)
    d.rectangle((0, 0, W - 1, 44), fill=(28, 28, 28, 255))
    d.rectangle((0, 44, 300, H - 1), fill=(14, 14, 14, 255))
    for i in range(9):
        d.rectangle((16, 64 + i * 40, 284, 92 + i * 40), fill=(40, 40, 40, 255) if i else (70, 70, 70, 255))
    fx0, fy0, fw, fh = 316, 60, 770, 330
    sc = min(fw / pic.size[0], fh / pic.size[1])
    p = pic.resize((round(pic.size[0] * sc), round(pic.size[1] * sc)), Image.LANCZOS)
    m.alpha_composite(p, (fx0 + (fw - p.size[0]) // 2, fy0 + (fh - p.size[1]) // 2))
    for i, ln in enumerate([0.9, 0.75, 0.5, 0.0, 0.8, 0.6, 0.7, 0.4]):
        if ln:
            d.rectangle((fx0, 412 + i * 26, fx0 + int(fw * ln), 424 + i * 26), fill=(60, 60, 60, 255))
    d.rectangle((W - 240, H - 60, W - 16, H - 20), fill=(50, 50, 50, 255))
    return m


def out(img, png, *paas):
    if png:
        img.save(png)
    tmp = scratch('logo_tmp.png')
    img.save(tmp)
    data = png_to_paa.encode(tmp)
    os.remove(tmp)
    for paa in paas:
        open(paa, 'wb').write(data)
        print(paa)


if __name__ == '__main__':
    m = os.path.join(ROOT, 'assets', 'arma')
    d = os.path.join(ROOT, 'addon', 'data')
    e = os.path.join(ROOT, 'assets', 'wordmark')
    out(square(128), None, os.path.join(d, 'logo_ca.paa'))
    out(square(256, TOKENS['text']['fg1']), os.path.join(m, 'logo.png'), os.path.join(m, 'logo.paa'), os.path.join(d, 'mod_logo_ca.paa'))
    out(square(256, TOKENS['accent']['strong']), os.path.join(m, 'logo_over.png'), os.path.join(m, 'logo_over.paa'), os.path.join(d, 'mod_logo_over_ca.paa'))
    out(square(64, TOKENS['text']['fg0']), os.path.join(m, 'logo_small.png'), os.path.join(m, 'logo_small.paa'), os.path.join(d, 'mod_logo_small_ca.paa'))
    words = {False: os.path.join(e, 'eem-wordmark-black.png'), True: os.path.join(e, 'eem-wordmark-topo.png')}
    for topo, png in words.items():
        if topo != PICTURE_TOPO:
            emblem(1024, 512, topo).save(png)
    # The mod picture is the chosen wordmark: its PNG lives in assets/wordmark only, not twice.
    out(emblem(1024, 512, PICTURE_TOPO), words[PICTURE_TOPO], os.path.join(m, 'picture.paa'), os.path.join(d, 'mod_picture_co.paa'))
    if '--preview' in sys.argv:
        pv = os.path.join(ROOT, 'build', 'dock-preview')
        os.makedirs(pv, exist_ok=True)
        for name, topo in (('black', False), ('topo', True)):
            f = os.path.join(pv, 'modpicture_%s.png' % name)
            window_mock(emblem(1024, 512, topo)).convert('RGB').save(f)
            print(f)
    for t in _TMP:
        shutil.rmtree(t, ignore_errors=True)
