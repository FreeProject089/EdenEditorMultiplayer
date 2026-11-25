# Turns the launcher captures into the website images (WebP, Pillow).
#   node tools/launcher_shots.mjs --gallery <en> --lang en --scale 2
#   node tools/launcher_shots.mjs --gallery <fr> --lang fr --scale 2
#   python tools/site_shots.py <en> <fr> <tag>
# /img/* is served with an immutable cache (netlify.toml), so every retake gets a new <tag> in its file names;
# then point site/data/gallery.json and the hero / tour images of site/index.html at the new names.
import json, os, sys
from PIL import Image

en, fr, tag = sys.argv[1], sys.argv[2], sys.argv[3]
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'site', 'img')
GALLERY = ['play', 'sessions', 'mods', 'settings-game', 'settings-advanced', 'logs', 'server', 'console']

def webp(im, out, w):
    im = im.convert('RGB')
    if im.width != w:
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    im.save(out, 'WEBP', quality=82, method=6)
    print(os.path.relpath(out, root), im.size, os.path.getsize(out))

# The gallery is in English, the site's default language.
for n in GALLERY:
    webp(Image.open(os.path.join(en, n + '.png')), os.path.join(root, 'gallery', 'launcher-%s-%s.webp' % (n, tag)), 1440)

for lang, d in (('en', en), ('fr', fr)):
    play = Image.open(os.path.join(d, 'play.png'))
    webp(play, os.path.join(root, 'hero', 'hero-back-%s-%s.webp' % (lang, tag)), 1600)
    # Front window: the first session card with a margin of background, measured by launcher_shots (CSS pixels).
    c = json.load(open(os.path.join(d, 'rects.json')))['card']
    s = Image.open(os.path.join(d, 'sessions.png'))
    k = s.width / 1440
    box = (round((c['l'] - 14) * k), round((c['t'] - 12) * k), round((c['r'] + 14) * k), round((c['b'] + 12) * k))
    webp(s.crop(box), os.path.join(root, 'hero', 'hero-front-%s-%s.webp' % (lang, tag)), box[2] - box[0])
