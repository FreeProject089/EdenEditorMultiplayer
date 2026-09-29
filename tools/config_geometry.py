"""Measure the real extent of the dialog's content, and check the frame contains it.

The first version of this script reported that the four tab buttons were stacked
on top of each other, with a confident itemised list. It was false. Its regex for
a control's x was `x\s*=\s*([0-9.]+)`, which matches the x at the END of
`sizeEx` - so every x it reported was a font size, 0.024. Plausible, detailed,
wrong. The tabs are evenly spaced at 0.264, 0.3835, 0.503 and 0.6225.

The reason it is worth keeping is that lesson, so it is in the header rather than
in a commit message nobody will read.

Two details that cost time:

  - `x` needs anchoring to the start of a line, because of sizeEx.
  - y, w and h must NOT be anchored, because the config writes all four on ONE
    line: `x = 0.264; y = 0.213; w = 0.1135; h = 0.036;`. Anchoring them finds
    nothing at all, which is how the "no control with a geometry" message
    appeared.

What it is FOR: a control outside the frame is still drawn and still clickable -
there is no clipping in an RscDisplay - so content that overflows the panel
floats on the editor background instead of sitting inside it. That is
measurable, so it gets measured.
"""
import io
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
P = os.path.join(HERE, '..', 'addon', 'config.cpp')
text = io.open(P, encoding='utf-8').read()


def span(src, start):
    i = src.index('{', start)
    depth, j = 0, i
    while True:
        if src[j] == '{':
            depth += 1
        elif src[j] == '}':
            depth -= 1
            if depth == 0:
                break
        j += 1
    return j + 1


def num(body, name):
    if name == 'x':
        m = re.search(r'(?m)^\s*x\s*=\s*([0-9.]+)\s*;', body)
    else:
        m = re.search(r'\b' + name + r'\s*=\s*([0-9.]+)\s*;', body)
    return float(m.group(1)) if m else None


start = text.index('class RscDisplayEEM')
block = text[start:span(text, start)]

rows = []
i = 0
while True:
    m = re.search(r'class\s+(\w+)\s*:\s*(\w+)\s*\{', block[i:])
    if not m:
        break
    base = i + m.start()
    body = block[block.index('{', base):span(block, base)]
    geom = [num(body, k) for k in ('idc', 'x', 'y', 'w', 'h')]
    if all(g is not None for g in geom):
        rows.append((m.group(1), int(geom[0]), geom[1], geom[2], geom[3], geom[4]))
    i = span(block, base)

if not rows:
    raise SystemExit('no control with a geometry was found - the parser is wrong, not the config')

# The frame and the decorative panels are background, not content.
#
# Including the frame made the check self-referential: "the frame must be at
# least as wide as the content" became "the frame must be 12 thousandths wider
# than itself", and every run grew it by 0.012. Including the three decorative
# panels was the same mistake one level down - the frame was sized to fit
# panels that had themselves just been widened to fit the frame, so it grew
# twice. Both are backgrounds, and a background is not inside the background.
#
# Their WIDTH is still checked, against the frame, further down: a background
# panel narrower than the panel it decorates is exactly the sort of thing that
# reads as "sloppy" in a screenshot and is invisible in a diff.
DECOR = {10, 11, 70, 19}
content = [r for r in rows if r[1] not in DECOR] or rows

minx = min(r[2] for r in content)
maxx = max(r[2] + r[4] for r in content)
miny = min(r[3] for r in content)
maxy = max(r[3] + r[5] for r in content)
print('contenu   : x %0.3f .. %0.3f   y %0.3f .. %0.3f   (%d controles, %d decoratifs exclus)' % (minx, maxx, miny, maxy, len(content), len(rows) - len(content)))

frame = [r for r in rows if r[1] == 10]
if not frame:
    raise SystemExit('no frame control (idc 10)')
_, _, fx, fy, fw, fh = frame[0]
print('cadre     : x %0.3f .. %0.3f   y %0.3f .. %0.3f' % (fx, fx + fw, fy, fy + fh))

PAD = 0.012
need_w = maxx + PAD - fx
need_h = maxy + PAD - fy
print('cadre doit: w %0.3f (actuel %0.3f)   h %0.3f (actuel %0.3f)' % (need_w, fw, need_h, fh))

outside = [r for r in content if r[2] < fx - 0.001 or r[2] + r[4] > fx + fw + 0.001
           or r[3] < fy - 0.001 or r[3] + r[5] > fy + fh + 0.001]
if outside:
    print('')
    print('HORS CADRE (%d) - quand meme dessines et cliquables :' % len(outside))
    for cls, idc, x, y, w, h in outside:
        over = ''
        if x + w > fx + fw:
            over = '  <- deborde a droite de %0.3f' % (x + w - fx - fw)
        elif x < fx:
            over = '  <- deborde a gauche'
        print('  %-22s idc %-4s x %0.3f..%0.3f  y %0.3f..%0.3f%s' % (cls, idc, x, x + w, y, y + h, over))
else:
    print('')
    print('  tout le contenu est dans le cadre')

CHECK_ONLY = '--check' in sys.argv

if need_w > fw or need_h > fh:
    outside_note = 'HORS CADRE: le panneau doit etre elargi, ou le contenu recule'
    # The pattern matches the numbers LOOSELY, whatever precision they were
    # written with, and replaces them wholesale. Two earlier attempts pinned the
    # format and both failed on this same file: plain %s searched for "0.25"
    # where the file said "0.250", and %.3f searched for "0.160" where the file
    # said "0.16". The config does not use one consistent precision - the same
    # line reads "x = 0.250; y = 0.16; w = 0.500; h = 0.560" - so pinning the
    # format pins the tool to one revision of the file, and the failure mode is a
    # tool that silently stops repairing what it broke.
    pat = re.compile(r'(?m)^(\s*x = )[0-9.]+(; y = )[0-9.]+(; w = )[0-9.]+(; h = )[0-9.]+(;)')
    new, n = pat.subn(
        lambda m: '%s%.3f%s%.3f%s%.3f%s%.3f%s' % (m.group(1), fx, m.group(2), fy, m.group(3), need_w, m.group(4), need_h, m.group(5)),
        block, count=1)
    if n != 1:
        raise SystemExit('le cadre na pas ete retrouve, rien nest ecrit')
    if CHECK_ONLY:
        print('  ' + outside_note)
        raise SystemExit(1)
    io.open(P, 'w', encoding='utf-8', newline='\n').write(text[:start] + new + text[start + len(block):])
    print('')
    print('  cadre elargi a w %.3f h %.3f' % (need_w, need_h))
else:
    print('')
    print('  le cadre suffit')
    if outside:
        raise SystemExit(1)

# Decorative panels share the frame's width, or the dialog reads as two different
# panels depending on the row. This is a real defect and not a style opinion: the
# accent rule, the header and the footer are the only things that make the dialog
# look like ONE box, and when they disagree the eye says so immediately.
deco_rows = [r for r in rows if r[1] in DECOR and r[1] != 10]
mismatched = [r for r in deco_rows if abs(r[4] - fw) > 0.001]
if mismatched:
    print('')
    print('  PANNEAUX DECORATIFS INCOHERENTS (cadre w=%.3f) :' % fw)
    for cls, idc, x, y, w, h in mismatched:
        print('  %-22s idc %-4s w=%.3f  <- attendu %.3f' % (cls, idc, w, fw))
    raise SystemExit(1)
if deco_rows:
    print('  %d panneau(x) decoratif(s) alignes sur w=%.3f' % (len(deco_rows), fw))
