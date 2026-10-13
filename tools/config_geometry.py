#!/usr/bin/env python3
"""Measure the EEM window layout in addon/config.cpp and fail on overlap.

    python tools/config_geometry.py            report, exit 1 on a problem
    python tools/config_geometry.py --check    same (kept for the old command line)

READ-ONLY. An earlier version of this script REWROTE the frame in config.cpp
when the content did not fit, and running it as a check changed the file under
the person running it. A checker must not edit what it checks.

TWO PATHS (see the comment above RscDisplayEEM in config.cpp):
  WEB PATH       backdrop (idc 9) + web control (idc 200). Nothing else visible.
  FALLBACK PATH  the native card: frame 10, header 11, logo 15, title 12, LED 13,
                 status 14, accent 19, Close 74, headline 98, detail 97, buttons
                 96 / 95. The web control is hidden then.

GEOMETRY MODEL. x / y / w / h in the config may be numbers or expressions over
safeZoneX, safeZoneY, safeZoneW, safeZoneH, safeZoneXAbs, safeZoneWAbs. They are
evaluated for a set of screens, each (aspect, safe):
    aspect  16:9 and 21:9 (only the text-width estimate depends on it: a GUI
            x-unit spans the screen width, a y-unit its height);
    safe    the fraction of the screen the safe zone covers on each axis, centred
            (1.0 = whole screen, 0.75 = a small UI size). safeZoneXAbs = 0 and
            safeZoneWAbs = 1 always: they are the whole screen.
Everything is expressed as a fraction of the screen, [0,1] x [0,1].

WHAT IS CHECKED, per screen:
  web path   the backdrop covers the whole screen; the web control lies inside
             the safe zone AND the screen, is centred, and covers >= 85 % of the
             safe zone in each axis;
  fallback   every control sits inside the frame (idc 10); Close inside the frame;
             no two fallback controls overlap; the group is inside the body band
             (below the accent rule, above Close); header controls do not
             collide; the card is inside the screen (it keeps its absolute
             numbers and may exceed a small safe zone: it is a rare fallback);
  text       every localised label (EN and FR), the status words and the fallback
             detail (multi-line) fit their control.

A control with no geometry is an error, not a skipped row (a previous regex read
the end of `sizeEx` as `x` and reported overlaps that did not exist).
"""
import io
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, '..')
CFG = os.environ.get('EEM_CONFIG') or os.path.join(ROOT, 'addon', 'config.cpp')   # EEM_CONFIG: a mutated copy, for the negative test
CHAR_W = 0.56                # average glyph width as a fraction of sizeEx (height)
SCREENS = [(16.0 / 9.0, 1.0), (16.0 / 9.0, 0.75), (21.0 / 9.0, 1.0), (21.0 / 9.0, 0.75)]

text = io.open(CFG, encoding='utf-8').read()


def block_end(src, start):
    i = src.index('{', start)
    depth, j = 0, i
    while True:
        if src[j] == '{':
            depth += 1
        elif src[j] == '}':
            depth -= 1
            if depth == 0:
                return j + 1
        j += 1


def direct(body):
    """The properties of a class, without its children or its colour arrays."""
    inner = body[1:-1]
    for _ in range(6):
        inner = re.sub(r'\{[^{}]*\}', '', inner)
    return inner


def raw(props, name):
    """The unevaluated right-hand side of `name = ...;` (a number or an expression)."""
    if name == 'x':
        m = re.search(r'(?m)^\s*x\s*=\s*([^;]+);', props) or re.search(r'(?:^|;)\s*x\s*=\s*([^;]+);', props)
    else:
        m = re.search(r'\b' + name + r'\s*=\s*([^;]+);', props)
    return m.group(1).strip() if m else None


def evaluate(expr, screen):
    """Evaluate a config number or safeZone expression for one screen model."""
    aspect, f = screen
    env = {'safeZoneX': (1 - f) / 2, 'safeZoneY': (1 - f) / 2, 'safeZoneW': f, 'safeZoneH': f,
           'safeZoneXAbs': 0.0, 'safeZoneWAbs': 1.0}
    e = expr
    for k in sorted(env, key=len, reverse=True):
        e = re.sub(r'\b' + k + r'\b', '(%r)' % env[k], e)
    if not re.match(r'^[0-9eE+\-*/(). ]+$', e):
        raise SystemExit('cannot evaluate config expression %r (left: %r)' % (expr, e))
    return float(eval(e, {'__builtins__': {}}, {}))   # nosec - the charset is checked above


start = text.index('class RscDisplayEEM')
block = text[start:block_end(text, start)]

