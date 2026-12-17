# Renders the EEM poster (assets/banner/poster.html) to PNG and layered PSD in build/poster.
# Usage: python tools/gen_poster.py   (needs Edge and Pillow)
#        python tools/gen_poster.py release [X.Y] [--xmas] [--no-early-access]
#            the banners of a release, from assets/banner/release.html (or release-xmas.html with --xmas).
#            X.Y defaults to the addon version of version.json, without its patch number. The page takes the
#            number from its address, so nothing is edited for a new version. Its layers are listed in the
#            page's <meta name="eem-layers">, and the sizes are the fragment (#square, #steam, #wide, #og);
#            output build/poster/eem-<X.Y>[-xmas]-<size>.png and .psd.
#        node tools/release_images.cjs runs both and gathers every picture of a release in one folder.
# Copy the PNG (and the PSD, git-ignored) you keep into assets/banner/; eem-poster-og.png is the site's
# social image (node tools/sync_assets.cjs copies it to site/img/og-eem.png).
import struct, subprocess, os, sys, re, html, json
from PIL import Image
EDGE = next(p for p in (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe") if os.path.isfile(p))
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
FLAGS = set(a for a in sys.argv[1:] if a.startswith("--"))
SRC = ARGS[0] if ARGS else "poster"
if SRC not in ("poster", "release"): sys.exit("usage: gen_poster.py [poster | release [X.Y] [--xmas] [--no-early-access]]")
VER, QUERY = "", ""
if SRC == "release":
    VER = ARGS[1] if len(ARGS) > 1 else ".".join(json.load(open(os.path.join(ROOT, "version.json"), encoding="utf-8"))["addon"].split(".")[:2])
    if not re.fullmatch(r"\d+(\.\d+){0,2}", VER): sys.exit("not a version: " + VER)
    QUERY = "?v=" + VER + ("&ea=0" if "--no-early-access" in FLAGS else "")
PAGE = os.path.join(ROOT, "assets", "banner", ("release-xmas" if "--xmas" in FLAGS else SRC) + ".html")
URL = "file:///" + PAGE.replace("\\", "/") + QUERY
LAYERS = [("bg", "Background"), ("topo", "Topo lines"), ("head", "EEM"), ("tag", "Early Access"), ("title", "Title"), ("sub", "Tagline")]

# One headless Edge screenshot per layer: the URL fragment ("wide,topo") tells poster.html which
# variant to lay out and which single layer to show, on a transparent background.
# The release pages size the number, and draw their snow, from a script after the fonts load: the virtual time
# budget lets that finish.
WAIT = [] if SRC == "poster" else ["--virtual-time-budget=3000"]
def shot(w, h, frag, out):
    subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                    "--default-background-color=00000000"] + WAIT + [f"--window-size={w},{h}", f"--screenshot={out}", URL + "#" + frag],
                   check=True, capture_output=True, timeout=90)
    return Image.open(out).convert("RGBA")

def pascal(name):
    b = name.encode("ascii")[:255]; s = bytes([len(b)]) + b
    return s + b"\0" * ((4 - len(s) % 4) % 4)

# Pillow reads PSD but cannot write one, so this is the format by hand, minimal: each layer
# cropped to its bounding box with raw (uncompressed) A, R, G, B channels, then the flat image
# as the composite. Enough for an editor to open it with the layers named and in place.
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

OUT = os.path.join(ROOT, "build", "poster")
os.makedirs(OUT, exist_ok=True)
SIZES = (("square", 1024, 1024, ""), ("wide", 1280, 720, "wide,"), ("og", 1200, 630, "wide,"), ("steam", 1024, 1024, "steam,"))
PREFIX = "eem-poster"
if SRC != "poster":
    # A release page names its layers itself, bottom to top: <meta name="eem-layers" content="key=Name;...">.
    meta = re.search(r'<meta name="eem-layers" content="([^"]+)"', open(PAGE, encoding="utf-8").read())
    if not meta: sys.exit(os.path.basename(PAGE) + " has no eem-layers meta line")
    LAYERS = [tuple(x.split("=", 1)) for x in html.unescape(meta.group(1)).split(";")]
    SIZES = tuple((tag, w, h, tag + ",") for tag, w, h, _ in SIZES)
    PREFIX = "eem-" + VER + ("-xmas" if "--xmas" in FLAGS else "")
for tag, w, h, extra in SIZES:
    ls = [(name, shot(w, h, extra + key, os.path.join(OUT, f"_l_{PREFIX}_{tag}_{key}.png"))) for key, name in LAYERS]
    ls = [(name, im) for name, im in ls if im.getbbox()]  # a layer this size does not show (steam has no caption) is left out
    flat = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for _, im in ls: flat.alpha_composite(im)
    flat.convert("RGB").save(os.path.join(OUT, f"{PREFIX}-{tag}.png"), optimize=True)
    psd(os.path.join(OUT, f"{PREFIX}-{tag}.psd"), w, h, ls, flat)
    print(tag, [im.getbbox() for _, im in ls])
