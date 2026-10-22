// Also builds site/credits.html, the gallery of site/index.html (site/data/*.json), site/releases.html and the latest-release card of site/index.html from docs/releases/.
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

// ---- Releases: docs/releases/v<x.y.z>.md (+ .fr.md) -> the latest-release card on the home page and site/releases.html.
// Everything shown is read from those files (no number is typed here). Both languages are in the page; the site's
// html lang picks one (.l-en / .l-fr in site.css).
const RGH = 'https://github.com/FreeProject089/EdenEditorMultiplayer/';
const cmpV = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return y[i] - x[i]; return 0; };
function readReleases(renderMarkdown) {
  const dir = path.join(ROOT, 'docs', 'releases');
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    const m = /^v(\d+\.\d+\.\d+)\.md$/.exec(f);
    if (!m) continue;
    const v = m[1], rec = { v, files: { en: 'docs/releases/' + f }, lang: {} };
    for (const lang of ['en', 'fr']) {
      const file = path.join(dir, lang === 'en' ? f : f.replace(/\.md$/, '.fr.md'));
      if (!fs.existsSync(file)) { console.error('releases: missing ' + path.relative(ROOT, file)); process.exitCode = 1; continue; }
      if (lang === 'fr') rec.files.fr = 'docs/releases/' + path.basename(file);
      const src = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
      const meta = /<!--\s*eem-release:([^>]*)-->/.exec(src);
      if (meta) { rec.date = (/date=(\S+)/.exec(meta[1]) || [])[1]; rec.status = (/status=(\S+)/.exec(meta[1]) || [])[1]; }
      let html = renderMarkdown(src.replace(/<!--[\s\S]*?-->/g, '')).html;
      const sum = (/<blockquote><p>([\s\S]*?)<\/p><\/blockquote>/.exec(html) || [])[1] || '';
      const hl = (/<h2 id="(?:highlights|points-forts)">[^<]*<\/h2>\s*(<ul>[\s\S]*?<\/ul>)/.exec(html) || [])[1] || '';
      const tag = 'v' + v.replace(/\./g, '-') + '-' + lang + '-';
      html = html.replace(/<h1[^>]*>[\s\S]*?<\/h1>\s*/, '').replace(/<blockquote>[\s\S]*?<\/blockquote>\s*/, '')
        .replace(/<h2 id="([^"]*)">/g, '<h3 id="' + tag + '$1">').replace(/<\/h2>/g, '</h3>');
      rec.lang[lang] = { sum, hl, html };
    }
    if (rec.lang.en && rec.lang.fr && rec.date) out.push(rec);
    else { console.error('releases: v' + v + ' needs both languages and an eem-release comment with a date'); process.exitCode = 1; }
  }
  return out.sort((a, b) => cmpV(a.v, b.v));
}
const bi = (en, fr) => '<span class="l-en">' + en + '</span><span class="l-fr">' + fr + '</span>';

