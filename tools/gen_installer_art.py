"""Build the installer artwork in installer/art/ from assets/icon/eem.ico (the 256 px frame).

    python tools/gen_installer_art.py      (after tools/gen_ico.py, which makes the .ico)

logo.png          256x256   BetterInstaller sidebar logo
installer-bg.png  920x560   BetterInstaller background (dark gradient, big faint mark)
header.bmp        150x57    NSIS header image (MUI_HEADERIMAGE)
welcome.bmp       164x314   NSIS welcome/finish side image (MUI_WELCOMEFINISHPAGE_BITMAP)
banner.bmp        493x58    MSI top banner (WixUIBannerBmp)
dialog.bmp        493x312   MSI welcome/finish image (WixUIDialogBmp)
The version is NOT drawn into the images (they would go stale); installers print it as text.
"""
import os
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'installer', 'art')
os.makedirs(OUT, exist_ok=True)

ico = Image.open(os.path.join(ROOT, 'assets', 'icon', 'eem.ico'))
# Assigning size is how Pillow picks a frame out of an .ico: this asks for the 256 px one by name
# instead of trusting whichever frame it would load by default.
ico.size = (256, 256)
mark = ico.convert('RGBA').copy()
BG0, BG1 = (13, 17, 23), (22, 30, 46)


def gradient(w, h):
    im = Image.new('RGB', (w, h), BG0)
    px = im.load()
    for y in range(h):
        t = y / max(1, h - 1)
        c = tuple(int(BG0[i] + (BG1[i] - BG0[i]) * t) for i in range(3))
        for x in range(w):
            px[x, y] = c
    return im


mark.save(os.path.join(OUT, 'logo.png'))

bg = gradient(920, 560)
big = mark.resize((420, 420), Image.LANCZOS)
a = big.split()[3].point(lambda v: int(v * 0.10))
big.putalpha(a)
bg.paste(big, (460, 70), big)
bg.save(os.path.join(OUT, 'installer-bg.png'))

hd = Image.new('RGB', (150, 57), (255, 255, 255))
m = mark.resize((45, 45), Image.LANCZOS)
hd.paste(m, (100, 6), m)
hd.save(os.path.join(OUT, 'header.bmp'))

wl = gradient(164, 314)
m2 = mark.resize((120, 120), Image.LANCZOS)
wl.paste(m2, (22, 60), m2)
wl.save(os.path.join(OUT, 'welcome.bmp'))
bn = Image.new('RGB', (493, 58), (255, 255, 255))
m3 = mark.resize((48, 48), Image.LANCZOS)
bn.paste(m3, (437, 5), m3)
bn.save(os.path.join(OUT, 'banner.bmp'))

dl = gradient(493, 312)
m4 = mark.resize((150, 150), Image.LANCZOS)
dl.paste(m4, (10, 80), m4)
dl.save(os.path.join(OUT, 'dialog.bmp'))
print('wrote', sorted(os.listdir(OUT)))
