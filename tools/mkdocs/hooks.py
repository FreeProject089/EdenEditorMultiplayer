"""MkDocs hooks for the EEM docs (mkdocs.yml: hooks). Build-time only, standard library only.

What they do, and why:

* Admonitions from plain Markdown. The pages under docs/user are also shown inside the EEM app, whose reader
  knows plain Markdown only. So a box is written as a quote that starts with a bold word:

      > **Warning** BattlEye blocks the extension. Start Arma without it.

  The app shows that as a quote; here it becomes a Material admonition. Words: Note, Tip, Warning,
  "If it goes wrong" and their French forms (Remarque, Astuce, Attention, "En cas de pépin").
* Figures: an image alone on its line, optionally followed by an italic caption line, becomes a <figure>.
* Links that leave docs/ (../../tools/x.cjs, ../../server-rs/README.md) point to the file on GitHub.
* Brand files come from assets/ (one source): the logo is inlined in the header, the favicon and the code font
  are copied into the built site.
* The translators' sheet (tools/i18n_sheet.cjs) is rebuilt and published under downloads/ at every build.
* The site's Content-Security-Policy (netlify.toml) allows scripts from 'self' only: the few inline scripts
  Material writes into each page are moved to small files next to the pages.
"""
from __future__ import annotations

import hashlib
import json
import os
import posixpath
import re
import subprocess
from urllib.parse import urljoin

from mkdocs.structure.files import File, InclusionLevel

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
REPO = "https://github.com/FreeProject089/EdenEditorMultiplayer"

# Brand files published with the docs: (source in the repo, path in the built site).
BRAND = [
    ("assets/icon/eem-32.png", "brand/favicon-32.png"),
    ("assets/font/plex-mono-400-latin.woff2", "brand/fonts/plex-mono-400-latin.woff2"),
    ("assets/font/plex-mono-400-latin-ext.woff2", "brand/fonts/plex-mono-400-latin-ext.woff2"),
    ("assets/font/plex-mono-500-latin.woff2", "brand/fonts/plex-mono-500-latin.woff2"),
    ("assets/font/plex-mono-500-latin-ext.woff2", "brand/fonts/plex-mono-500-latin-ext.woff2"),
    ("assets/font/OFL-ibmplexmono.txt", "brand/fonts/OFL-ibmplexmono.txt"),
]
LOGO = "assets/logo/eem-mark.svg"

# Admonition words: (type, title). The English words on .md pages, the French ones on .fr.md pages.
BOXES = {
    "Note": ("note", "Note"),
    "Tip": ("tip", "Tip"),
    "Warning": ("warning", "Warning"),
    "If it goes wrong": ("stuck", "If it goes wrong"),
    "Remarque": ("note", "Remarque"),
    "Astuce": ("tip", "Astuce"),
    "Attention": ("warning", "Attention"),
    "En cas de pépin": ("stuck", "En cas de pépin"),
}
BOX_RE = re.compile(r"^>\s?\*\*(" + "|".join(re.escape(k) for k in BOXES) + r")\*\*[ \t]*[:.]?[ \t]*(.*)$")
FENCE_RE = re.compile(r"^(\s*)(```|~~~)")
IMG_RE = re.compile(r"^!\[([^\]]*)\]\(([^)\s]+)\)\s*$")
CAP_RE = re.compile(r"^\*([^*].*?)\*\s*$")
LINK_RE = re.compile(r"(\]\()([^)\s]+)(\))")
SHEET_FILES = ("EEM-translations.xlsx", "EEM-translations.csv")
CODE_SPAN_RE = re.compile(r"(`+[^`]*`+)")