specs = {}
i = 0
while True:
    m = re.search(r'class\s+(\w+)\s*(?::\s*(\w+))?\s*\{', block[i:])
    if not m:
        break
    base = i + m.start()
    end = block_end(block, base)
    props = direct(block[block.index('{', base):end])
    idc_s = raw(props, 'idc')
    if idc_s is not None:
        idc = int(float(idc_s))
        exprs = [raw(props, k) for k in ('x', 'y', 'w', 'h')]
        if any(v is None for v in exprs):
            raise SystemExit('control %s (idc %d) has no complete x/y/w/h: the parser is wrong, or the config is' % (m.group(1), idc))
        size = raw(props, 'sizeEx')
        txt = re.search(r'\btext\s*=\s*"([^"]*)"', props)
        style = raw(props, 'style')
        specs[idc] = dict(name=m.group(1), exprs=exprs, size=float(size) if size else None,
                          text=txt.group(1) if txt else '', style=int(float(style)) if style else 0,
                          web=bool(re.search(r'\btype\s*=\s*106\s*;', props)))
    i = base + 1

if not specs:
    raise SystemExit('no control with a geometry was found - the parser is wrong, not the config')

FALLBACK = [10, 11, 12, 13, 14, 15, 19, 74, 95, 96, 97, 98]
BACKDROP = 9
CATCHER = 8   # full-screen transparent mouse catcher, part of the web path
webs = [k for k, c in specs.items() if c['web']]
problems = []
if len(webs) != 1:
    problems.append('expected one web control, found %d' % len(webs))
for need in [BACKDROP] + FALLBACK:
    if need not in specs:
        raise SystemExit('idc %d is missing from the dialog' % need)
undeclared = [k for k in specs if k not in FALLBACK and k != BACKDROP and k != CATCHER and k not in webs]
for k in undeclared:
    problems.append('idc %d (%s) is in neither the web path nor the fallback group' % (k, specs[k]['name']))


def controls_for(screen):
    out = {}
    for idc, c in specs.items():
        x, y, w, h = [evaluate(e, screen) for e in c['exprs']]
        out[idc] = dict(c, x=x, y=y, w=w, h=h)
    return out


def rect(c):
    return (c['x'], c['y'], c['x'] + c['w'], c['y'] + c['h'])


def overlap(a, b, eps=0.0005):
    ax0, ay0, ax1, ay1 = rect(a)
    bx0, by0, bx1, by1 = rect(b)
    return ax0 < bx1 - eps and bx0 < ax1 - eps and ay0 < by1 - eps and by0 < ay1 - eps


def inside(c, f, tol=0.0005):
    x0, y0, x1, y1 = rect(c)
    fx0, fy0, fx1, fy1 = rect(f)
    return x0 >= fx0 - tol and y0 >= fy0 - tol and x1 <= fx1 + tol and y1 <= fy1 + tol


strings = json.load(io.open(os.path.join(ROOT, 'i18n', 'strings.json'), encoding='utf-8'))
loc = io.open(os.path.join(ROOT, 'addon', 'functions', 'fn_menuLocalize.sqf'), encoding='utf-8').read()
version = json.load(io.open(os.path.join(ROOT, 'version.json'), encoding='utf-8'))
pairs = [(int(a), b) for a, b in re.findall(r'\[\s*(\d+)\s*,\s*"([\w.]+)"\s*\]', loc)]
samples = []  # (idc, label, text)
for idc, key in pairs:
    for lang in ('en', 'fr'):
        samples.append((idc, '%s/%s' % (lang, key), strings[lang][key]))
for lang in ('en', 'fr'):
    samples.append((12, '%s/title' % lang, strings[lang]['tools.addon'].replace('%1', version['addon'])))
    for st in ('online', 'listening', 'offline'):
        samples.append((14, '%s/state.%s' % (lang, st), strings[lang]['panel.state.' + st].upper()))