function buildReleases(renderMarkdown) {
  const rels = readReleases(renderMarkdown);
  const idxFile = path.join(ROOT, 'site', 'index.html');
  let index = fs.readFileSync(idxFile, 'utf8').replace(/^﻿/, '');
  const crlf = index.includes('\r\n');
  index = index.replace(/\r\n/g, '\n');
  const latest = rels.find((r) => r.status !== 'draft');
  if (latest) {
    const L = latest.lang;
    const card = '<div class="relcard rv">\n' +
      '    <div class="relhead"><span class="relver">v' + latest.v + '</span><time datetime="' + latest.date + '">' + latest.date + '</time><span class="pill">' + bi('Latest', 'Dernière') + '</span></div>\n' +
      '    <p class="relsum">' + bi(L.en.sum, L.fr.sum) + '</p>\n' +
      '    <div class="relhl"><h3>' + bi('Highlights', 'Points forts') + '</h3>' + bi(L.en.hl, L.fr.hl) + '</div>\n' +
      '    <div class="relcta"><a class="btn primary" href="' + RGH + 'releases/latest">' + bi('Download', 'Télécharger') + '</a> <a class="btn" href="releases.html#v' + latest.v + '">' + bi('Read the notes', 'Lire les notes') + '</a> <a class="lnk2" href="releases.html">' + bi('All releases (' + rels.length + ')', 'Toutes les versions (' + rels.length + ')') + ' &rarr;</a></div>\n' +
      '  </div>';
    index = index.replace(/<!--REL-BEGIN-->[\s\S]*?<!--REL-END-->/, () => '<!--REL-BEGIN-->\n  ' + card + '\n  <!--REL-END-->');
  }
  // ---- Download block: cards generated from version.json and the real files in dist/ (sizes and dates are never typed by hand).
  {
    const ver = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).addon;
    const dist = path.join(ROOT, 'dist');
    const stat = (n) => { try { return fs.statSync(path.join(dist, n)); } catch (e) { return null; } };
    const mb = (b) => (b / 1048576 >= 1 ? (b / 1048576).toFixed(1) : (b / 1048576).toFixed(2)) + ' MB';
    const ico = (d) => '<span class="dli"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg></span>';
    const cards = [
      { f: 'EEM-' + ver + '-installer.exe', hot: 1, ic: '<path d="M12 3v12m-5-5l5 5 5-5M4 21h16"/>', t: ['Installer', 'Installeur'], tag: ['Recommended', 'Recommandé'], who: ['Everyone. Installs the app, the mod and the server, with repair and uninstall.', 'Tout le monde. Installe l’appli, le mod et le serveur, avec réparation et désinstallation.'], os: 'Windows' },
      { f: 'EEM-' + ver + '-app-setup.exe', ic: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>', t: ['App only', 'Appli seule'], who: ['The Tauri desktop app with its own setup. Add the mod separately.', 'L’appli de bureau Tauri avec son installeur. Le mod s’ajoute à part.'], os: 'Windows' },
      { f: 'EEM-' + ver + '.zip', ic: '<path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/>', t: ['Mod only', 'Mod seul'], who: ['Copy @EEM into Arma 3. For people who already run the app or a server.', 'Copiez @EEM dans Arma 3. Pour ceux qui ont déjà l’appli ou un serveur.'], os: 'Windows / Linux' },
      { f: 'eem-server-' + ver + '-linux.tar.gz', ic: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>', t: ['Server', 'Serveur'], who: ['Dedicated Linux server. On Windows the server ships in the installer and the app.', 'Serveur Linux dédié. Sous Windows, le serveur est dans l’installeur et l’appli.'], os: 'Linux' }
    ];
    let newest = 0;
    const html = cards.map((c) => {
      const st = stat(c.f); if (st && st.mtimeMs > newest) newest = st.mtimeMs;
      const href = RGH + 'releases/latest/download/' + c.f;
      return '<article class="dlc rv' + (c.hot ? ' hot' : '') + '">' + (c.hot ? '<span class="dtag">' + bi(c.tag[0], c.tag[1]) + '</span>' : '') + ico(c.ic) +
        '<h3>' + bi(c.t[0], c.t[1]) + '</h3><code class="fn">' + c.f + '</code><p class="who">' + bi(c.who[0], c.who[1]) + '</p>' +
        '<p class="dlm"><span>' + c.os + '</span>' + (st ? '<b>' + mb(st.size) + '</b>' : '') + '</p>' +
        '<a class="btn ' + (c.hot ? 'primary' : '') + ' block" href="' + href + '">' + bi('Download', 'Télécharger') + '</a></article>';
    }).join('\n    ');
    const day = newest ? (() => { const d = new Date(newest), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); })() : '';
    const blk = '<!--DL-BEGIN-->\n  <div class="dlgrid">\n    ' + html + '\n  </div>\n' +
      '  <p class="callout rv"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg><span>' +
      bi('<b>Windows SmartScreen</b> may warn about a file it does not know yet. Click <b>More info</b>, then <b>Run anyway</b>.', '<b>Windows SmartScreen</b> peut signaler un fichier qu’il ne connaît pas encore. Cliquez sur <b>Plus d’infos</b>, puis <b>Exécuter quand même</b>.') + '</span></p>\n' +
      '  <div class="dlrow rv"><a class="btn" href="' + RGH + 'releases">' + bi('All releases', 'Toutes les versions') + '</a><a class="btn" href="releases.html#v' + ver + '">' + bi('Release notes', 'Notes de version') + '</a><a class="btn js-discord" href="https://discord.gg/xxxx">Discord</a><a class="btn" href="' + RGH.slice(0, -1) + '">GitHub</a></div>\n' +
      '  <p class="note rv">' + bi('Sizes of the v' + ver + ' files in <code>dist/</code>' + (day ? ', built ' + day : '') + '. SHA-256 sums are in <code>dist/SHA256SUMS</code> and on the release page.', 'Tailles des fichiers v' + ver + ' de <code>dist/</code>' + (day ? ', construits le ' + day : '') + '. Les sommes SHA-256 sont dans <code>dist/SHA256SUMS</code> et sur la page de la version.') + '</p>\n  <!--DL-END-->';
    index = index.replace(/<!--DL-BEGIN-->[\s\S]*?<!--DL-END-->/, () => blk);
  }
  fs.writeFileSync(idxFile, '﻿' + (crlf ? index.replace(/\n/g, '\r\n') : index));

  // releases.html: the site's own header and footer, same level as index.html
  const head = index.slice(0, index.indexOf('<section class="hero"'));
  const foot = index.slice(index.indexOf('<footer'));
  const fixh = (h) => h.replace(/href="#(\w+)"/g, 'href="index.html#$1"').replace('<a class="brand" href="index.html#top">', '<a class="brand" href="index.html">');
  const top = fixh(head).replace(/<title>.*?<\/title>/, '<title>EEM - Releases</title>')
    .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="Every EEM version with its patch notes, in English and French.">')
    .replace('<a href="releases.html">', '<a href="releases.html" class="cur">').replace('<body>', '<body class="page">');
  const bot = foot.replace(/<div class="lb".*?<\/div>\n/s, '');
  const chips = rels.map((r) => '<li><a href="#v' + r.v + '">v' + r.v + '</a></li>').join('');
  const items = rels.map((r) => {
    const pill = r.status === 'draft' ? '<span class="pill draft">' + bi('Draft', 'Brouillon') + '</span>' : (r === latest ? '<span class="pill">' + bi('Latest', 'Dernière') + '</span>' : '');
    const gh = (p) => '<a href="' + RGH + 'blob/main/' + p + '">' + path.basename(p) + '</a>';
    return '<details class="rel rv" id="v' + r.v + '"' + (r === latest ? ' open' : '') + '><summary><span class="relver">v' + r.v + '</span><span><time datetime="' + r.date + '">' + r.date + '</time> ' + pill + '</span><span class="rsum">' + bi(r.lang.en.sum, r.lang.fr.sum) + '</span></summary>' +
      '<div class="relbody"><div class="l-en">' + r.lang.en.html + '</div><div class="l-fr">' + r.lang.fr.html + '</div>' +
      '<p class="src">Source: ' + gh(r.files.en) + ' &middot; ' + gh(r.files.fr) + '</p></div></details>';
  }).join('\n');
  const intro = '<h1>' + bi('Releases and patch notes', 'Versions et notes de version') + '</h1>' +
    '<p class="sub">' + bi('Every EEM version, newest first, written from the project history. Where a version has no git tag, its date comes from <code>version.json</code> and the commits.',
      'Toutes les versions d’EEM, de la plus récente à la plus ancienne, écrites à partir de l’historique du projet. Quand une version n’a pas de tag git, sa date vient de <code>version.json</code> et des commits.') + '</p>';
  const page = top + '<main id="main"><section class="rpage"><div class="wrap narrow">' + intro + '<ul class="rjump" aria-label="Versions">' + chips + '</ul>\n' + items + '\n' +
    '<p class="note">' + bi('Each version has an English and a French page in the repository: ', 'Chaque version a une page anglaise et une page française dans le dépôt : ') + '<a href="' + RGH + 'tree/main/docs/releases">docs/releases</a>. <a href="' + RGH + 'releases">GitHub Releases</a></p>' +
    '</div></section></main>\n' + bot;
  fs.writeFileSync(path.join(ROOT, 'site', 'releases.html'), page);
  console.log('releases: ' + rels.length + ' versions -> site/releases.html' + (latest ? ', latest card v' + latest.v : ''));
}

