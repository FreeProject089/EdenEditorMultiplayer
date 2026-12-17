// Builds the website's own pages around the docs: site/credits.html, site/releases.html, tech.html, the gallery and
// latest-release card of site/index.html (from site/data/ and docs/releases/), the redirects from the old docs addresses,
// the 404 page, SEO, sitemap and robots. The docs pages come from MkDocs, run first:
//   python -m mkdocs build --strict && node tools/build_site_docs.cjs
// Run by Netlify and the Pages workflow; output not committed except the hashed assets.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
// EEM_SITE_DIR: build into a copy of site/ (tools/site_check.mjs does, so a check never touches the tracked files).
const SITE = process.env.EEM_SITE_DIR ? path.resolve(process.env.EEM_SITE_DIR) : path.join(ROOT, 'site');
const GH = 'https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main/';
const escH = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Releases: docs/releases/v<x.y.z>.md (+ .fr.md) -> the latest-release card on the home page and site/releases.html.
// Everything shown is read from those files (no number is typed here). Both languages are in the page; the site's
// split builds one page per language (tools/site_pages/build.cjs).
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
  const idxFile = path.join(SITE, 'index.html');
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
      '    <div class="relcta"><a class="btn" href="' + RGH + 'releases/latest">' + bi('Download', 'Télécharger') + '</a> <a class="btn" href="releases.html#v' + latest.v + '">' + bi('Read the notes', 'Lire les notes') + '</a> <a class="lnk2" href="releases.html">' + bi('All releases (' + rels.length + ')', 'Toutes les versions (' + rels.length + ')') + ' &rarr;</a></div>\n' +
      '  </div>';
    index = index.replace(/<!--REL-BEGIN-->[\s\S]*?<!--REL-END-->/, () => '<!--REL-BEGIN-->\n  ' + card + '\n  <!--REL-END-->');
  }
  // "New in <version>": four cards from site/data/new.json, shown only while that version is the latest published one.
  {
    let nw = null; try { nw = JSON.parse(fs.readFileSync(path.join(SITE, 'data', 'new.json'), 'utf8').replace(/^﻿/, '')); } catch (e) { nw = null; }
    let blk = '';
    if (nw && latest && nw.version === latest.v && Array.isArray(nw.cards) && nw.cards.length) {
      const t = (o, k) => escH((o && o[k]) || '');
      blk = '\n  <div class="nxt rv" id="next">\n    <div class="nxh"><h3>' + bi('New in ' + latest.v, 'Nouveau dans la ' + latest.v) + '</h3></div>\n' +
        '    <p class="sub">' + bi('Every change is in the <a href="releases.html#v' + latest.v + '">release notes</a>.', 'Tous les changements sont dans les <a href="releases.html#v' + latest.v + '">notes de version</a>.') + '</p>\n' +
        '    <div class="nxg">\n' + nw.cards.map((c) => '      <article class="nxc"><h4>' + bi(t(c.h, 'en'), t(c.h, 'fr')) + '</h4><p>' + bi(t(c.p, 'en'), t(c.p, 'fr')) + '</p></article>').join('\n') + '\n    </div>\n  </div>\n  ';
    } else if (nw && latest) console.warn('new: site/data/new.json is for v' + nw.version + ', the latest release is v' + latest.v + ': block hidden');
    index = index.replace(/<!--NEW-BEGIN-->[\s\S]*?<!--NEW-END-->/, () => '<!--NEW-BEGIN-->' + blk + '<!--NEW-END-->');
  }
  // Download block: cards generated from version.json and the real files in dist/ (sizes and dates are never typed by hand).
  {
    // The download block always names the newest PUBLISHED release (never a draft, never version.json, which may already be ahead).
    const ver = latest ? latest.v : JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).addon;
    const dist = path.join(ROOT, 'dist');
    const dlJson = path.join(SITE, 'data', 'downloads.json');
    let known = {}; try { known = JSON.parse(fs.readFileSync(dlJson, 'utf8')); } catch (e) { known = {}; }
    const kfiles = known.version === ver && known.files ? known.files : {};
    const live = {};
    // dist/ is absent on Netlify: fall back to the sizes last measured here (site/data/downloads.json, same version only).
    const stat = (n) => {
      let st = null; try { st = fs.statSync(path.join(dist, n)); } catch (e) { st = null; }
      if (st) { live[n] = { size: st.size, mtimeMs: Math.round(st.mtimeMs) }; return st; }
      return kfiles[n] ? { size: kfiles[n].size, mtimeMs: kfiles[n].mtimeMs } : null;
    };
    const mb = (b) => (b / 1048576 >= 1 ? (b / 1048576).toFixed(1) : (b / 1048576).toFixed(2)) + ' MB';
    const ico = (d) => '<span class="dli"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg></span>';
    // One card per file a release really publishes (tools/build_all.cjs, tools/release_all.cjs, tools/lib/rust_bins.cjs).
    // A card shows only when its file is known for THIS version (dist/ or site/data/downloads.json), so an old release
    // keeps the cards it had: 0.6.0 had the 0.6 app's own setup, 0.7.0 dropped it for the native app.
    // Since 0.7.0 the portable zip carries the app in @EEM\bin (tools/release.cjs); before, it was the mod alone.
    const rust = cmpV(ver, '0.7.0') <= 0;
    // The arm64 server's name carries no version: it counts only when this version's release folder holds it.
    const inRelease = (rel) => fs.existsSync(path.join(dist, 'release', 'EEM-' + ver, rel));
    const icSrv = '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>';
    const cards = [
      { f: 'EEM-' + ver + '-installer.exe', hot: 1, ic: '<path d="M12 3v12m-5-5l5 5 5-5M4 21h16"/>', t: ['Installer', 'Installeur'], tag: ['Everything in one', 'Tout en un'], who: ['The app, the mod and the server in one setup, with repair and uninstall.', 'L’appli, le mod et le serveur en une installation, avec réparation et désinstallation.'], os: 'Windows' },
      { f: 'EEM-' + ver + '-app-setup.exe', ic: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>', t: ['App only', 'Appli seule'], who: ['The 0.6 desktop app with its own setup. Add the mod separately.', 'L’appli de bureau 0.6 avec son installeur. Le mod s’ajoute à part.'], os: 'Windows' },
      rust
        ? { f: 'EEM-' + ver + '.zip', ic: '<path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/>', t: ['Portable', 'Portable'], who: ['The @EEM mod with the app and the server in @EEM\\bin. Copy it into Arma 3, nothing to install.', 'Le mod @EEM avec l’appli et le serveur dans @EEM\\bin. Copiez-le dans Arma 3, rien à installer.'], os: 'Windows' }
        : { f: 'EEM-' + ver + '.zip', ic: '<path d="M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8"/>', t: ['Mod only', 'Mod seul'], who: ['Copy @EEM into Arma 3. For people who already run the app or a server.', 'Copiez @EEM dans Arma 3. Pour ceux qui ont déjà l’appli ou un serveur.'], os: 'Windows / Linux' },
      { f: 'eem-app-' + ver + '-linux-x64.tar.gz', ic: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>', t: ['App for Linux', 'Appli pour Linux'], who: ['The app with the server and the command line. ./install-app.sh, no root. Hosts and manages a server; starting Arma and the internet tunnel are Windows only for now.', 'L’appli avec le serveur et la ligne de commande. ./install-app.sh, sans root. Héberge et gère un serveur ; lancer Arma et le tunnel internet restent réservés à Windows pour l’instant.'], os: 'Linux x64' },
      { f: 'eem-server-' + ver + '-linux.tar.gz', ic: icSrv, t: ['Server', 'Serveur'], who: ['Dedicated Linux server, static: no library to install. On Windows the server ships in the installer and the app.', 'Serveur Linux dédié, statique : aucune bibliothèque à installer. Sous Windows, le serveur est dans l’installeur et l’appli.'], os: 'Linux x64' },
      { f: 'eem-server-linux-arm64', proof: 'linux-arm64/eem-server', ic: icSrv, t: ['Server for ARM', 'Serveur pour ARM'], who: ['The same static server for 64-bit ARM (Raspberry Pi 4 and 5, ARM servers).', 'Le même serveur statique pour ARM 64 bits (Raspberry Pi 4 et 5, serveurs ARM).'], os: 'Linux arm64' },
      { f: 'EEM-' + ver + '-all.zip', ic: '<path d="M4 7h16M4 12h16M4 17h10"/>', t: ['Everything', 'Tout'], who: ['Every package of this version in one zip: Windows installers, the Linux kit, the Docker files, the command line.', 'Tous les paquets de cette version dans un zip : installeurs Windows, kit Linux, fichiers Docker, ligne de commande.'], os: 'Windows / Linux' }
    ];
    let newest = 0;
    const shown = cards.map((c) => [c, c.proof && !inRelease(c.proof) && !kfiles[c.f] ? null : stat(c.f)]).filter(([, st]) => st);
    const html = shown.length ? shown.map(([c, st]) => {
      if (st.mtimeMs > newest) newest = st.mtimeMs;
      const href = RGH + 'releases/latest/download/' + c.f;
      return '<article class="dlc rv' + (c.hot ? ' hot' : '') + '">' + (c.hot ? '<span class="dtag">' + bi(c.tag[0], c.tag[1]) + '</span>' : '') + ico(c.ic) +
        '<h3>' + bi(c.t[0], c.t[1]) + '</h3><code class="fn">' + c.f + '</code><p class="who">' + bi(c.who[0], c.who[1]) + '</p>' +
        '<p class="dlm"><span>' + c.os + '</span><b>' + mb(st.size) + '</b></p>' +
        '<a class="btn block" href="' + href + '">' + bi('Download', 'Télécharger') + '</a></article>';
    }).join('\n    ')
      // No file known for this version here (no dist/, no matching downloads.json): no card guesses a name.
      : '<p class="sub rv">' + bi('The files of v' + ver + ' are on the <a href="' + RGH + 'releases/tag/v' + ver + '">release page</a>.', 'Les fichiers de la v' + ver + ' sont sur la <a href="' + RGH + 'releases/tag/v' + ver + '">page de la version</a>.') + '</p>';
    if (Object.keys(live).length) { try { fs.writeFileSync(dlJson, JSON.stringify({ version: ver, files: Object.assign({}, kfiles, live) }, null, 2) + '\n'); } catch (e) { /* read-only checkout */ } }
    const day = newest ? (() => { const d = new Date(newest), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); })() : '';
    const newerDrafts = rels.filter((r) => r.status === 'draft' && latest && cmpV(r.v, latest.v) < 0);
    const blk = '<!--DL-BEGIN-->\n  <p class="sub dlver rv"><span class="pill">' + bi('Latest published', 'Dernière publiée') + '</span><span>v' + ver + (latest ? ' &middot; <time datetime="' + latest.date + '">' + latest.date + '</time>' : '') + '</span></p>\n  <div class="dlgrid">\n    ' + html + '\n  </div>\n' +
      '  <p class="callout rv"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg><span>' +
      bi('<b>Windows SmartScreen</b> may warn about a file it does not know yet. Click <b>More info</b>, then <b>Run anyway</b>.', '<b>Windows SmartScreen</b> peut signaler un fichier qu’il ne connaît pas encore. Cliquez sur <b>Plus d’infos</b>, puis <b>Exécuter quand même</b>.') + '</span></p>\n' +
      '  <div class="dlrow rv"><a class="btn" href="' + RGH + 'releases">' + bi('All releases', 'Toutes les versions') + '</a><a class="btn" href="releases.html#v' + ver + '">' + bi('Release notes', 'Notes de version') + '</a><a class="btn js-discord" href="https://discord.gg/9nv24TgwMu">Discord</a><a class="btn" href="' + RGH.slice(0, -1) + '">GitHub</a></div>\n' +
      '  <p class="note rv">' + (newerDrafts.length ? bi('Newer versions (' + newerDrafts.map((r) => 'v' + r.v).join(', ') + ') are drafts and not published yet; these buttons always give v' + ver + '. ', 'Les versions plus récentes (' + newerDrafts.map((r) => 'v' + r.v).join(', ') + ') sont des brouillons non publiés ; ces boutons donnent toujours la v' + ver + '. ') : '') + bi('Sizes of the v' + ver + ' files in <code>dist/</code>' + (day ? ', built ' + day : '') + '. SHA-256 sums are in <code>dist/SHA256SUMS</code> and on the release page.', 'Tailles des fichiers v' + ver + ' de <code>dist/</code>' + (day ? ', construits le ' + day : '') + '. Les sommes SHA-256 sont dans <code>dist/SHA256SUMS</code> et sur la page de la version.') + '</p>\n  <!--DL-END-->';
    index = index.replace(/<!--DL-BEGIN-->[\s\S]*?<!--DL-END-->/, () => blk);
  }
  fs.writeFileSync(idxFile, '﻿' + (crlf ? index.replace(/\n/g, '\r\n') : index));

  // site/version.json feeds the version chips: it follows the newest PUBLISHED release, never a draft.
  if (latest) {
    try {
      const svf = path.join(SITE, 'version.json'); const sv = JSON.parse(fs.readFileSync(svf, 'utf8').replace(/^﻿/, ''));
      if (sv.addon !== latest.v || sv.server !== latest.v || sv.launcher !== latest.v) { sv.addon = sv.server = sv.launcher = latest.v; fs.writeFileSync(svf, JSON.stringify(sv, null, 2) + '\n'); }
    } catch (e) { /* no site/version.json: nothing to keep in step */ }
  }

  // releases.html: the site's own header and footer, same level as index.html
  const head = index.slice(0, index.indexOf('<section class="hero"'));
  const foot = index.slice(index.indexOf('<footer'));
  const fixh = (h) => h.replace(/href="#(?!main")(\w+)"/g, 'href="index.html#$1"').replace('<a class="brand" href="index.html#top">', '<a class="brand" href="index.html">');
  const top = fixh(head).replace(/<title>.*?<\/title>/, '<title>EEM - Releases</title>')
    .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="Every EEM version with its patch notes, in English and French.">')
    .replace('<a href="releases.html">', '<a href="releases.html" class="cur">').replace('<body>', '<body class="page">');
  const bot = foot.replace(/href="#(?!main")(\w+)"/g, 'href="index.html#$1"').replace(/<div class="lb".*?<\/div>\n/s, '');
  // The changelog page. The full notes are MkDocs pages (docs/releases/v<x>/, French under docs/fr/); this page is the
  // short read: what is coming (a draft newer than the latest release), the latest release with its highlights, then
  // one line per older version. Every version keeps its #v<x.y.z> anchor, so old links still land on it.
  const notes = (r, en, fr) => '<a class="l-en' + (en.cls ? ' ' + en.cls : '') + '" href="docs/releases/v' + r.v + '/">' + en.t + '</a><a class="l-fr' + (fr.cls ? ' ' + fr.cls : '') + '" href="docs/fr/releases/v' + r.v + '/">' + fr.t + '</a>';
  const upcoming = latest ? rels.filter((r) => r.status === 'draft' && cmpV(r.v, latest.v) < 0) : rels.filter((r) => r.status === 'draft');
  const older = rels.filter((r) => r !== latest && !upcoming.includes(r));
  const chips = rels.map((r) => '<li><a href="#v' + r.v + '">v' + r.v + '</a></li>').join('');
  const hlBlock = (r) => (r.lang.en.hl || r.lang.fr.hl ? '<div class="relhl"><h3>' + bi('Highlights', 'Points forts') + '</h3>' + bi(r.lang.en.hl, r.lang.fr.hl) + '</div>' : '');
  const nextCards = upcoming.map((r) => '<article class="relcard rnext rv" id="v' + r.v + '">' +
    '<div class="relhead"><span class="relver">v' + r.v + '</span><span class="pill draft">' + bi('In preparation', 'En préparation') + '</span></div>' +
    '<p class="relsum">' + bi(r.lang.en.sum, r.lang.fr.sum) + '</p>' + hlBlock(r) +
    '<p class="rwait">' + bi('Not released yet' + (latest ? ': the Workshop and the download buttons still give v' + latest.v : '') + '. The notes may still change.', 'Pas encore sortie' + (latest ? ' : le Workshop et les boutons de téléchargement donnent toujours la v' + latest.v : '') + '. Les notes peuvent encore changer.') + '</p>' +
    '<div class="relcta">' + notes(r, { t: 'Read the draft notes', cls: 'btn' }, { t: 'Lire les notes en préparation', cls: 'btn' }) + '</div></article>').join('\n');
  const latestCard = latest ? '<article class="relcard rv" id="v' + latest.v + '">' +
    '<div class="relhead"><span class="relver">v' + latest.v + '</span><time datetime="' + latest.date + '">' + latest.date + '</time><span class="pill">' + bi('Latest release', 'Dernière version') + '</span></div>' +
    '<p class="relsum">' + bi(latest.lang.en.sum, latest.lang.fr.sum) + '</p>' + hlBlock(latest) +
    '<div class="relcta"><a class="btn" href="' + RGH + 'releases/latest">' + bi('Download', 'Télécharger') + '</a>' + notes(latest, { t: 'Full notes', cls: 'btn' }, { t: 'Notes complètes', cls: 'btn' }) + '</div></article>' : '';
  // One line per older version: site/data/changelog.json, else the first sentence of the notes summary.
  let lines = {}; try { lines = JSON.parse(fs.readFileSync(path.join(SITE, 'data', 'changelog.json'), 'utf8').replace(/^﻿/, '')).versions || {}; } catch (e) { lines = {}; }
  const oneLine = (r, lang) => {
    const l = lines[r.v] && lines[r.v][lang];
    if (l) return escH(l).replace(/`([^`]+)`/g, '<code>$1</code>');
    const s = r.lang[lang].sum;
    return s.split(/(?<=[.!?])\s+(?=[A-ZÀ-Ý«<])/)[0];
  };
  const rows = older.map((r) => {
    const pill = r.status === 'draft' ? '<span class="pill draft">' + bi('Not released on its own', 'Pas sortie seule') + '</span>' : '';
    const inner = (lang) => '<span class="relver">v' + r.v + '</span><time datetime="' + r.date + '">' + r.date + '</time><span class="rsum">' + oneLine(r, lang) + ' ' + pill + '</span><span class="rgo" aria-hidden="true"></span>';
    return '<li id="v' + r.v + '"><a class="rrow l-en" href="docs/releases/v' + r.v + '/">' + inner('en') + '</a><a class="rrow l-fr" href="docs/fr/releases/v' + r.v + '/">' + inner('fr') + '</a></li>';
  }).join('\n');
  const intro = '<p class="eyebrow">' + bi('Changelog', 'Notes de version') + '</p><h1>' + bi('What changed in EEM', 'Ce qui a changé dans EEM') + '</h1>' +
    '<p class="sub">' + bi('Newest first, in plain words. Every version has its full notes in the documentation, in English and French.',
      'Du plus récent au plus ancien, en clair. Chaque version a ses notes complètes dans la documentation, en anglais et en français.') + '</p>';
  const page = top + '<main id="main"><section class="rpage"><div class="wrap narrow">' + intro + '<ul class="rjump" aria-label="Versions">' + chips + '</ul>\n' +
    (nextCards ? '<h2>' + bi('Coming next', 'À venir') + '</h2>\n' + nextCards + '\n' : '') +
    (latestCard ? '<h2>' + bi('Latest release', 'Dernière version') + '</h2>\n' + latestCard + '\n' : '') +
    (rows ? '<h2>' + bi('Earlier versions', 'Versions précédentes') + '</h2>\n<ol class="rlist">' + rows + '</ol>\n' : '') +
    '<p class="note">' + bi('Sources: ', 'Sources : ') + '<a href="' + RGH + 'tree/main/docs/releases">docs/releases</a> &middot; <a href="' + RGH + 'releases">GitHub Releases</a> &middot; <a href="' + RGH + 'blob/main/CHANGELOG.md">CHANGELOG.md</a></p>' +
    '</div></section></main>\n' + bot;
  fs.writeFileSync(path.join(SITE, 'releases.html'), page);
  console.log('releases: ' + rels.length + ' versions -> site/releases.html' + (latest ? ', latest card v' + latest.v : ''));
}

// Gallery ("See it") and credits, both driven by site/data/*.json (see site/data/README.md).
const readJson = (rel, dflt) => { try { return JSON.parse(fs.readFileSync(rel.startsWith('site/') ? path.join(SITE, rel.slice(5)) : path.join(ROOT, rel), 'utf8').replace(/^﻿/, '')); } catch (e) { if (dflt !== undefined) return dflt; throw e; } };
const safeSrc = (s) => (s && /^(https:\/\/[^\s"'<>]+|[\w][\w.\-\/]*)$/.test(String(s)) && !String(s).includes('..') ? String(s) : '');
const safeLink = (s) => (/^https?:\/\/[^\s"'<>]+$/.test(String(s || '')) ? String(s) : '');
const tx = (v) => (v && typeof v === 'object' ? { en: v.en || '', fr: v.fr || v.en || '' } : { en: String(v || ''), fr: String(v || '') });

/** "See it" (site/data/gallery.json -> site/img/shots/): tools/site_pages/build.cjs. Returns [{ src, credit }]. */
function buildGallery() { return sitePages.buildSeeIt(); }

// "In Eden": every image in site/img/eden/ (tools/site_pages/build.cjs edenShots; captions from site/data/eden.json
// when it names the file). No image at all: no section, no heading, no nav link.
function buildEden() {
  const shots = sitePages.edenShots();
  // Home page: the section and its link in the footer's Product list, or nothing.
  const idxFile = path.join(SITE, 'index.html');
  let index = fs.readFileSync(idxFile, 'utf8').replace(/^﻿/, '');
  const crlf = index.includes('\r\n');
  index = index.replace(/\r\n/g, '\n');
  if (!/<!--EDEN-BEGIN-->/.test(index) || !/<!--EDENNAV-BEGIN-->/.test(index)) { console.error('eden: markers missing in site/index.html'); process.exitCode = 1; return shots; }
  const sec = shots.length ? '\n<section id="eden" class="sec"><div class="wrap">\n  <h2 class="rv">' + bi('In Eden', 'Dans Eden') + '</h2>\n  <p class="sub rv">' + bi('The EEM panel and menus inside the Arma 3 editor. Click a picture to see it full size.', 'Le panneau et les menus EEM dans l’éditeur d’Arma 3. Cliquez sur une image pour l’afficher en grand.') + '</p>\n  ' + edenGrid(shots, '') + '\n</div></section>\n' : '';
  index = index.replace(/<!--EDEN-BEGIN-->[\s\S]*?<!--EDEN-END-->/, () => '<!--EDEN-BEGIN-->' + sec + '<!--EDEN-END-->');
  index = index.replace(/<!--EDENNAV-BEGIN-->[\s\S]*?<!--EDENNAV-END-->/, () => '<!--EDENNAV-BEGIN-->' + (shots.length ? '<li><a href="#eden">' + bi('In Eden', 'Dans Eden') + '</a></li>' : '') + '<!--EDENNAV-END-->');
  fs.writeFileSync(idxFile, '﻿' + (crlf ? index.replace(/\n/g, '\r\n') : index));
  console.log('eden: ' + shots.length + ' image(s) in site/img/eden -> site/index.html');
  return shots;
}
/** The grid shared by the home page and the first-session docs page. pre: '' on the home page, '../' under docs/. lang: one language, or both. */
function edenGrid(shots, pre, lang) {
  const t = (v) => (lang ? escH(v[lang]) : bi(escH(v.en), escH(v.fr)));
  const style = '<style>.eden{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:24px;margin:24px 0 0;padding:0;list-style:none}' +
    '.eden figure{margin:0}.eden a{display:block;border:1px solid var(--frame);border-radius:10px;overflow:hidden;background:var(--sunken)}.eden a:hover{border-color:var(--ink-3)}' +
    '.eden img{display:block;width:100%;height:auto}.eden figcaption{margin:8px 0 0;color:var(--ink-2);font-size:14px}</style>';
  // Home page: a button that opens the site's lightbox (site.js). Docs pages have no lightbox: a link to the full image.
  const img = (s) => '<img src="' + pre + s.src + '" width="' + s.w + '" height="' + s.h + '" alt="' + escH(lang ? s.alt[lang] || s.alt.en : s.alt.en) + '" loading="lazy" decoding="async">';
  const open = (s) => pre === ''
    ? '<button type="button" class="zoom" data-shot="' + s.src + '" data-cap-en="' + escH(s.alt.en) + '" data-cap-fr="' + escH(s.alt.fr) + '" aria-label="Enlarge: ' + escH(s.alt.en) + '">' + img(s) + '</button>'
    : '<a href="' + pre + s.src + '">' + img(s) + '</a>';
  return style.replace('.eden a{', '.eden a,.eden .zoom{display:block;width:100%;padding:0;cursor:zoom-in;').replace('.eden a:hover{', '.eden a:hover,.eden .zoom:hover{') +
    '<ul class="eden">' + shots.map((s) => '<li><figure>' + open(s) + '<figcaption>' + t(s.cap) + '</figcaption></figure></li>').join('') + '</ul>';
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
  const media = (c.images || []).map((m) => ({ name: m.name, images: (m.images || []).slice(), link: m.link, note: m.note, role: m.role }));
  for (const g of gallery) {
    if (!g.credit) continue;
    let m = media.find((x) => key(x.name) === key(g.credit));
    if (!m) { m = { name: g.credit, images: [] }; media.push(m); }
    if (!m.images.includes(g.src)) m.images.push(g.src);
  }
  const idxFile = path.join(SITE, 'index.html');
  const index = fs.readFileSync(idxFile, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const head = index.slice(0, index.indexOf('<section class="hero"'));
  const foot = index.slice(index.indexOf('<footer'));
  const top = head.replace(/href="#(?!main")(\w+)"/g, 'href="index.html#$1"').replace('<a class="brand" href="index.html#top">', '<a class="brand" href="index.html">')
    .replace(/<title>.*?<\/title>/, '<title>EEM - Credits</title>').replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="Who built EEM and who contributed images.">').replace('<body>', '<body class="page">');
  const bot = foot.replace(/href="#(?!main")(\w+)"/g, 'href="index.html#$1"').replace(/<div class="lb".*?<\/div>\n/s, '');
  const nm = (o) => { const l = safeLink(o.link); return l ? '<a href="' + escH(l) + '" rel="noopener">' + escH(o.name) + '</a>' : escH(o.name); };
  const dev = devs.map((d) => {
    const r = tx(d.role), av = safeSrc(d.avatar);
    return '<li class="cred">' + (av ? '<img class="av" src="' + escH(av) + '" alt="" width="48" height="48" loading="lazy">' : '<span class="av" aria-hidden="true">' + escH(String(d.name).charAt(0).toUpperCase()) + '</span>') +
      '<div><b>' + nm(d) + '</b><span class="rl">' + bi(escH(r.en), escH(r.fr)) + '</span>' + (d.commits ? '<small>' + d.commits + ' ' + bi('commits', 'commits') + '</small>' : '') + '</div></li>';
  }).join('\n');
  const med = media.map((m) => '<li class="cred wide"><div><b>' + nm(m) + '</b>' + (m.role ? '<span class="rl">' + bi(escH(tx(m.role).en), escH(tx(m.role).fr)) + '</span>' : '') + (m.note ? '<small>' + escH(m.note) + '</small>' : '') +
    '<div class="thumbs">' + m.images.filter(safeSrc).map((s) => '<img src="' + escH(safeSrc(s)) + '" alt="" loading="lazy">').join('') + '</div></div></li>').join('\n');
  const page = top + '<main id="main"><section class="rpage"><div class="wrap narrow"><p class="eyebrow">' + bi('The people', 'Les personnes') + '</p><h1>' + bi('Credits', 'Crédits') + '</h1>' +
    '<p class="sub">' + bi('The people who build EEM, and the players who lent their screenshots.', 'Les personnes qui construisent EEM, et les joueurs qui ont prêté leurs captures.') + '</p>' +
    '<h2>' + bi('Developers &amp; contributors', 'Développeurs et contributeurs') + '</h2><ul class="creds">' + dev + '</ul>' + sitePages.support('h2') +
    '<h2>' + bi('Images &amp; media contributors', 'Images et médias') + '</h2><ul class="creds">' + (med || '<li class="cred wide"><div>' + bi('No one listed yet.', 'Personne pour le moment.') + '</div></li>') + '</ul>' +
    '<p class="note">' + bi('Want to be listed? Open a pull request on ', 'Vous voulez figurer ici ? Ouvrez une pull request sur ') + '<a href="' + RGH + 'blob/main/site/data/credits.json">site/data/credits.json</a>.</p></div></section></main>\n' + bot;
  fs.writeFileSync(path.join(SITE, 'credits.html'), page);
  console.log('credits: ' + devs.length + ' developers, ' + media.length + ' media credits -> site/credits.html');
}

// The docs themselves are built by MkDocs (python -m mkdocs build, mkdocs.yml) into site/docs/ before this script runs.
// What is left here: the old docs addresses keep working. Each one gets a small page that sends the browser on (works on
// any static host, GitHub Pages included) and a line in site/_redirects, which Netlify answers with a real 301.
function docsRedirects() {
  const docsDir = path.join(SITE, 'docs');
  if (!fs.existsSync(path.join(docsDir, 'index.html'))) {
    console.error('docs: site/docs/index.html is missing: run python -m mkdocs build first (pip install -r requirements-docs.txt)');
    process.exitCode = 1;
    return;
  }
  const { redirects } = require('./site_docs/nav.cjs');
  const seo = require('./site_seo.cjs');
  const base = seo.siteUrl();
  const map = redirects();
  const lines = ['# Old docs addresses -> the MkDocs pages. Written by tools/build_site_docs.cjs, do not edit.'];
  for (const [old, to] of Object.entries(map)) {
    const [dir, hash] = to.split('#');
    if (!fs.existsSync(path.join(docsDir, dir, 'index.html'))) { console.error('docs: redirect ' + old + ' -> ' + to + ': no such page'); process.exitCode = 1; continue; }
    fs.writeFileSync(path.join(docsDir, old), '<!doctype html>\n<html lang="' + (/(\.fr|_FR)\.html$/.test(old) ? 'fr' : 'en') + '">\n<head>\n<meta charset="utf-8">\n<title>Moved - EEM docs</title>\n<meta name="robots" content="noindex">\n' +
      '<meta http-equiv="refresh" content="0; url=' + escH(to) + '">\n<link rel="canonical" href="' + escH(base + '/docs/' + to) + '">\n</head>\n<body>\n<p>This page moved: <a href="' + escH(to) + '">' + escH(to) + '</a>.</p>\n</body>\n</html>\n');
    lines.push('/docs/' + old + ' /docs/' + dir + (hash ? '#' + hash : '') + ' 301!');
  }
  // /docs/search.json was the old search index; MkDocs has its own (docs/search/search_index.json).
  fs.writeFileSync(path.join(SITE, '_redirects'), lines.join('\n') + '\n');
  console.log('docs: ' + Object.keys(map).length + ' old addresses redirected (stub pages + site/_redirects)');
}

const sitePages = require('./site_pages/build.cjs');
async function main() {
  const { renderMarkdown } = await import(pathToFileURL(path.join(ROOT, 'tools', 'lib', 'markdown.mjs')).href);
  // The home page sections first (In Eden, gallery): releases.html and credits.html copy its header and nav, so
  // building them earlier would leave a link to a section the home page no longer has (releases.html -> index.html#eden).
  sitePages.stage();
  buildEden();
  const gallery = buildGallery();
  sitePages.buildCompat();
  buildReleases(renderMarkdown);
  buildCredits(gallery);
  const index = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8').replace(/^﻿/, '');
  require('./gen_site_tech.cjs'); // tech.html: header and footer from the index.html just built
  docsRedirects();
  const seo = require('./site_seo.cjs');
  seo.build404(index);
  seo.seoPass();
}
main().catch((e) => { console.error(e); process.exit(1); });
