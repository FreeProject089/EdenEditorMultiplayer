"""Build app/icons (the Tauri shell icons) from installer/eem.ico and the 512 px favicon.

    python tools/gen_app_icons.py

installer/eem.ico stays the single source of the EEM icon (python tools/gen_ico.py rebuilds it);
this only cuts the PNG sizes Tauri wants and copies the .ico.
"""
import os
import shutil
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'app', 'icons')
os.makedirs(OUT, exist_ok=True)
ico = Image.open(os.path.join(ROOT, 'installer', 'eem.ico'))
ico.size = (256, 256)
base = ico.convert('RGBA')
for name, s in (('32x32.png', 32), ('128x128.png', 128), ('128x128@2x.png', 256)):
    base.resize((s, s), Image.LANCZOS).save(os.path.join(OUT, name))
fav = Image.open(os.path.join(ROOT, 'launcher', 'src', 'ui', 'assets', 'favicon.png')).convert('RGBA')
fav.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon.png'))
shutil.copyfile(os.path.join(ROOT, 'installer', 'eem.ico'), os.path.join(OUT, 'icon.ico'))
print('app/icons:', ', '.join(sorted(os.listdir(OUT))))
