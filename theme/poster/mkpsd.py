# Renders the EEM poster (theme/poster/poster.html) to PNG and layered PSD in build/poster.
# Usage: python theme/poster/mkpsd.py   (needs Edge and Pillow)
import struct, subprocess, os, sys
from PIL import Image
EDGE = next(p for p in (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe") if os.path.isfile(p))
HERE = os.path.dirname(os.path.abspath(__file__))
URL = "file:///" + os.path.join(HERE, "poster.html").replace("\\", "/")
LAYERS = [("bg", "Background"), ("topo", "Topo lines"), ("head", "EEM"), ("tag", "Early Access"), ("title", "Title"), ("sub", "Tagline")]

def shot(w, h, frag, out):
    subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                    "--default-background-color=00000000", f"--window-size={w},{h}", f"--screenshot={out}", URL + "#" + frag],
                   check=True, capture_output=True, timeout=90)
    return Image.open(out).convert("RGBA")

def pascal(name):
    b = name.encode("ascii")[:255]; s = bytes([len(b)]) + b
    return s + b"\0" * ((4 - len(s) % 4) % 4)

def psd(path, w, h, layers, flat):
    recs, chans = b"", b""
    for name, im in layers:
        box = im.getbbox() or (0, 0, 1, 1)
        c = im.crop(box); l, t, r, b = box; n = (r - l) * (b - t)
        r_, g_, b_, a_ = c.split()
        recs += struct.pack(">4iH", t, l, b, r, 4)
        for cid in (-1, 0, 1, 2): recs += struct.pack(">hI", cid, 2 + n)
        extra = struct.pack(">II", 0, 0) + pascal(name)
        recs += b"8BIMnorm" + bytes([255, 0, 8, 0]) + struct.pack(">I", len(extra)) + extra
        for ch in (a_, r_, g_, b_): chans += struct.pack(">H", 0) + ch.tobytes()
    info = struct.pack(">h", len(layers)) + recs + chans
    if len(info) % 2: info += b"\0"
    lm = struct.pack(">I", len(info)) + info + struct.pack(">I", 0)
    rgb = flat.convert("RGB")
    with open(path, "wb") as f:
        f.write(b"8BPS" + struct.pack(">H6xHIIHH", 1, 3, h, w, 8, 3))
        f.write(struct.pack(">I", 0) + struct.pack(">I", 0))
        f.write(struct.pack(">I", len(lm)) + lm)
        f.write(struct.pack(">H", 0) + b"".join(ch.tobytes() for ch in rgb.split()))

OUT = os.path.join(HERE, "..", "..", "build", "poster")
os.makedirs(OUT, exist_ok=True)
for tag, w, h, extra in (("square", 1024, 1024, ""), ("wide", 1280, 720, "wide,"), ("og", 1200, 630, "wide,"), ("steam", 1024, 1024, "steam,")):
    ls = [(name, shot(w, h, extra + key, os.path.join(OUT, f"_l_{tag}_{key}.png"))) for key, name in LAYERS]
    flat = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for _, im in ls: flat.alpha_composite(im)
    flat.convert("RGB").save(os.path.join(OUT, f"eem-poster-{tag}.png"), optimize=True)
    psd(os.path.join(OUT, f"eem-poster-{tag}.psd"), w, h, ls, flat)
    print(tag, [im.getbbox() for _, im in ls])
