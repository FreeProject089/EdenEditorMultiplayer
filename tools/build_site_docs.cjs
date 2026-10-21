// Renders the main markdown docs to static HTML pages under site/docs/ (node tools/build_site_docs.cjs).
// Zero dependency: it reuses the launcher's own renderer (launcher/src/ui/markdown.js, which escapes all
// input and emits a fixed tag set). Output: site/docs/<NAME>.html, site/docs/index.html, site/docs/search.json.
// The Pages workflow runs it; the generated files are not committed (see .gitignore).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'site', 'docs');
const GROUPS = [
  ['Start', 'Démarrer', [['GUIDE', 'docs/GUIDE.md'], ['TESTERS', 'docs/TESTERS.md'], ['INSTALLERS', 'docs/INSTALLERS.md'], ['DEDICATED', 'docs/DEDICATED.md'], ['SERVER', 'docs/SERVER.md'], ['COMMANDS', 'docs/COMMANDS.md'], ['TROUBLESHOOTING', 'docs/TROUBLESHOOTING.md']]],
  ['Reference', 'Référence', [['ARCHITECTURE', 'docs/ARCHITECTURE.md'], ['PROTOCOL', 'docs/PROTOCOL.md'], ['BRANCHES', 'docs/BRANCHES.md'], ['CONFLICTS', 'docs/CONFLICTS.md'], ['CAPACITY', 'docs/CAPACITY.md']]],
  ['Legal', 'Légal', [['TERMS', 'docs/legal/TERMS.md'], ['TERMS_FR', 'docs/legal/TERMS_FR.md'], ['PRIVACY', 'docs/legal/PRIVACY.md'], ['PRIVACY_FR', 'docs/legal/PRIVACY_FR.md']]]
];
const GH = 'https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main/';
const escH = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function main() {
  const { renderMarkdown } = await import(pathToFileURL(path.join(ROOT, 'launcher', 'src', 'ui', 'markdown.js')).href);
  const index = fs.readFileSync(path.join(ROOT, 'site', 'index.html'), 'utf8');
  const known = new Map();
  const docs = [];
  for (const g of GROUPS) for (const [slug, rel] of g[2]) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) { console.error('missing ' + rel); process.exitCode = 1; continue; }
    const src = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
    const r = renderMarkdown(src);
    const h1 = r.headings.find((h) => h.level === 1);
    const d = { slug, rel, title: h1 ? h1.text : slug, html: r.html, headings: r.headings.filter((h) => h.level === 2 || h.level === 3), text: src, group: g };
    docs.push(d); known.set(path.basename(rel), slug);
  }
  // Page chrome = the site's own header and footer, with paths moved one level down.
  const head = index.slice(0, index.indexOf('<section class="hero"'));
  const foot = index.slice(index.indexOf('<footer'));
  const fix = (h) => h.replace(/(href|src)="(css|img|js)\//g, '$1="../$2/').replace(/href="#(\w+)"/g, 'href="../index.html#$1"')
    .replace('href="tech.html"', 'href="../tech.html"').replace(/href="docs\/index.html"/g, 'href="index.html"').replace('<a href="#top">', '<a href="../index.html">');
  const pageHead = fix(head).replace(/<title>.*?<\/title>/, '<title>EEM docs</title>').replace('</head>', '<link rel="stylesheet" href="../css/docs.css">\n</head>').replace('<body>', '<body class="page docs">');
  let pageFoot = fix(foot.replace(/<div class="lb".*?<\/div>\n/s, '')).replace('<script src="../js/site.js">', '<script src="../js/site.js"></script>\n<script src="../js/docs.js">');

  const side = (cur) => '<nav class="dnav" aria-label="Documentation"><details class="dd" open><summary>Documentation menu</summary><label class="srch"><span class="sr">Search</span><input id="dq" type="search" placeholder="Search the docs" autocomplete="off"></label><div id="dres" hidden></div><div id="dlist">' +
    GROUPS.map((g) => `<h4 data-i18n="g_${g[0]}">${g[0]}</h4><ul>` + docs.filter((d) => d.group === g).map((d) => `<li><a href="${d.slug}.html"${d.slug === cur ? ' aria-current="page"' : ''}>${escH(d.title)}</a></li>`).join('') + '</ul>').join('') + '</div></details></nav>';

  const link = (html) => html.replace(/href="([^"#]*?)([A-Za-z0-9_]+\.md)(#[^"]*)?"/g, (m, pre, name, hash) => {
    if (/^[a-z]+:/i.test(pre)) return m;
    if (known.has(name)) return `href="${known.get(name)}.html${hash || ''}"`;
    return m;
  });

  for (const d of docs) {
    const toc = d.headings.filter((h) => h.level === 2).map((h) => `<li><a href="#${h.id}">${escH(h.text)}</a></li>`).join('');
    const page = pageHead + `<main id="main" class="dmain"><div class="dwrap">${side(d.slug)}<article class="doc"><p class="src"><a href="${GH}${d.rel}">${escH(d.rel)}</a> &middot; <span data-i18n="d_note">Rendered from the repository. Most docs are in French; the legal texts and some guides come in both languages.</span></p>${link(d.html)}</article>${toc ? `<aside class="toc"><h4>On this page</h4><ul>${toc}</ul></aside>` : ''}</div></main>\n` + pageFoot;
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, d.slug + '.html'), page);
  }
  const lead = '<article class="doc"><h1>Documentation</h1><p>The main EEM guides, rendered from the repository. Pick one on the left, or search all of them.</p>' + GROUPS.map((g) => `<h2>${g[0]}</h2><ul>` + docs.filter((d) => d.group === g).map((d) => `<li><a href="${d.slug}.html">${escH(d.title)}</a></li>`).join('') + '</ul>').join('') + '</article>';
  fs.writeFileSync(path.join(OUT, 'index.html'), pageHead + `<main id="main" class="dmain"><div class="dwrap">${side('')}${lead}</div></main>\n` + pageFoot);
  const idx = docs.map((d) => ({ slug: d.slug, title: d.title, text: d.text.replace(/```[\s\S]*?```/g, ' ').replace(/[#*`|>_\[\]]/g, ' ').replace(/\s+/g, ' ').slice(0, 20000) }));
  fs.writeFileSync(path.join(OUT, 'search.json'), JSON.stringify(idx));
  console.log('docs: ' + docs.length + ' pages -> site/docs');
}
main().catch((e) => { console.error(e); process.exit(1); });