// ---- Gallery ("See it") and credits, both driven by site/data/*.json (see site/img/gallery/README.md, site/data/README.md).
const readJson = (rel, dflt) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/^﻿/, '')); } catch (e) { if (dflt !== undefined) return dflt; throw e; } };
const safeSrc = (s) => (s && /^(https:\/\/[^\s"'<>]+|[\w][\w.\-\/]*)$/.test(String(s)) && !String(s).includes('..') ? String(s) : '');
const safeLink = (s) => (/^https?:\/\/[^\s"'<>]+$/.test(String(s || '')) ? String(s) : '');
const tx = (v) => (v && typeof v === 'object' ? { en: v.en || '', fr: v.fr || v.en || '' } : { en: String(v || ''), fr: String(v || '') });

function buildGallery() {
  const list = (readJson('site/data/gallery.json', { images: [] }).images || []).filter((g) => safeSrc(g.src) && g.caption_en);
  const idxFile = path.join(ROOT, 'site', 'index.html');
  let index = fs.readFileSync(idxFile, 'utf8').replace(/^﻿/, '');
  const crlf = index.includes('\r\n');
  index = index.replace(/\r\n/g, '\n');
  const items = list.map((g) => '    <button class="shot rv" type="button" data-src="' + escH(safeSrc(g.src)) + '"><img loading="lazy" src="' + escH(safeSrc(g.src)) + '" alt="' + escH(g.caption_en) + '"><span><em class="l-en">' + escH(g.caption_en) + '</em><em class="l-fr">' + escH(g.caption_fr || g.caption_en) + '</em></span></button>').join('\n');
  if (!/<!--GAL-BEGIN-->/.test(index)) { console.error('gallery: markers missing in site/index.html'); process.exitCode = 1; return list; }
  index = index.replace(/<!--GAL-BEGIN-->[\s\S]*?<!--GAL-END-->/, () => '<!--GAL-BEGIN-->\n' + items + '\n    <!--GAL-END-->');
  fs.writeFileSync(idxFile, '﻿' + (crlf ? index.replace(/\n/g, '\r\n') : index));
  console.log('gallery: ' + list.length + ' images -> site/index.html');
  return list;
}

function gitAuthors() {
  const r = require('node:child_process').spawnSync('git', ['shortlog', '-sn', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').map((l) => /^\s*(\d+)\s+(.+?)\s*$/.exec(l)).filter(Boolean).map((m) => ({ name: m[2], n: +m[1] })).filter((a) => !/\[bot\]$/i.test(a.name) && !/@/.test(a.name));
}

function buildCredits(gallery) {
  const c = readJson('site/data/credits.json', { developers: [], images: [] });
  const key = (s) => String(s).toLowerCase().replace(/\s*\(.*\)\s*$/, '').trim();
  const devs = (c.developers || []).map((d) => Object.assign({}, d));
  for (const a of gitAuthors()) {
    const hit = devs.find((d) => key(d.name) === key(a.name));
    if (hit) hit.commits = a.n; else devs.push({ name: a.name, role: { en: 'Contributor', fr: 'Contributeur' }, commits: a.n });
  }
  const media = (c.images || []).map((m) => ({ name: m.name, images: (m.images || []).slice(), link: m.link, note: m.note }));
  for (const g of gallery) {
    if (!g.credit) continue;
    let m = media.find((x) => key(x.name) === key(g.credit));
    if (!m) { m = { name: g.credit, images: [] }; media.push(m); }
    if (!m.images.includes(g.src)) m.images.push(g.src);
  }
  const idxFile = path.join(ROOT, 'site', 'index.html');
  const index = fs.readFileSync(idxFile, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const head = index.slice(0, index.indexOf('<section class="hero"'));
  const foot = index.slice(index.indexOf('<footer'));
  const top = head.replace(/href="#(\w+)"/g, 'href="index.html#$1"').replace('<a class="brand" href="index.html#top">', '<a class="brand" href="index.html">')
    .replace(/<title>.*?<\/title>/, '<title>EEM - Credits</title>').replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="Who built EEM and who contributed images.">').replace('<body>', '<body class="page">');
  const bot = foot.replace(/<div class="lb".*?<\/div>\n/s, '');
  const nm = (o) => { const l = safeLink(o.link); return l ? '<a href="' + escH(l) + '" rel="noopener">' + escH(o.name) + '</a>' : escH(o.name); };
  const dev = devs.map((d) => {
    const r = tx(d.role), av = safeSrc(d.avatar);
    return '<li class="cred">' + (av ? '<img class="av" src="' + escH(av) + '" alt="" width="48" height="48" loading="lazy">' : '<span class="av" aria-hidden="true">' + escH(String(d.name).charAt(0).toUpperCase()) + '</span>') +
      '<div><b>' + nm(d) + '</b><span class="rl">' + bi(escH(r.en), escH(r.fr)) + '</span>' + (d.commits ? '<small>' + d.commits + ' ' + bi('commits', 'commits') + '</small>' : '') + '</div></li>';
  }).join('\n');
  const med = media.map((m) => '<li class="cred wide"><div><b>' + nm(m) + '</b>' + (m.note ? '<small>' + escH(m.note) + '</small>' : '') +
    '<div class="thumbs">' + m.images.filter(safeSrc).map((s) => '<img src="' + escH(safeSrc(s)) + '" alt="" loading="lazy">').join('') + '</div></div></li>').join('\n');
  const page = top + '<main id="main"><section class="rpage"><div class="wrap narrow"><h1>' + bi('Credits', 'Crédits') + '</h1>' +
    '<p class="sub">' + bi('The people behind EEM. Names come from the git history and from <code>site/data/credits.json</code>; no e-mail addresses are shown.', 'Les personnes derrière EEM. Les noms viennent de l’historique git et de <code>site/data/credits.json</code> ; aucune adresse e-mail n’est affichée.') + '</p>' +
    '<h2>' + bi('Developers &amp; contributors', 'Développeurs et contributeurs') + '</h2><ul class="creds">' + dev + '</ul>' +
    '<h2>' + bi('Images &amp; media contributors', 'Images et médias') + '</h2><ul class="creds">' + (med || '<li class="cred wide"><div>' + bi('No one listed yet.', 'Personne pour le moment.') + '</div></li>') + '</ul>' +
    '<p class="note">' + bi('Want to be listed? Open a pull request on ', 'Vous voulez figurer ici ? Ouvrez une pull request sur ') + '<a href="' + RGH + 'blob/main/site/data/credits.json">site/data/credits.json</a>.</p></div></section></main>\n' + bot;
  fs.writeFileSync(path.join(ROOT, 'site', 'credits.html'), page);
  console.log('credits: ' + devs.length + ' developers, ' + media.length + ' media credits -> site/credits.html');
}

async function main() {
  const { renderMarkdown } = await import(pathToFileURL(path.join(ROOT, 'launcher', 'src', 'ui', 'markdown.js')).href);
  buildReleases(renderMarkdown);
  buildCredits(buildGallery());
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
    .replace(/href="tech\.html"/g, 'href="../tech.html"').replace(/href="releases\.html"/g, 'href="../releases.html"').replace(/href="credits\.html"/g, 'href="../credits.html"').replace(/href="index\.html#/g, 'href="../index.html#').replace(/href="docs\/index.html"/g, 'href="index.html"').replace('<a href="#top">', '<a href="../index.html">');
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