def _tokens_css() -> str:
    """The site's colours from theme/tokens.json (app.dark, app.light), as --eem-* variables per Material scheme."""
    with open(os.path.join(ROOT, "theme", "tokens.json"), encoding="utf-8-sig") as f:
        app = json.load(f)["app"]

    def block(d):
        return ";".join("--eem-%s:%s" % (re.sub(r"([a-z])([A-Z0-9])", r"\1-\2", k).lower(), v) for k, v in d.items() if isinstance(v, str))

    return '[data-md-color-scheme="slate"]{%s}[data-md-color-scheme="default"]{%s}' % (block(app["dark"]), block(app["light"]))


def on_config(config, **kwargs):
    with open(os.path.join(ROOT, LOGO), encoding="utf-8") as f:
        svg = f.read().strip()
    # Drawn in the header with the accent colour (fill="currentColor" in the source).
    config.extra["eem_logo_svg"] = re.sub(r"<svg ", '<svg aria-hidden="true" ', svg, count=1)
    config.extra["eem_tokens_css"] = _tokens_css()
    return config


def on_files(files, config, **kwargs):
    for src, dest in BRAND:
        path = os.path.join(ROOT, src)
        if not os.path.isfile(path):
            raise FileNotFoundError("docs brand file missing: " + src)
        files.append(File(os.path.basename(src), os.path.dirname(path), config["site_dir"], config["use_directory_urls"],
                          dest_uri=dest, inclusion=InclusionLevel.NOT_IN_NAV))
    # The translators' sheet is rebuilt from the i18n data at every build, so the copy on the site is never
    # older than the texts it lists. It is a download, not a page: docs/ holds no copy of it.
    sheet_dir = os.path.join(ROOT, "build", "i18n")
    try:
        subprocess.run(["node", os.path.join(ROOT, "tools", "i18n_sheet.cjs"), "--out", sheet_dir], check=True, capture_output=True)
    except (OSError, subprocess.CalledProcessError) as e:
        raise RuntimeError("translators' sheet not built (node tools/i18n_sheet.cjs): %s" % (getattr(e, "stderr", b"") or e)) from e
    for name in SHEET_FILES:
        files.append(File(name, sheet_dir, config["site_dir"], config["use_directory_urls"],
                          dest_uri="downloads/" + name, inclusion=InclusionLevel.NOT_IN_NAV))
    return files


def _outside_link(href: str, page) -> str | None:
    """A relative link that leaves docs/ (or points into an excluded folder) becomes a GitHub link."""
    if re.match(r"^([a-z]+:|#|/)", href, re.I):
        return None
    path, _, frag = href.partition("#")
    if not path:
        return None
    base = posixpath.dirname("docs/" + page.file.src_uri)
    target = posixpath.normpath(posixpath.join(base, path))
    inside = target.startswith("docs/") and not target.startswith("docs/img/")
    if inside:
        return None
    if target.startswith(".."):
        return REPO
    full = os.path.join(ROOT, target)
    kind = "tree" if os.path.isdir(full) or target.endswith("/") else "blob"
    return REPO + "/" + kind + "/main/" + target.rstrip("/") + ("#" + frag if frag else "")


LEGAL_FR = {"legal/TERMS.md": "legal/TERMS_FR.md", "legal/PRIVACY.md": "legal/PRIVACY_FR.md"}


