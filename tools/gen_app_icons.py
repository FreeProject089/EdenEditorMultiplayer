"""Cut the PNG sizes of the EEM icon from assets/icon/eem.ico.

    python tools/gen_app_icons.py

assets/icon/eem.ico stays the single source of the EEM icon (python tools/gen_ico.py rebuilds it);
this writes assets/icon/eem-32.png, eem-128.png and eem-256.png from its 256 px frame. The native
app embeds eem-128.png. Needs Pillow (build time only).
"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'assets', 'icon')
os.makedirs(OUT, exist_ok=True)
ico = Image.open(os.path.join(OUT, 'eem.ico'))
# Pillow picks the frame of a multi-size .ico by its size attribute: ask for the 256 px one, so
# every PNG is scaled down from the sharpest frame.
ico.size = (256, 256)
base = ico.convert('RGBA')
for s in (32, 128, 256):
    base.resize((s, s), Image.LANCZOS).save(os.path.join(OUT, 'eem-%d.png' % s))
print('assets/icon: eem-32.png, eem-128.png, eem-256.png (now run node tools/sync_assets.cjs)')
