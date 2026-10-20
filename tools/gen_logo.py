"""Regenerate every in-game logo from the real artwork in Logo/Alpha0/White/image.png.

    python tools/gen_logo.py

The artwork is cropped to its bounding box, padded to a square with a small margin,
and written as DXT5 PAA (tools/png_to_paa.py; ARGB8888 was not accepted by the mod list):
    addon/data/logo_ca.paa        128  toolbar button, main-menu button picture
    tools/mod/logo.paa            256  mod list picture
    tools/mod/logo_over.paa       256  mod list picture (hover)
    tools/mod/logo_small.paa      128  mod list small logo
The matching .png files are kept next to the mod PAA files.
"""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image
import png_to_paa

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'Logo', 'Alpha0', 'White', 'image.png')


def square(size):
    im = Image.open(SRC).convert('RGBA')
    im = im.crop(im.getbbox())
    side = int(max(im.size) * 1.08)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(im, ((side - im.size[0]) // 2, (side - im.size[1]) // 2))
    return canvas.resize((size, size), Image.LANCZOS)


def out(img, png, paa):
    if png:
        img.save(png)
    tmp = os.path.join(ROOT, 'build', '_logo_tmp.png')
    os.makedirs(os.path.dirname(tmp), exist_ok=True)
    img.save(tmp)
    open(paa, 'wb').write(png_to_paa.encode(tmp))
    os.remove(tmp)
    print(paa)


if __name__ == '__main__':
    m = os.path.join(ROOT, 'tools', 'mod')
    out(square(128), None, os.path.join(ROOT, 'addon', 'data', 'logo_ca.paa'))
    out(square(256), os.path.join(m, 'logo.png'), os.path.join(m, 'logo.paa'))
    out(square(256), os.path.join(m, 'logo_over.png'), os.path.join(m, 'logo_over.paa'))
    out(square(128), os.path.join(m, 'logo_small.png'), os.path.join(m, 'logo_small.paa'))