def on_page_markdown(markdown, page, config, files, **kwargs):
    # The French build of a legal page shows the French text (its file keeps the historical _FR name).
    if config["theme"]["language"] == "fr" and page.file.src_uri in LEGAL_FR:
        with open(os.path.join(config["docs_dir"], LEGAL_FR[page.file.src_uri]), encoding="utf-8-sig") as f:
            markdown = f.read()
    lines = markdown.replace("\r\n", "\n").split("\n")
    out = []
    fence = None
    i = 0
    while i < len(lines):
        line = lines[i]
        m = FENCE_RE.match(line)
        if m:
            if fence is None:
                fence = m.group(2)
            elif m.group(2) == fence:
                fence = None
            out.append(line)
            i += 1
            continue
        if fence is not None:
            out.append(line)
            i += 1
            continue
        box = BOX_RE.match(line)
        if box:
            kind, title = BOXES[box.group(1)]
            body = [box.group(2)]
            i += 1
            while i < len(lines) and lines[i].startswith(">"):
                body.append(re.sub(r"^>\s?", "", lines[i]))
                i += 1
            out.append('!!! %s "%s"' % (kind, title))
            out.append("")
            out.extend(("    " + b) if b.strip() else "" for b in body)
            out.append("")
            continue
        img = IMG_RE.match(line.strip())
        if img and (i == 0 or not lines[i - 1].strip()):
            alt, src = img.group(1), img.group(2)
            cap = alt
            if i + 1 < len(lines) and CAP_RE.match(lines[i + 1].strip()):
                cap = CAP_RE.match(lines[i + 1].strip()).group(1)
                i += 1
            out.append('<figure markdown="span">')
            out.append("  ![%s](%s){ loading=lazy }" % (alt, src))
            out.append("  <figcaption>%s</figcaption>" % cap)
            out.append("</figure>")
            i += 1
            continue
        # Links that leave docs/, outside code spans.
        parts = CODE_SPAN_RE.split(line)
        for k in range(0, len(parts), 2):
            parts[k] = LINK_RE.sub(lambda mm: mm.group(1) + (_outside_link(mm.group(2), page) or mm.group(2)) + mm.group(3), parts[k])
        out.append("".join(parts))
        i += 1
    return "\n".join(out)


SCRIPT_RE = re.compile(r"<script>(.*?)</script>", re.S)


def _externalize(output: str, dest_path: str, config) -> str:
    depth = dest_path.replace("\\", "/").count("/")
    prefix = "../" * depth

    def repl(m):
        body = m.group(1).strip()
        if not body:
            return ""
        name = hashlib.sha256(body.encode("utf-8")).hexdigest()[:10] + ".js"
        target = os.path.join(config["site_dir"], "assets", "javascripts", "inline", name)
        if not os.path.exists(target):
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "w", encoding="utf-8", newline="\n") as f:
                f.write(body + "\n")
        return '<script src="%sassets/javascripts/inline/%s"></script>' % (prefix, name)

    return SCRIPT_RE.sub(repl, output)


ALT_RE = re.compile(r'<a href="([^"]*)" hreflang="([a-z]{2})" class="md-select__link">')


def _hreflang(output: str, page, config) -> str:
    """<link rel="alternate" hreflang> for the page and its twin, from the language switch Material draws."""
    here = posixpath.dirname(page.file.dest_uri.replace("\\", "/"))
    base = config["site_url"].rstrip("/") + "/" + (here + "/" if here else "")
    links = {}
    for href, lang in ALT_RE.findall(output):
        links[lang] = urljoin(base, href)
    if len(links) < 2:
        return output
    tags = "".join('<link rel="alternate" hreflang="%s" href="%s">' % (k, v) for k, v in sorted(links.items()))
    tags += '<link rel="alternate" hreflang="x-default" href="%s">' % links.get("en", "")
    return output.replace("</head>", tags + "\n</head>", 1)


def on_page_content(html, page, config, files, **kwargs):
    # The pages carry <a id="x"></a> anchors so that links keep working in the EEM app, whose headings may get other
    # ids (French headings, renamed sections). On the site, an anchor whose id a heading already has is a duplicate id:
    # drop it, the heading takes the link.
    heading_ids = set(re.findall(r'<h[1-6][^>]*\sid="([^"]+)"', html))
    return re.sub(r'<a id="([^"]+)"></a>', lambda m: "" if m.group(1) in heading_ids else m.group(0), html)


def on_post_page(output, page, config, **kwargs):
    return _externalize(_hreflang(output, page, config), page.file.dest_uri, config)


def on_post_template(output_content, template_name, config, **kwargs):
    if template_name.endswith(".html"):
        return _externalize(output_content, template_name, config)
    return output_content