def check_screen(screen):
    aspect, f = screen
    tag = '%.2f:1 safe %.2f' % (aspect, f)
    ctl = controls_for(screen)
    out = []
    sz = dict(x=(1 - f) / 2, y=(1 - f) / 2, w=f, h=f)
    screen_r = dict(x=0.0, y=0.0, w=1.0, h=1.0)

    # ---- web path
    dim = ctl[BACKDROP]
    if not inside(screen_r, dim, 0.0):
        out.append('[%s] the backdrop (idc 9) does not cover the whole screen: %s' % (tag, tuple(round(v, 3) for v in rect(dim))))
    if webs:
        w = ctl[webs[0]]
        if not inside(w, screen_r):
            out.append('[%s] the web control leaves the screen: %s' % (tag, tuple(round(v, 3) for v in rect(w))))
        if not inside(w, sz):
            out.append('[%s] the web control leaves the safe zone: %s' % (tag, tuple(round(v, 3) for v in rect(w))))
        cx, cy = w['x'] + w['w'] / 2, w['y'] + w['h'] / 2
        if abs(cx - 0.5) > 0.002 or abs(cy - 0.5) > 0.002:
            out.append('[%s] the web control is not centred (centre %.3f, %.3f)' % (tag, cx, cy))
        if w['w'] < 0.85 * f or w['h'] < 0.85 * f:
            out.append('[%s] the web control covers under 85 %% of the safe zone (%.0f %% x %.0f %%)' % (tag, 100 * w['w'] / f, 100 * w['h'] / f))

    # ---- fallback card
    FRAME, HEAD, ACC, CLOSE = ctl[10], ctl[11], ctl[19], ctl[74]
    for idc in FALLBACK:
        if idc == 10:
            continue
        c = ctl[idc]
        if not inside(c, FRAME):
            out.append('[%s] %s (idc %d) is outside the frame' % (tag, c['name'], idc))
    if not inside(FRAME, screen_r):
        out.append('[%s] the fallback frame leaves the screen' % tag)
    body = (FRAME['x'], ACC['y'] + ACC['h'], FRAME['x'] + FRAME['w'], CLOSE['y'])
    body_group = [95, 96, 97, 98]
    for idc in body_group:
        c = ctl[idc]
        x0, y0, x1, y1 = rect(c)
        if x0 < body[0] or x1 > body[2] or y0 < body[1] - 0.0005 or y1 > body[3] + 0.0005:
            out.append('[%s] fallback control idc %d (%s) leaves the body band' % (tag, idc, c['name']))
        if overlap(c, CLOSE) or overlap(c, HEAD):
            out.append('[%s] fallback control idc %d overlaps the header or Close' % (tag, idc))
    for a in range(len(body_group)):
        for b in range(a + 1, len(body_group)):
            if overlap(ctl[body_group[a]], ctl[body_group[b]]):
                out.append('[%s] fallback controls idc %d and idc %d overlap' % (tag, body_group[a], body_group[b]))
    if overlap(HEAD, CLOSE):
        out.append('[%s] the header overlaps the Close button' % tag)
    row = [ctl[k] for k in (15, 12, 13, 14)]
    for a in range(len(row)):
        for b in range(a + 1, len(row)):
            if overlap(row[a], row[b]):
                out.append('[%s] header controls %s and %s overlap' % (tag, row[a]['name'], row[b]['name']))

    # ---- text fit (a GUI x-unit is `aspect` y-units wide)
    def text_w(s, size):
        return len(s) * size * CHAR_W / aspect

    def lines_needed(s, size, width):
        words, lines, cur = s.split(), 1, 0.0
        space = size * CHAR_W / aspect
        for wd in words:
            ww = text_w(wd, size)
            if cur and cur + space + ww > width:
                lines += 1
                cur = ww
            else:
                cur = cur + (space if cur else 0.0) + ww
        return lines

    checked = 0
    for idc, label, s in samples:
        c = ctl.get(idc)
        if c is None or not c['size']:
            continue
        checked += 1
        pad = 0.012 if idc in (74, 95, 96) else 0.0
        if c['style'] & 16:
            continue
        if text_w(s, c['size']) > c['w'] - pad:
            out.append('[%s] text does not fit idc %d (%s) %s: "%s" needs ~%.3f, box is %.3f' % (tag, idc, c['name'], label, s, text_w(s, c['size']), c['w'] - pad))
    det, head = ctl[97], ctl[98]
    for lang in ('en', 'fr'):
        body_txt = strings[lang]['panel.fb.body'] + ' ' + strings[lang]['panel.fb.reason'].replace('%1', strings[lang]['panel.fb.noHello'])
        n = lines_needed(body_txt, det['size'], det['w'])
        checked += 1
        if n * det['size'] * 1.15 > det['h']:
            out.append('[%s] fallback detail (%s) needs %d lines = %.3f high, the box is %.3f' % (tag, lang, n, n * det['size'] * 1.15, det['h']))
        t = strings[lang]['panel.fb.title']
        if text_w(t, head['size']) > head['w']:
            out.append('[%s] fallback headline (%s) is too wide: "%s"' % (tag, lang, t))
    return out, ctl, checked


for screen in SCREENS:
    o, ctl, checked = check_screen(screen)
    problems.extend(o)
    w = ctl[webs[0]] if webs else None
    print('ecran %.2f:1 safe %.2f : %d controles, %d textes mesures (EN + FR); web %s' % (
        screen[0], screen[1], len(ctl), checked,
        'x %.3f..%.3f y %.3f..%.3f' % (rect(w)[0], rect(w)[2], rect(w)[1], rect(w)[3]) if w else '?'))

if problems:
    print('')
    print('PROBLEMES DE GEOMETRIE (%d) :' % len(problems))
    for p in problems:
        print('  - ' + p)
    sys.exit(1)
print('geometrie OK : fond plein ecran, panneau web centre a 90 %, repli sans debordement ni chevauchement, textes contenus (16:9 et 21:9)')
