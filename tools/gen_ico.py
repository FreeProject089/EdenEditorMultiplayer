"""Build assets/icon/eem.ico (16, 24, 32, 48, 64, 128, 256) from the chosen logo, as a rounded tile.

    python tools/gen_ico.py            (renders the SVG with headless Edge, then builds the .ico)

Source: assets/logo/eem-mark-halftone-white-on-black.svg (1000x1000, halftone edge, white mark on black).
Then: python tools/gen_app_icons.py (PNG sizes), python tools/gen_installer_art.py, node tools/sync_assets.cjs.
The SVG is rasterised by headless Microsoft Edge (the same browser tests/e2e/cdp.mjs drives),
the centre 840 px square is kept, and it is clipped to a rounded square (corner radius 20% of the
side, transparent outside the corners). Each size is resized from the render separately so the
small sizes stay sharp; the halftone dots disappear in the averaging.
"""
import os
import shutil
import subprocess
import sys
import tempfile
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZES = [16, 24, 32, 48, 64, 128, 256]
RADIUS = 0.20
CROP = (80, 80, 920, 920)
EDGES = [r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
         r'C:\Program Files\Microsoft\Edge\Application\msedge.exe']


def source_svg():
    svg = os.path.join(ROOT, 'assets', 'logo', 'eem-mark-halftone-white-on-black.svg')
    if not os.path.isfile(svg):
        sys.exit('logo SVG not found: ' + svg)
    return svg


def render(svg, png):
    edge = next((e for e in EDGES if os.path.exists(e)), shutil.which('msedge'))
    if not edge:
        sys.exit('Microsoft Edge not found (needed to rasterise the SVG)')
    tmp = tempfile.mkdtemp(prefix='eem-edge-')
    src = os.path.join(tmp, 'logo.svg')
    shutil.copyfile(svg, src)
    subprocess.run([edge, '--headless', '--disable-gpu', '--hide-scrollbars', '--window-size=1000,1000',
                    '--user-data-dir=' + os.path.join(tmp, 'p'), '--screenshot=' + png,
                    'file:///' + src.replace(os.sep, '/')], check=True, timeout=120,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    shutil.rmtree(tmp, ignore_errors=True)


def tile(base, size):
    ss = 4
    im = base.resize((size * ss, size * ss), Image.LANCZOS).convert('RGBA')
    mask = Image.new('L', im.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, im.size[0] - 1, im.size[1] - 1], radius=int(im.size[0] * RADIUS), fill=255)
    im.putalpha(mask)
    return im.resize((size, size), Image.LANCZOS)


if __name__ == '__main__':
    work = tempfile.mkdtemp(prefix='eem-ico-')
    png = os.path.join(work, 'logo_render.png')
    render(source_svg(), png)
    base = Image.open(png).convert('RGB').crop(CROP)
    dst = os.path.join(ROOT, 'assets', 'icon', 'eem.ico')
    imgs = [tile(base, s) for s in SIZES]
    imgs[-1].save(dst, format='ICO', sizes=[(s, s) for s in SIZES], append_images=imgs[:-1])
    shutil.rmtree(work, ignore_errors=True)
    print(dst, os.path.getsize(dst), 'bytes')
