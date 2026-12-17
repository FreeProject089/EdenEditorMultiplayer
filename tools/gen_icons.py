r"""Draw the Eden toolbar icons and write them as DXT5 PAA. Reproducible: no binary input
other than assets/logo/eem-mark-white.png (the EEM logo, via tools/gen_logo.py).

    python tools/gen_icons.py

Output (addon/data, referenced as \eem\data\<name> by tools/gen_dock.cjs):
    tb_eem_ca.paa     64x64  EEM logo (toggle the dock)
    tb_copy_ca.paa    64x64  branch / fork glyph  (My copy)
    tb_merge_ca.paa   64x64  two lines joining     (Merge)
    tb_app_ca.paa     64x64  window with arrow     (Open the EEM app)
The PNGs are kept in assets/icon/ so the artwork can be looked at without the game.
White on transparent, like the vanilla ToolBar icons (Display3DEN\ToolBar\*_ca.paa).
"""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image, ImageDraw
import png_to_paa
import gen_logo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SS = 8            # supersampling factor
N = 64 * SS
W = (255, 255, 255, 255)


def canvas():
    im = Image.new('RGBA', (N, N), (255, 255, 255, 0))
    return im, ImageDraw.Draw(im)


def px(v):
    return int(v * SS)


def node(d, cx, cy, r=6, ring=3):
    d.ellipse([px(cx - r), px(cy - r), px(cx + r), px(cy + r)], outline=W, width=px(ring))


def line(d, pts, w=3):
    d.line([(px(x), px(y)) for x, y in pts], fill=W, width=px(w), joint='curve')
    for x, y in (pts[0], pts[-1]):
        d.ellipse([px(x - w / 2), px(y - w / 2), px(x + w / 2), px(y + w / 2)], fill=W)


def copy_icon():
    """Fork: a trunk with two nodes and a branch curving to a third."""
    im, d = canvas()
    line(d, [(20, 18 + 6), (20, 46 - 6)])
    line(d, [(20, 40), (22, 33), (30, 28), (40, 26), (44, 24 + 6)])
    node(d, 20, 16)
    node(d, 20, 48)
    node(d, 44, 18)
    return im


def merge_icon():
    """Two lines from the top joining into one that goes down."""
    im, d = canvas()
    line(d, [(18, 22), (18, 30), (26, 38), (32, 42)])
    line(d, [(46, 22), (46, 30), (38, 38), (32, 42)])
    line(d, [(32, 42), (32, 46)])
    node(d, 18, 16)
    node(d, 46, 16)
    node(d, 32, 52)
    return im


def app_icon():
    """A window with a title bar and an arrow leaving it (opens the desktop app)."""
    im, d = canvas()
    d.rounded_rectangle([px(8), px(14), px(48), px(50)], radius=px(4), outline=W, width=px(3))
    d.line([(px(8), px(24)), (px(48), px(24))], fill=W, width=px(3))
    line(d, [(30, 42), (52, 20)], 4)
    line(d, [(40, 18), (54, 18), (54, 32)], 4)
    return im


def small(im):
    return im.resize((64, 64), Image.LANCZOS)


def write(im, name):
    pngdir = os.path.join(ROOT, 'assets', 'icon')
    os.makedirs(pngdir, exist_ok=True)
    png = os.path.join(pngdir, name + '.png')
    small(im).save(png) if im.size != (64, 64) else im.save(png)
    paa = os.path.join(ROOT, 'addon', 'data', name + '_ca.paa')
    with open(paa, 'wb') as f:
        f.write(png_to_paa.encode(png))
    print(paa)


if __name__ == '__main__':
    write(gen_logo.square(64), 'tb_eem')
    write(copy_icon(), 'tb_copy')
    write(merge_icon(), 'tb_merge')
    write(app_icon(), 'tb_app')
