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
  ['Start', 'Démarrer', [['GUIDE', 'docs/GUIDE.md'], ['TESTERS', 'docs/TESTERS.md'], ['INSTALLERS', 'docs/INSTALLERS.md'], ['DEDICATED', 'docs/DEDICATED.md'], ['HOSTING', 'docs/HOSTING.md'], ['SERVER', 'docs/SERVER.md'], ['COMMANDS', 'docs/COMMANDS.md'], ['TROUBLESHOOTING', 'docs/TROUBLESHOOTING.md']]],
  ['Reference', 'Référence', [['ARCHITECTURE', 'docs/ARCHITECTURE.md'], ['PROTOCOL', 'docs/PROTOCOL.md'], ['BRANCHES', 'docs/BRANCHES.md'], ['CONFLICTS', 'docs/CONFLICTS.md'], ['CAPACITY', 'docs/CAPACITY.md']]],
  ['Legal', 'Légal', [['TERMS', 'docs/legal/TERMS.md'], ['TERMS_FR', 'docs/legal/TERMS_FR.md'], ['PRIVACY', 'docs/legal/PRIVACY.md'], ['PRIVACY_FR', 'docs/legal/PRIVACY_FR.md']]]
];
const GH = 'https://github.com/FreeProject089/EdenEditorMultiplayer/blob/main/';
const escH = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- Releases: docs/releases/v<x.y.z>.md (+ .fr.md) -> the latest-release card on the home page and site/releases.html.
// Everything shown is read from those files (no number is typed here). Both languages are in the page; the site's
// html lang picks one (.l-en / .l-fr in site2.css).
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
    // The download block always names the newest PUBLISHED release (never a draft, never version.json, which may already be ahead).
    const ver = latest ? latest.v : JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8')).addon;
    const dist = path.join(ROOT, 'dist');
    const dlJson = path.join(ROOT, 'site', 'data', 'downloads.json');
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
    if (Object.keys(live).length) { try { fs.writeFileSync(dlJson, JSON.stringify({ version: ver, files: Object.assign({}, kfiles, live) }, null, 2) + '\n'); } catch (e) { /* read-only checkout */ } }
    const day = newest ? (() => { const d = new Date(newest), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); })() : '';
    const newerDrafts = rels.filter((r) => r.status === 'draft' && latest && cmpV(r.v, latest.v) < 0);
    const blk = '<!--DL-BEGIN-->\n  <p class="sub dlver rv"><span class="pill">' + bi('Latest published', 'Dernière publiée') + '</span><span>v' + ver + (latest ? ' &middot; <time datetime="' + latest.date + '">' + latest.date + '</time>' : '') + '</span></p>\n  <div class="dlgrid">\n    ' + html + '\n  </div>\n' +
      '  <p class="callout rv"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg><span>' +
      bi('<b>Windows SmartScreen</b> may warn about a file it does not know yet. Click <b>More info</b>, then <b>Run anyway</b>.', '<b>Windows SmartScreen</b> peut signaler un fichier qu’il ne connaît pas encore. Cliquez sur <b>Plus d’infos</b>, puis <b>Exécuter quand même</b>.') + '</span></p>\n' +
      '  <div class="dlrow rv"><a class="btn" href="' + RGH + 'releases">' + bi('All releases', 'Toutes les versions') + '</a><a class="btn" href="releases.html#v' + ver + '">' + bi('Release notes', 'Notes de version') + '</a><a class="btn js-discord" href="https://discord.gg/xxxx">Discord</a><a class="btn" href="' + RGH.slice(0, -1) + '">GitHub</a></div>\n' +
      '  <p class="note rv">' + (newerDrafts.length ? bi('Newer versions (' + newerDrafts.map((r) => 'v' + r.v).join(', ') + ') are drafts and not published yet; these buttons always give v' + ver + '. ', 'Les versions plus récentes (' + newerDrafts.map((r) => 'v' + r.v).join(', ') + ') sont des brouillons non publiés ; ces boutons donnent toujours la v' + ver + '. ') : '') + bi('Sizes of the v' + ver + ' files in <code>dist/</code>' + (day ? ', built ' + day : '') + '. SHA-256 sums are in <code>dist/SHA256SUMS</code> and on the release page.', 'Tailles des fichiers v' + ver + ' de <code>dist/</code>' + (day ? ', construits le ' + day : '') + '. Les sommes SHA-256 sont dans <code>dist/SHA256SUMS</code> et sur la page de la version.') + '</p>\n  <!--DL-END-->';
    index = index.replace(/<!--DL-BEGIN-->[\s\S]*?<!--DL-END-->/, () => blk);
  }
  fs.writeFileSync(idxFile, '﻿' + (crlf ? index.replace(/\n/g, '\r\n') : index));

  // site/version.json feeds the version chips: it follows the newest PUBLISHED release, never a draft.
  if (latest) {
    try {
      const svf = path.join(ROOT, 'site', 'version.json'); const sv = JSON.parse(fs.readFileSync(svf, 'utf8').replace(/^﻿/, ''));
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
  const chips = rels.map((r) => '<li><a href="#v' + r.v + '">v' + r.v + '</a></li>').join('');
  const items = rels.map((r) => {
    const pill = r.status === 'draft' ? '<span class="pill draft">' + bi('Draft', 'Brouillon') + '</span>' : (r === latest ? '<span class="pill">' + bi('Latest', 'Dernière') + '</span>' : '');
    const gh = (p) => '<a href="' + RGH + 'blob/main/' + p + '">' + path.basename(p) + '</a>';
    return '<details class="rel rv' + (r.status === 'draft' ? ' isdraft' : '') + '" id="v' + r.v + '"' + (r === latest ? ' open' : '') + '><summary><span class="relver">v' + r.v + '</span><span><time datetime="' + r.date + '">' + r.date + '</time> ' + pill + '</span><span class="rsum">' + bi(r.lang.en.sum, r.lang.fr.sum) + '</span></summary>' +
      '<div class="relbody"><div class="l-en">' + r.lang.en.html + '</div><div class="l-fr">' + r.lang.fr.html + '</div>' +
      '<p class="src">Source: ' + gh(r.files.en) + ' &middot; ' + gh(r.files.fr) + '</p></div></details>';
  }).join('\n');
  const ndraft = rels.filter((r) => r.status === 'draft').length;
  const banner = ndraft ? '<p class="callout rdraft"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg><span>' +
    bi('<b>' + ndraft + ' draft' + (ndraft > 1 ? 's' : '') + '</b> below ' + (ndraft > 1 ? 'were' : 'was') + ' never published as ' + (ndraft > 1 ? 'their own GitHub releases' : 'its own GitHub release') + '. The download buttons give the latest published version' + (latest ? ', <b>v' + latest.v + '</b>' : '') + '.',
      '<b>' + ndraft + ' brouillon' + (ndraft > 1 ? 's' : '') + '</b> ci-dessous ' + (ndraft > 1 ? 'n’ont' : 'n’a') + ' jamais été publié' + (ndraft > 1 ? 's' : '') + ' comme ' + (ndraft > 1 ? 'versions GitHub à part entière' : 'version GitHub à part entière') + '. Les boutons de téléchargement donnent la dernière version publiée' + (latest ? ', <b>v' + latest.v + '</b>' : '') + '.') + '</span></p>' : '';
  const intro = '<p class="eyebrow">' + bi('Releases', 'Versions') + '</p><h1>' + bi('Releases and patch notes', 'Versions et notes de version') + '</h1>' +
    '<p class="sub">' + bi('Every EEM version, newest first, written from the project history. Where a version has no git tag, its date comes from <code>version.json</code> and the commits.',
      'Toutes les versions d’EEM, de la plus récente à la plus ancienne, écrites à partir de l’historique du projet. Quand une version n’a pas de tag git, sa date vient de <code>version.json</code> et des commits.') + '</p>';
  const page = top + '<main id="main"><section class="rpage"><div class="wrap narrow">' + intro + '<ul class="rjump" aria-label="Versions">' + chips + '</ul>' + banner + '\n<div class="rtl">' + items + '</div>\n' +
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

// ---- Architecture diagram (home, "how it works"): two inline SVGs (wide + vertical), static, details panel.
function buildArchHtml() {
  const T = (x, y, cls, en, fr, anchor) => {
    const a = anchor ? ' text-anchor="' + anchor + '"' : '';
    return '<text class="' + cls + ' l-en" x="' + x + '" y="' + y + '"' + a + '>' + en + '</text><text class="' + cls + ' l-fr" x="' + x + '" y="' + y + '"' + a + '>' + fr + '</text>';
  };
  const ico = {
    eden: '<path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/>',
    dll: '<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="10" y="10" width="4" height="4"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    srv: '<rect x="3" y="3" width="18" height="5" rx="1.5"/><rect x="3" y="10" width="18" height="5" rx="1.5"/><rect x="3" y="17" width="18" height="5" rx="1.5"/><path d="M7 5.5h.01M7 12.5h.01M7 19.5h.01"/>',
    br: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="9" r="2"/><path d="M6 7v10M18 11c0 4-6 3-12 6"/>',
    ver: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    jr: '<path d="M5 3h14v18H5z"/><path d="M9 8h6M9 12h6M9 16h4"/>'
  };
  const icon = (k, x, y, sc, cls) => '<g class="ic ' + (cls || '') + '" transform="translate(' + x + ' ' + y + ') scale(' + sc + ')" fill="none" stroke-linecap="round" stroke-linejoin="round">' + ico[k] + '</g>';
  const COL = ['var(--accent)', 'var(--ink)', 'var(--ink-3)'];
  const avatars = (x, y, r) => COL.map((c, i) => '<g class="av"><circle cx="' + (x + i * r * 1.35) + '" cy="' + y + '" r="' + r + '" fill="' + c + '"/><text x="' + (x + i * r * 1.35) + '" y="' + (y + r * 0.36) + '" text-anchor="middle" class="avt" style="font-size:' + Math.round(r * 0.95) + 'px">' + 'ABC'[i] + '</text></g>').join('');
  const chip = (cx, cy, label, w) => '<g class="pc"><rect x="' + (cx - w / 2) + '" y="' + (cy - 11) + '" width="' + w + '" height="22" rx="11"/><text x="' + cx + '" y="' + (cy + 4) + '" text-anchor="middle">' + label + '</text></g>';
  const packets = () => ''; // the diagram is static: no moving packets
  const node = (k, label, body) => '<g class="nd" data-k="' + k + '" tabindex="0" role="button" aria-label="' + label + '">' + body + '</g>';
  const sub = (x, y, w, k, en, fr) => '<g class="sc"><rect x="' + x + '" y="' + y + '" width="' + w + '" height="34" rx="9"/>' + icon(k, x + 10, y + 9, 0.67, 'sm') + T(x + 34, y + 22, 'scl', en, fr) + '</g>';

  // ---- wide layout, 1200 x 380
  const W = (() => {
    const l1 = 'M192 190H312', l2 = 'M452 190H582', l3 = 'M852 190H982';
    const line = (d) => '<path class="lk" d="' + d + '" marker-end="url(#ah-d)"/>';
    const glow = '';
    return '<svg class="arch d" viewBox="0 24 1200 332" role="group" aria-labelledby="arch-t-d"><title id="arch-t-d">EEM architecture</title>' +
      '<defs><marker id="ah-d" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 1L9 5L0 9z" fill="var(--acc)"/></marker></defs>' +
      glow + line(l1) + line(l2) + line(l3) + packets(l1, 3, 2.4) + packets(l2, 3, 2.4) + packets(l3, 3, 2.4) +
      chip(252, 160, 'callExtension', 118) + chip(517, 160, 'WebSocket v:1', 118) + chip(917, 160, 'op.broadcast', 110) +
      node('eden', 'Eden + addon', '<rect class="nb" x="10" y="108" width="182" height="164" rx="16"/>' + icon('eden', 77, 126, 2, '') +
        T(101, 202, 'nt', 'Eden + addon', 'Eden + addon', 'middle') + T(101, 226, 'nc', 'SQF: one op per edit', 'SQF : 1 op par édition', 'middle')) +
      node('dll', 'Extension DLL', '<rect class="nb" x="322" y="125" width="130" height="130" rx="16"/>' + icon('dll', 361, 142, 2, '') +
        T(387, 216, 'nt s', 'Extension DLL', 'DLL d’extension', 'middle') + T(387, 238, 'nc', 'Transport only', 'Transport seul', 'middle')) +
      node('srv', 'Authoritative server', '<rect class="nb srvb" x="590" y="38" width="262" height="304" rx="20"/>' + icon('srv', 696, 56, 2.2, 'big') +
        T(721, 134, 'nt xl', 'Authoritative server', 'Serveur faisant autorité', 'middle') + T(721, 158, 'nc', 'Validates, orders, stamps', 'Valide, ordonne, estampille', 'middle') +
        sub(626, 184, 190, 'br', 'Branches', 'Branches') + sub(626, 228, 190, 'ver', 'Versions', 'Versions') + sub(626, 272, 190, 'jr', 'Journal', 'Journal')) +
      node('mem', 'Other members', '<rect class="nb" x="990" y="108" width="200" height="164" rx="16"/>' + avatars(1062, 148, 21) +
        T(1090, 202, 'nt', 'Other members', 'Les autres membres', 'middle') + T(1090, 226, 'nc', 'Same op, same order', 'Même op, même ordre', 'middle')) +
      '</svg>';
  })();

  // ---- vertical layout, 360 x 720
  const V = (() => {
    const l1 = 'M180 98V166', l2 = 'M180 262V330', l3 = 'M180 484V552';
    const line = (d) => '<path class="lk" d="' + d + '" marker-end="url(#ah-m)"/>';
    const row = (k, y, h, label, en, fr, cEn, cFr, extra) => node(k, label, '<rect class="nb' + (k === 'srv' ? ' srvb' : '') + '" x="' + (k === 'srv' ? 12 : 30) + '" y="' + y + '" width="' + (k === 'srv' ? 336 : 300) + '" height="' + h + '" rx="16"/>' + extra +
      T(k === 'srv' ? 98 : k === 'mem' ? 130 : 96, y + 40, 'nt' + (k === 'srv' ? ' xl' : ''), en, fr) + T(k === 'srv' ? 98 : k === 'mem' ? 130 : 96, y + 62, 'nc', cEn, cFr));
    return '<svg class="arch m" viewBox="0 0 360 656" role="group" aria-labelledby="arch-t-m"><title id="arch-t-m">EEM architecture</title>' +
      '<defs><marker id="ah-m" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 1L9 5L0 9z" fill="var(--acc)"/></marker></defs>' +
      line(l1) + line(l2) + line(l3) + packets(l1, 2, 1.8) + packets(l2, 2, 1.8) + packets(l3, 2, 1.8) +
      chip(268, 132, 'callExtension', 118) + chip(268, 296, 'WebSocket v:1', 118) + chip(268, 518, 'op.broadcast', 110) +
      row('eden', 4, 94, 'Eden + addon', 'Eden + addon', 'Eden + addon', 'SQF: one op per edit', 'SQF : 1 op par édition', icon('eden', 44, 28, 1.9, '')) +
      row('dll', 168, 94, 'Extension DLL', 'Extension DLL', 'DLL d’extension', 'Transport only', 'Transport seul', icon('dll', 44, 192, 1.9, '')) +
      row('srv', 332, 152, 'Authoritative server', 'Authoritative server', 'Serveur faisant autorité', 'Validates, orders, stamps', 'Valide, ordonne, estampille', icon('srv', 34, 354, 2.2, 'big') +
        '<g class="sc"><rect x="26" y="418" width="96" height="34" rx="9"/>' + icon('br', 34, 427, 0.67, 'sm') + T(58, 440, 'scl', 'Branches', 'Branches') + '</g>' +
        '<g class="sc"><rect x="132" y="418" width="96" height="34" rx="9"/>' + icon('ver', 140, 427, 0.67, 'sm') + T(164, 440, 'scl', 'Versions', 'Versions') + '</g>' +
        '<g class="sc"><rect x="238" y="418" width="96" height="34" rx="9"/>' + icon('jr', 246, 427, 0.67, 'sm') + T(270, 440, 'scl', 'Journal', 'Journal') + '</g>') +
      row('mem', 554, 94, 'Other members', 'Other members', 'Les autres membres', 'Same op, same order', 'Même op, même ordre', avatars(54, 601, 16)) +
      '</svg>';
  })();

  const P = (k, en, fr) => '<div class="ad" data-k="' + k + '"' + (k === 'srv' ? '' : ' hidden') + '>' + bi(en, fr) + '</div>';
  const panel = '<div class="adp" id="archPanel" aria-live="polite"><p class="adh">' + bi('Tap or hover a block for the details.', 'Touchez ou survolez un bloc pour le détail.') + '</p>' +
    P('eden', '<b>Eden + addon.</b> The SQF adapter: <code>OnHistoryChange</code>, diff, one operation per edit. An echo guard drops the changes the addon applies itself.', '<b>Eden + addon.</b> L’adaptateur SQF : <code>OnHistoryChange</code>, diff, une opération par édition. Un garde-fou d’écho ignore les changements que l’addon applique lui-même.') +
    P('dll', '<b>Extension DLL.</b> Transport only: no memory access, no hooks. It sends and polls frames through <code>callExtension "EEM"</code>.', '<b>DLL d’extension.</b> Transport seul : pas d’accès mémoire, pas de hooks. Elle envoie et lit les trames via <code>callExtension "EEM"</code>.') +
    P('srv', '<b>Authoritative server (Node, no dependency).</b> The single ordering point: it validates, drops duplicate operationIds and stamps the next revision. <b>Branches</b>: each member sits on their own, a merge replays as fresh revisions. <b>Versions</b>: saved snapshots (ring of 10), restored on request. <b>Journal</b>: JSONL op log on disk, joining = latest snapshot + later ops. The HTTP <code>/v1</code> fallback carries the same JSON.', '<b>Serveur faisant autorité (Node, sans dépendance).</b> L’unique point d’ordre : il valide, écarte les operationId en double et estampille la révision suivante. <b>Branches</b> : chaque membre sur la sienne, une fusion rejoue en nouvelles révisions. <b>Versions</b> : snapshots enregistrés (10 max), restauration à la demande. <b>Journal</b> : journal d’ops JSONL sur disque, rejoindre = dernier snapshot + ops suivantes. Le repli HTTP <code>/v1</code> porte le même JSON.') +
    P('mem', '<b>Other members.</b> The same operation, in the same order, applied in their Eden. Only members on that branch receive it.', '<b>Les autres membres.</b> La même opération, dans le même ordre, appliquée dans leur Eden. Seuls les membres de cette branche la reçoivent.') + '</div>';
  return '<div class="archwrap">' + W + V + panel + '</div>';
}

function buildGallery() {
  const list = (readJson('site/data/gallery.json', { images: [] }).images || []).filter((g) => safeSrc(g.src) && g.caption_en);
  const idxFile = path.join(ROOT, 'site', 'index.html');
  let index = fs.readFileSync(idxFile, 'utf8').replace(/^﻿/, '');
  const crlf = index.includes('\r\n');
  index = index.replace(/\r\n/g, '\n');
  // The product tour: tabs + one large screenshot with numbered hotspots + the matching numbered lines.
  // Per image (site/data/gallery.json): tab_en/fr, points_en/fr, spots [{x,y}] in percent of the image.
  const nTabs = list.length;
  const tabOf = (g) => ({ en: g.tab_en || String(g.caption_en).split(':')[0], fr: g.tab_fr || g.tab_en || String(g.caption_fr || g.caption_en).split(/\s?:/)[0] });
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(100, n)) * 10) / 10 : 0; };
  const tabs = list.map((g, i) => '<button type="button" role="tab" class="vt" id="vt-' + i + '" data-i="' + i + '" aria-selected="' + (i === 0) + '" aria-controls="vs-' + i + '" tabindex="' + (i === 0 ? 0 : -1) + '">' + bi(escH(tabOf(g).en), escH(tabOf(g).fr)) + '</button>').join('');
  const slides = list.map((g, i) => {
    const t2 = tabOf(g), en = g.points_en || [], fr = g.points_fr || en;
    const sp = Array.isArray(g.spots) ? g.spots.slice(0, en.length) : [];
    const mk = sp.map((s, k) => '<span class="mk" data-n="' + (k + 1) + '" style="left:' + num(s.x) + '%;top:' + num(s.y) + '%"><b>' + (k + 1) + '</b></span>').join('');
    const src = escH(safeSrc(g.src));
    return '<div class="vs' + (i === 0 ? ' on' : '') + '" role="tabpanel" id="vs-' + i + '" aria-labelledby="vt-' + i + '" data-i="' + i + '" data-src="' + src + '" data-tab-en="' + escH(t2.en) + '" data-tab-fr="' + escH(t2.fr) + '" data-cap-en="' + escH(g.caption_en) + '" data-cap-fr="' + escH(g.caption_fr || g.caption_en) + '">' +
      '<button type="button" class="zoom" data-shot="' + src + '" aria-label="Enlarge the screenshot"><img ' + (i === 0 ? 'src' : 'data-src') + '="' + src + '" alt="' + escH(g.caption_en) + '"' + (g.w && g.h ? ' width="' + g.w + '" height="' + g.h + '"' : '') + '></button>' +
      (mk ? '<div class="spots" aria-hidden="true">' + mk + '</div>' : '') + '</div>';
  }).join('');
  const infos = list.map((g, i) => {
    const en = g.points_en || [], fr = g.points_fr || en;
    const ol = en.length ? '<ol class="vpts">' + en.map((p, k) => '<li tabindex="0" data-n="' + (k + 1) + '"><span class="n" aria-hidden="true">' + (k + 1) + '</span><span class="tx">' + bi(escH(p), escH(fr[k] || p)) + '</span></li>').join('') + '</ol>' : '';
    return '<div class="vi' + (i === 0 ? ' on' : '') + '" data-i="' + i + '"><p class="vcap">' + bi(escH(g.caption_en), escH(g.caption_fr || g.caption_en)) + '</p>' + ol + '</div>';
  }).join('');
  const chev = (d) => '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const viewer = '<div class="viewer" id="viewer" data-count="' + nTabs + '">' +
    '<div class="vtabs rv" role="tablist" aria-label="Screens of the app" id="vtabs">' + tabs + '</div>' +
    '<div class="vframe win rv"><div class="win-bar"><i></i><i></i><i></i></div><div class="vstage" id="vstage">' + slides + '</div></div>' +
    '<div class="vbar"><p class="vcount mono" aria-live="polite"><span id="vcur">1</span> / ' + nTabs + '</p><div class="vnav"><button type="button" class="vb" id="vprev" aria-label="Previous screen">' + chev('M15 5l-7 7 7 7') + '</button><button type="button" class="vb" id="vnext" aria-label="Next screen">' + chev('M9 5l7 7-7 7') + '</button></div></div>' +
    '<div class="vtext">' + infos + '</div></div>';
  if (!/<!--GAL-BEGIN-->/.test(index)) { console.error('gallery: markers missing in site/index.html'); process.exitCode = 1; return list; }
  index = index.replace(/<!--GAL-BEGIN-->[\s\S]*?<!--GAL-END-->/, () => '<!--GAL-BEGIN-->\n  ' + viewer + '\n  <!--GAL-END-->');
  // The screenshots are of the published launcher, so the note names the published version (site/version.json), not version.json.
  const gv = readJson('site/data/gallery.json').shotsVersion || readJson('site/version.json', readJson('version.json')).launcher;
  const gnew = readJson('site/version.json', readJson('version.json')).launcher;
  const gnote = '<!--GALN-BEGIN--><p class="note rv">' + bi('Real screenshots of the v' + gv + ' launcher' + '' + ', taken from a real launcher on a scratch server (tools/launcher_shots.mjs --gallery). In-Eden captures are added only when they come from a real run.', 'Vraies captures du launcher v' + gv + '' + ', prises sur un vrai launcher avec un serveur de test (tools/launcher_shots.mjs --gallery). Les captures dans Eden ne sont ajoutées que si elles viennent d’un vrai run.') + '</p><!--GALN-END-->';
  index = index.replace(/<!--GALN-BEGIN-->[\s\S]*?<!--GALN-END-->/, () => gnote);
  index = index.replace(/<!--ARCH-BEGIN-->[\s\S]*?<!--ARCH-END-->/, () => '<!--ARCH-BEGIN-->\n' + buildArchHtml() + '\n<!--ARCH-END-->');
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
  const media = (c.images || []).map((m) => ({ name: m.name, images: (m.images || []).slice(), link: m.link, note: m.note, role: m.role }));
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
  const fix = (h) => h.replace(/(href|src)="(css|img|js)\//g, '$1="../$2/').replace(/href="#(?!main")(\w+)"/g, 'href="../index.html#$1"')
    .replace(/href="tech\.html"/g, 'href="../tech.html"').replace(/href="releases\.html"/g, 'href="../releases.html"').replace(/href="credits\.html"/g, 'href="../credits.html"').replace(/href="index\.html#/g, 'href="../index.html#').replace(/href="docs\/index.html"/g, 'href="index.html"').replace('<a href="#top">', '<a href="../index.html">');
  const pageHead = fix(head).replace(/<title>.*?<\/title>/, '<title>EEM docs</title>').replace('</head>', '<link rel="stylesheet" href="../css/docs2.css">\n</head>').replace('<body>', '<body class="page docs">');
  let pageFoot = fix(foot.replace(/<div class="lb".*?<\/div>\n/s, '')).replace('<script src="../js/site2.js">', '<script src="../js/site2.js"></script>\n<script src="../js/docs.js">');

  // ---- Display metadata (title map, icon, one-line description override where the first paragraph is not a good summary).
  const IC = {
    rocket: '<path d="M5 15c-1 3-1 5-1 5s2 0 5-1M14 4c3-1 6-1 6-1s0 3-1 6l-6 6-5-5z"/><circle cx="15" cy="9" r="1.5"/>',
    flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3"/>',
    down: '<path d="M12 3v12m-5-5l5 5 5-5M4 21h16"/>',
    srv: '<rect x="3" y="3" width="18" height="5" rx="1.5"/><rect x="3" y="10" width="18" height="5" rx="1.5"/><rect x="3" y="17" width="18" height="5" rx="1.5"/><path d="M7 5.5h.01M7 12.5h.01M7 19.5h.01"/>',
    plug: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0zM12 18v4"/>',
    term: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
    buoy: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="M5.6 5.6l3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
    arrows: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
    branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="9" r="2"/><path d="M6 7v10M18 11c0 4-6 3-12 6"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    gauge: '<path d="M4 18a8 8 0 1116 0"/><path d="M12 18l4-6"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>'
  };
  const svgIc = (k, cls) => '<svg class="' + (cls || 'dico') + '" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (IC[k] || IC.doc) + '</svg>';
  const META = {
    GUIDE: { en: 'Getting started', fr: 'Guide de démarrage', ic: 'rocket', lang: 'fr', d: ['A ten-minute walk-through for someone who never ran EEM: install, host or join, and land in Eden connected.', null] },
    TESTERS: { en: 'Tester guide', fr: 'Guide testeur', ic: 'flask', lang: 'both', d: ['Which file to give a tester, how to install it and what to check. French first, English below.', 'Quel fichier donner à un testeur, comment l’installer et quoi vérifier. Français d’abord, anglais plus bas.'] },
    INSTALLERS: { en: 'Installers', fr: 'Installeurs', ic: 'down', lang: 'en', d: ['The four Windows ways to install EEM and the release pipeline behind them.', 'Les quatre façons d’installer EEM sous Windows et la chaîne de publication derrière.'] },
    HOSTING: { en: 'Shared server', fr: 'Serveur partagé', ic: 'srv', lang: 'en', d: ['Host one public EEM server so the whole group joins it without a tunnel.', 'Héberger un serveur EEM public pour que tout le groupe le rejoigne sans tunnel.'] },
    DEDICATED: { en: 'Dedicated server', fr: 'Serveur dédié', ic: 'srv', lang: 'en', d: ['Run the server on an always-on PC or a Linux VPS so players join it from anywhere.', 'Faire tourner le serveur sur un PC toujours allumé ou un VPS Linux pour que les joueurs le rejoignent de partout.'] },
    SERVER: { en: 'Running the server', fr: 'Faire tourner le serveur', ic: 'plug', lang: 'en', d: ['Ports, the admin token and the settings of the EEM server.', 'Ports, jeton d’administration et réglages du serveur EEM.'] },
    COMMANDS: { en: 'Command line', fr: 'Ligne de commande', ic: 'term', lang: 'en', d: ['One vocabulary, three places to type it: the launcher, a terminal and the game.', 'Un seul vocabulaire, trois endroits pour le taper : le launcher, un terminal et le jeu.'] },
    TROUBLESHOOTING: { en: 'Troubleshooting', fr: 'Dépannage', ic: 'buoy', lang: 'fr', d: ['A symptom, its likely cause and where to check it, all observed in a real Arma 3.', null] },
    ARCHITECTURE: { en: 'Architecture', fr: 'Architecture', ic: 'layers', lang: 'en', d: ['The layers from the Eden engine to the server, and how a change travels between them.', 'Les couches du moteur Eden jusqu’au serveur, et le trajet d’un changement entre elles.'] },
    PROTOCOL: { en: 'Protocol v1', fr: 'Protocole v1', ic: 'arrows', lang: 'en', d: ['WebSocket text frames, one JSON object per frame, with an identical HTTP fallback.', 'Trames texte WebSocket, un objet JSON par trame, avec un repli HTTP identique.'] },
    BRANCHES: { en: 'Branches & merge', fr: 'Branches et fusion', ic: 'branch', lang: 'en', d: ['A Git-like mission history: diff, revert, branches and merge.', 'Un historique de mission façon Git : diff, revert, branches et fusion.'] },
    CONFLICTS: { en: 'Conflicts, locks & undo', fr: 'Conflits, verrous et annulation', ic: 'lock', lang: 'en', d: ['Soft locks, conflict rules and collaborative undo.', 'Verrous souples, règles de conflit et annulation collaborative.'] },
    CAPACITY: { en: 'Capacity', fr: 'Capacité', ic: 'gauge', lang: 'fr', d: ['How many editors one server holds, measured with real WebSockets.', 'Combien d’éditeurs tient un serveur, mesuré avec de vraies WebSockets.'] },
    TERMS: { en: 'Terms of use', fr: 'Conditions d’utilisation (EN)', ic: 'shield', lang: 'en', d: ['What EEM does and what you accept by using it, in plain language.', 'Ce que fait EEM et ce que vous acceptez en l’utilisant, en langage simple.'] },
    TERMS_FR: { en: 'Terms of use (FR)', fr: 'Conditions d’utilisation', ic: 'shield', lang: 'fr', d: ['What EEM does and what you accept by using it, in plain language.', 'Ce que fait EEM et ce que vous acceptez en l’utilisant, en langage simple.'] },
    PRIVACY: { en: 'Privacy policy', fr: 'Confidentialité (EN)', ic: 'eye', lang: 'en', d: ['No telemetry, no account: what the software stores and where it talks.', 'Ni télémétrie, ni compte : ce que le logiciel conserve et avec qui il parle.'] },
    PRIVACY_FR: { en: 'Privacy policy (FR)', fr: 'Politique de confidentialité', ic: 'eye', lang: 'fr', d: ['No telemetry, no account: what the software stores and where it talks.', 'Ni télémétrie, ni compte : ce que le logiciel conserve et avec qui il parle.'] }
  };
  const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  const clip = (t, n) => (t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, '') + '…');
  const firstPara = (html) => {
    const body = html.replace(/<h1[\s\S]*?<\/h1>/, '').replace(/<blockquote>[\s\S]*?<\/blockquote>/g, '').replace(/<pre[\s\S]*?<\/pre>/g, '');
    const m = /<p>([\s\S]*?)<\/p>/.exec(body);
    return m ? clip(plain(m[1]), 150) : '';
  };
  for (const d of docs) {
    const m = META[d.slug] || { en: d.title, fr: d.title, ic: 'doc', lang: 'en' };
    d.t = { en: m.en, fr: m.fr }; d.ic = m.ic; d.lang = m.lang;
    const fp = firstPara(d.html);
    d.d = m.d ? { en: m.d[0] || fp, fr: m.d[1] || fp } : { en: fp, fr: fp };
    d.min = Math.max(1, Math.round(d.text.split(/\s+/).length / 200));
    d.title = m.en;
  }
  const tt = (d) => bi(escH(d.t.en), escH(d.t.fr));
  const langChip = (d) => '<span class="lchip">' + (d.lang === 'both' ? 'FR / EN' : d.lang.toUpperCase()) + '</span>';
  const mins = (d) => bi(d.min + ' min read', d.min + ' min de lecture');
  const grpName = (g) => bi(g[0], g[1]);
  const homeIcon = '<svg class="dico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11l8-7 8 7v9H4z"/></svg>';
  const searchBox = (big) => '<div class="dsearch' + (big ? ' big' : '') + '"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input class="dq" type="search" role="combobox" aria-expanded="false" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Search the docs" data-ph-fr="Rechercher dans la doc" aria-label="Search"><kbd>/</kbd></div><div class="dres" role="listbox" hidden></div>';

  const side = (cur) => '<nav class="dnav" aria-label="Documentation"><details class="dd" open><summary><span>' + bi('Documentation menu', 'Menu de la documentation') + '</span></summary>' + searchBox(false) +
    '<a class="dhome" href="index.html">' + homeIcon + '<span>' + bi('Docs home', 'Accueil de la doc') + '</span></a><div class="dlist">' +
    GROUPS.map((g) => '<h4>' + grpName(g) + '</h4><ul>' + docs.filter((d) => d.group === g).map((d) => '<li><a href="' + d.slug + '.html"' + (d.slug === cur ? ' aria-current="page"' : '') + '>' + svgIc(d.ic, 'dico') + '<span>' + tt(d) + '</span></a></li>').join('') + '</ul>').join('') + '</div></details></nav>';

  const link = (html) => html.replace(/href="([^"#]*?)([A-Za-z0-9_]+\.md)(#[^"]*)?"/g, (m, pre, name, hash) => {
    if (/^[a-z]+:/i.test(pre)) return m;
    if (known.has(name)) return `href="${known.get(name)}.html${hash || ''}"`;
    return m;
  });
  const setTitle = (h, t) => h.replace(/<title>.*?<\/title>/, '<title>' + escH(t) + ' - EEM docs</title>');

  docs.forEach((d, i) => {
    const toc = d.headings.filter((h) => h.level === 2).map((h) => `<li><a href="#${h.id}">${escH(h.text)}</a></li>`).join('');
    const prev = docs[i - 1], next = docs[i + 1];
    const pn = '<nav class="pn" aria-label="Previous and next">' + (prev ? '<a class="pv" href="' + prev.slug + '.html"><small>' + bi('Previous', 'Précédent') + '</small><b>' + svgIc(prev.ic, 'dico') + tt(prev) + '</b></a>' : '<span></span>') + (next ? '<a class="nx" href="' + next.slug + '.html"><small>' + bi('Next', 'Suivant') + '</small><b>' + tt(next) + svgIc(next.ic, 'dico') + '</b></a>' : '<span></span>') + '</nav>';
    const body = link(d.html.replace(/<h1[^>]*>[\s\S]*?<\/h1>\s*/, '').replace(/<h1/g, '<h2').replace(/<\/h1>/g, '</h2>')).replace(/<table>/g, '<div class="tw"><table>').replace(/<\/table>/g, '</table></div>');
    const head = '<nav class="crumb" aria-label="Breadcrumb"><a href="index.html">Docs</a><i>/</i><span>' + grpName(d.group) + '</span></nav><header class="dh"><span class="dic">' + svgIc(d.ic, 'dico') + '</span><div><h1>' + tt(d) + '</h1><p class="meta">' + mins(d) + '<i></i>' + langChip(d) + '<i></i><a href="' + GH + d.rel + '">' + escH(d.rel) + '</a></p></div></header>';
    const page = setTitle(pageHead, d.title) + `<main id="main" class="dmain"><div class="dwrap">${side(d.slug)}<article class="doc">${head}<p class="dnote">${bi('Rendered from the repository. Most docs are in French; the legal texts and some guides come in both languages.', 'Rendu depuis le dépôt. La plupart des docs sont en français ; les textes légaux et certains guides existent dans les deux langues.')}</p>${body}${pn}</article>${toc ? `<aside class="toc" aria-label="On this page"><h4>${bi('On this page', 'Sur cette page')}</h4><ul>${toc}</ul></aside>` : ''}</div></main>\n` + pageFoot;
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, d.slug + '.html'), page);
  });
  const POP = ['TESTERS', 'TROUBLESHOOTING', 'INSTALLERS'];
  const card = (d) => '<a class="dcard" href="' + d.slug + '.html"><span class="dic">' + svgIc(d.ic, 'dico') + '</span><h3>' + tt(d) + '</h3><p><span class="l-en">' + escH(d.d.en) + '</span><span class="l-fr">' + escH(d.d.fr) + '</span></p><span class="dmeta">' + mins(d) + langChip(d) + '</span></a>';
  const home = '<section class="dhero"><div class="dw1"><p class="eyebrow">' + bi('Documentation', 'Documentation') + '</p><h1>' + bi('Everything about EEM', 'Tout sur EEM') + '</h1><p class="dsub">' + bi('Guides to install and run it, the reference for the protocol and the architecture, and the legal texts. Search all of it, or pick a card.', 'Les guides pour l’installer et le faire tourner, la référence du protocole et de l’architecture, et les textes légaux. Cherchez partout, ou choisissez une carte.') + '</p>' + searchBox(true) +
    '<p class="dpop"><span>' + bi('Popular', 'Populaire') + '</span>' + POP.map((s) => docs.find((d) => d.slug === s)).filter(Boolean).map((d) => '<a href="' + d.slug + '.html">' + svgIc(d.ic, 'dico') + tt(d) + '</a>').join('') + '</p></div></section>' +
    '<div class="dw1">' + GROUPS.map((g) => '<section class="dsec"><h2>' + grpName(g) + '<small>' + docs.filter((d) => d.group === g).length + '</small></h2><div class="dgrid">' + docs.filter((d) => d.group === g).map(card).join('') + '</div></section>').join('') + '</div>';
  fs.writeFileSync(path.join(OUT, 'index.html'), setTitle(pageHead, 'Documentation') + `<main id="main" class="dmain home">${home}</main>\n` + pageFoot);
  const idx = docs.map((d) => ({ slug: d.slug, title: d.t.en, fr: d.t.fr, g: d.group[0], gf: d.group[1], d: d.d, text: d.text.replace(/```[\s\S]*?```/g, ' ').replace(/[#*`|>_\[\]]/g, ' ').replace(/\s+/g, ' ').slice(0, 20000) }));
  fs.writeFileSync(path.join(OUT, 'search.json'), JSON.stringify(idx));
  console.log('docs: ' + docs.length + ' pages -> site/docs');
  const seo = require('./site_seo.cjs');
  seo.build404(index);
  seo.seoPass(docs);
}
main().catch((e) => { console.error(e); process.exit(1); });
