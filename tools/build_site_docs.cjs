// Renders the docs site (site/docs/: pages in English and French, docs home, search.json, redirects, hashed CSS/JS), and builds
// site/credits.html, site/releases.html and the gallery / latest-release card of site/index.html from site/data/ and
// docs/releases/. node tools/build_site_docs.cjs; run by the Pages workflow, output not committed except the hashed assets.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'site', 'docs');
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
  // ---- "New in <version>": four cards from site/data/new.json, shown only while that version is the latest published one.
  {
    let nw = null; try { nw = JSON.parse(fs.readFileSync(path.join(ROOT, 'site', 'data', 'new.json'), 'utf8').replace(/^﻿/, '')); } catch (e) { nw = null; }
    let blk = '';
    if (nw && latest && nw.version === latest.v && Array.isArray(nw.cards) && nw.cards.length) {
      const t = (o, k) => escH((o && o[k]) || '');
      blk = '\n  <div class="nxt rv" id="next">\n    <div class="nxh"><h3>' + bi('New in ' + latest.v, 'Nouveau dans la ' + latest.v) + '</h3></div>\n' +
        '    <p class="sub">' + bi('Every change is in the <a href="releases.html#v' + latest.v + '">release notes</a>.', 'Tous les changements sont dans les <a href="releases.html#v' + latest.v + '">notes de version</a>.') + '</p>\n' +
        '    <div class="nxg">\n' + nw.cards.map((c) => '      <article class="nxc"><h4>' + bi(t(c.h, 'en'), t(c.h, 'fr')) + '</h4><p>' + bi(t(c.p, 'en'), t(c.p, 'fr')) + '</p></article>').join('\n') + '\n    </div>\n  </div>\n  ';
    } else if (nw && latest) console.warn('new: site/data/new.json is for v' + nw.version + ', the latest release is v' + latest.v + ': block hidden');
    index = index.replace(/<!--NEW-BEGIN-->[\s\S]*?<!--NEW-END-->/, () => '<!--NEW-BEGIN-->' + blk + '<!--NEW-END-->');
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
      { f: 'EEM-' + ver + '-installer.exe', hot: 1, ic: '<path d="M12 3v12m-5-5l5 5 5-5M4 21h16"/>', t: ['Installer', 'Installeur'], tag: ['Everything in one', 'Tout en un'], who: ['The app, the mod and the server in one setup, with repair and uninstall.', 'L’appli, le mod et le serveur en une installation, avec réparation et désinstallation.'], os: 'Windows' },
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
        '<a class="btn block" href="' + href + '">' + bi('Download', 'Télécharger') + '</a></article>';
    }).join('\n    ');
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
  // The note names the launcher version the shots were taken from (gallery.json shotsVersion).
  const gv = readJson('site/data/gallery.json').shotsVersion || readJson('site/version.json', readJson('version.json')).launcher;
  const gnote = '<!--GALN-BEGIN--><p class="note rv">' + bi('Real screenshots of the v' + gv + ' launcher, taken on a scratch server with demo sessions (tools/launcher_shots.mjs --gallery).', 'Vraies captures du launcher v' + gv + ', prises sur un serveur de test avec des sessions de démonstration (tools/launcher_shots.mjs --gallery).') + '</p><!--GALN-END-->';
  index = index.replace(/<!--GALN-BEGIN-->[\s\S]*?<!--GALN-END-->/, () => gnote);
  index = index.replace(/<!--ARCH-BEGIN-->[\s\S]*?<!--ARCH-END-->/, () => '<!--ARCH-BEGIN-->\n' + buildArchHtml() + '\n<!--ARCH-END-->');
  fs.writeFileSync(idxFile, '﻿' + (crlf ? index.replace(/\n/g, '\r\n') : index));
  console.log('gallery: ' + list.length + ' images -> site/index.html');
  return list;
}

// ---- "In Eden": real in-game screenshots, built only from the images that exist (see site/data/README.md).
// Slots: site/data/eden.json [{ file, alt: {en, fr}, caption: {en, fr} }]. Source: site/img/eden/<file>.(webp|png|jpg),
// first found wins. Each source is published as site/img/eden/<file>.<hash8>.<ext> (/img/* is cached as immutable),
// older copies are removed. No image at all: no section, no heading, no nav link.
const EDEN_DIR = path.join(ROOT, 'site', 'img', 'eden');
const EDEN_HASHED = /^[a-z0-9-]+\.[0-9a-f]{8}\.(webp|png|jpg)$/;
function imageSize(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (buf.length > 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    const k = buf.toString('latin1', 12, 16);
    if (k === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
    if (k === 'VP8L') { const b = buf.readUInt32LE(21); return { w: 1 + (b & 0x3fff), h: 1 + ((b >> 14) & 0x3fff) }; }
    if (k === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}
function buildEden() {
  const slots = readJson('site/data/eden.json', []);
  const have = fs.existsSync(EDEN_DIR) ? fs.readdirSync(EDEN_DIR) : [];
  const shots = [], keep = new Set();
  for (const s of Array.isArray(slots) ? slots : []) {
    if (!s || !/^[a-z0-9-]+$/.test(String(s.file || ''))) { console.error('eden: bad slot ' + JSON.stringify(s)); process.exitCode = 1; continue; }
    const ext = ['.webp', '.png', '.jpg'].find((e) => have.includes(s.file + e));
    if (!ext) continue;
    const body = fs.readFileSync(path.join(EDEN_DIR, s.file + ext));
    const size = imageSize(body);
    if (!size || !size.w || !size.h) { console.error('eden: cannot read the size of ' + s.file + ext); process.exitCode = 1; continue; }
    const name = hashName(s.file, ext, body);
    const dst = path.join(EDEN_DIR, name);
    if (!fs.existsSync(dst) || fs.statSync(dst).size !== body.length) fs.writeFileSync(dst, body);
    keep.add(name);
    shots.push({ src: 'img/eden/' + name, w: size.w, h: size.h, alt: tx(s.alt), cap: tx(s.caption) });
  }
  for (const f of have) if (EDEN_HASHED.test(f) && !keep.has(f)) fs.unlinkSync(path.join(EDEN_DIR, f));
  // Home page: the section and its link in the footer's Product list, or nothing.
  const idxFile = path.join(ROOT, 'site', 'index.html');
  let index = fs.readFileSync(idxFile, 'utf8').replace(/^﻿/, '');
  const crlf = index.includes('\r\n');
  index = index.replace(/\r\n/g, '\n');
  if (!/<!--EDEN-BEGIN-->/.test(index) || !/<!--EDENNAV-BEGIN-->/.test(index)) { console.error('eden: markers missing in site/index.html'); process.exitCode = 1; return shots; }
  const sec = shots.length ? '\n<section id="eden" class="sec"><div class="wrap">\n  <h2 class="rv">' + bi('In Eden', 'Dans Eden') + '</h2>\n  <p class="sub rv">' + bi('The EEM panel and menus inside the Arma 3 editor. Click a picture to see it full size.', 'Le panneau et les menus EEM dans l’éditeur d’Arma 3. Cliquez sur une image pour l’afficher en grand.') + '</p>\n  ' + edenGrid(shots, '') + '\n</div></section>\n' : '';
  index = index.replace(/<!--EDEN-BEGIN-->[\s\S]*?<!--EDEN-END-->/, () => '<!--EDEN-BEGIN-->' + sec + '<!--EDEN-END-->');
  index = index.replace(/<!--EDENNAV-BEGIN-->[\s\S]*?<!--EDENNAV-END-->/, () => '<!--EDENNAV-BEGIN-->' + (shots.length ? '<li><a href="#eden">' + bi('In Eden', 'Dans Eden') + '</a></li>' : '') + '<!--EDENNAV-END-->');
  fs.writeFileSync(idxFile, '﻿' + (crlf ? index.replace(/\n/g, '\r\n') : index));
  console.log('eden: ' + shots.length + ' of ' + (Array.isArray(slots) ? slots.length : 0) + ' slots have an image -> site/index.html');
  return shots;
}
/** The grid shared by the home page and docs/GETTING_STARTED. pre: '' on the home page, '../' under docs/. lang: one language, or both. */
function edenGrid(shots, pre, lang) {
  const t = (v) => (lang ? escH(v[lang]) : bi(escH(v.en), escH(v.fr)));
  const style = '<style>.eden{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:24px;margin:24px 0 0;padding:0;list-style:none}' +
    '.eden figure{margin:0}.eden a{display:block;border:1px solid var(--frame);border-radius:10px;overflow:hidden;background:var(--sunken)}.eden a:hover{border-color:var(--ink-3)}' +
    '.eden img{display:block;width:100%;height:auto}.eden figcaption{margin:8px 0 0;color:var(--ink-2);font-size:14px}</style>';
  // Home page: a button that opens the site's lightbox (site4.js). Docs pages have no lightbox: a link to the full image.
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

// ===================================================================================================================
// Docs site: site/docs/<NAME>.html (English) and <NAME>.fr.html (French, when docs/<NAME>.fr.md exists), the docs home,
// search.json, redirect stubs for retired pages, and the hashed CSS / JS (sources in tools/site_docs/).
//
// Markdown conventions on top of launcher/src/ui/markdown.js (applied here, the renderer is shared and not changed):
//   - Admonition: a blockquote whose first paragraph starts with **Note**, **Tip** or **Warning**
//     (French: **Remarque**, **Astuce**, **Attention**), e.g. "> **Warning** BattlEye blocks the extension."
//   - Figure: an image alone on its line, "![alt text](img/file.png)", optionally followed on the next line by an
//     italic caption, "*The Session tab.*" (else the alt text is the caption). The image is copied to site/docs/img/.
//   - Links between docs are relative ("HOSTING.md#ports", "GUIDE.fr.md"); they become site links, and a link to a
//     file outside docs/ becomes a GitHub link.
// ===================================================================================================================
const SITE_DIR = path.join(ROOT, 'site');
const SRC_DIR = path.join(__dirname, 'site_docs');
const WORKSHOP = 'https://steamcommunity.com/sharedfiles/filedetails/?id=3848662766';
const DISCORD = 'https://discord.gg/9nv24TgwMu';
const REPO = 'https://github.com/FreeProject089/EdenEditorMultiplayer';
const EDIT = REPO + '/edit/main/';

// The navigation: [group en, group fr, [[slug, docs path, fr path or null, fr slug or null], ...]].
const DOC_GROUPS = [
  ['Get started', 'Démarrer', 'start', [['GETTING_STARTED', 'docs/GETTING_STARTED.md', 'docs/GETTING_STARTED.fr.md']]],
  ['User guide', 'Guide', 'guide', [['GUIDE', 'docs/GUIDE.md', 'docs/GUIDE.fr.md']]],
  ['Hosting', 'Hébergement', 'host', [['HOSTING', 'docs/HOSTING.md', 'docs/HOSTING.fr.md']]],
  ['Troubleshooting & FAQ', 'Dépannage et FAQ', 'help', [['TROUBLESHOOTING', 'docs/TROUBLESHOOTING.md', 'docs/TROUBLESHOOTING.fr.md'], ['FAQ', 'docs/FAQ.md', 'docs/FAQ.fr.md']]],
  ['Developer reference', 'Référence développeur', 'dev', [['ARCHITECTURE', 'docs/ARCHITECTURE.md'], ['PROTOCOL', 'docs/PROTOCOL.md'], ['SYNC', 'docs/SYNC.md'], ['CONFLICTS', 'docs/CONFLICTS.md'], ['BRANCHES', 'docs/BRANCHES.md'], ['LAUNCHER', 'docs/LAUNCHER.md'], ['BUILD', 'docs/BUILD.md'], ['TESTING', 'docs/TESTING.md'], ['SECURITY', 'docs/SECURITY.md'], ['WORKSHOP', 'docs/WORKSHOP.md'], ['CONTRIBUTING_GUIDE', 'docs/CONTRIBUTING_GUIDE.md']]],
  ['Legal', 'Légal', 'legal', [['TERMS', 'docs/legal/TERMS.md', 'docs/legal/TERMS_FR.md', 'TERMS_FR'], ['PRIVACY', 'docs/legal/PRIVACY.md', 'docs/legal/PRIVACY_FR.md', 'PRIVACY_FR']]]
];
// Retired pages that the old site published: a stub redirects to where their content lives now.
const MOVED = { TESTERS: 'GETTING_STARTED.html', INSTALLERS: 'GETTING_STARTED.html', DEDICATED: 'HOSTING.html', SERVER: 'HOSTING.html', COMMANDS: 'GUIDE.html#command-line', CAPACITY: 'HOSTING.html#capacity' };
// Old docs names that other docs may still link to (docs path -> site target).
const MOVED_MD = { 'docs/TESTERS.md': 'GETTING_STARTED.html', 'docs/INSTALLERS.md': 'GETTING_STARTED.html', 'docs/DEDICATED.md': 'HOSTING.html', 'docs/SERVER.md': 'HOSTING.html', 'docs/LOBBY.md': 'HOSTING.html', 'docs/COMMANDS.md': 'GUIDE.html#command-line', 'docs/CAPACITY.md': 'HOSTING.html#capacity', 'docs/HOSTING.fr.md': 'HOSTING.fr.html', 'docs/SECURITY_TRACKING.md': 'SECURITY.html', 'docs/ci-cd.md': 'SECURITY.html', 'docs/COMPAT.md': 'PROTOCOL.html', 'docs/RELEASE.md': 'WORKSHOP.html' };
const META = {
  GETTING_STARTED: { en: 'Getting started', fr: 'Bien démarrer', ic: 'rocket', d: ['Install EEM, host a session or join one, and edit a mission together. Five minutes.', 'Installer EEM, héberger ou rejoindre une session, et éditer une mission à plusieurs. Cinq minutes.'] },
  GUIDE: { en: 'User guide', fr: 'Guide d’utilisation', ic: 'book', d: ['The Eden panel, sessions, people and roles, versions, copies and merging, mission files, the app.', 'Le panneau Eden, les sessions, les membres et les rôles, les versions, les copies et la fusion, les fichiers de mission, l’app.'] },
  HOSTING: { en: 'Hosting', fr: 'Hébergement', ic: 'srv', d: ['Host on this PC, on the LAN, over the Internet, or on a shared or dedicated server.', 'Héberger sur ce PC, en réseau local, par Internet, ou sur un serveur partagé ou dédié.'] },
  TROUBLESHOOTING: { en: 'Troubleshooting', fr: 'Dépannage', ic: 'buoy', d: ['A symptom, its cause and the fix.', 'Un symptôme, sa cause et la solution.'] },
  FAQ: { en: 'FAQ', fr: 'FAQ', ic: 'help', d: ['Short answers to the questions people ask first.', 'Des réponses courtes aux premières questions.'] },
  ARCHITECTURE: { en: 'Architecture', fr: 'Architecture', ic: 'layers', d: ['The layers from the Eden engine to the server, and how a change travels between them.', 'Les couches du moteur Eden jusqu’au serveur, et le trajet d’un changement.'] },
  PROTOCOL: { en: 'Protocol', fr: 'Protocole', ic: 'arrows', d: ['Protocol v1: messages, limits, operation types and compatibility rules.', 'Protocole v1 : messages, limites, types d’opération et règles de compatibilité.'] },
  SYNC: { en: 'Sync coverage', fr: 'Couverture de la synchro', ic: 'sync', d: ['Revisions, snapshots, reconnection, and what is synced per Eden category.', 'Révisions, snapshots, reconnexion, et ce qui est synchronisé par catégorie Eden.'] },
  CONFLICTS: { en: 'Conflicts and undo', fr: 'Conflits et annulation', ic: 'lock', d: ['Soft locks, conflict rules, collaborative undo and mission-file conflicts.', 'Verrous souples, règles de conflit, annulation collaborative et conflits de fichiers.'] },
  BRANCHES: { en: 'Branches internals', fr: 'Branches (interne)', ic: 'branch', d: ['Diff, revert, branches and merge: messages and server rules.', 'Diff, revert, branches et fusion : messages et règles du serveur.'] },
  LAUNCHER: { en: 'The EEM app', fr: 'L’app EEM', ic: 'app', d: ['The desktop app: what it runs, its settings, files and security model.', 'L’app de bureau : ce qu’elle lance, ses réglages, ses fichiers et son modèle de sécurité.'] },
  BUILD: { en: 'Build', fr: 'Compilation', ic: 'wrench', d: ['Build the mod, the server, the app and the extension from source.', 'Compiler le mod, le serveur, l’app et l’extension depuis les sources.'] },
  TESTING: { en: 'Testing', fr: 'Tests', ic: 'flask', d: ['The automated suites, the Eden autotest and what each one proves.', 'Les suites automatiques, l’autotest Eden et ce que chacun prouve.'] },
  SECURITY: { en: 'Security', fr: 'Sécurité', ic: 'shield', d: ['The security gate, scanners, findings and how to re-run them.', 'La barrière de sécurité, les scanners, les constats et comment les relancer.'] },
  WORKSHOP: { en: 'Workshop release', fr: 'Publication Workshop', ic: 'down', d: ['Signing, the Workshop folder and the release checklist.', 'Signature, dossier Workshop et liste de contrôle de publication.'] },
  CONTRIBUTING_GUIDE: { en: 'Contributing', fr: 'Contribuer', ic: 'git', d: ['Where things live, the checks to run and how to change the panel, a text or the protocol.', 'Où sont les choses, les vérifications à lancer, et comment changer le panneau, un texte ou le protocole.'] },
  TERMS: { en: 'Terms of use', fr: 'Conditions d’utilisation', ic: 'shield', d: ['What EEM does and what you accept by using it.', 'Ce que fait EEM et ce que vous acceptez en l’utilisant.'] },
  PRIVACY: { en: 'Privacy policy', fr: 'Confidentialité', ic: 'eye', d: ['No telemetry, no account: what the software stores and where it talks.', 'Ni télémétrie ni compte : ce que le logiciel conserve et avec qui il parle.'] }
};
const IC = {
  rocket: '<path d="M5 15c-1 3-1 5-1 5s2 0 5-1M14 4c3-1 6-1 6-1s0 3-1 6l-6 6-5-5z"/><circle cx="15" cy="9" r="1.5"/>',
  book: '<path d="M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 5v16M8 7h7"/>',
  flask: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3"/>',
  down: '<path d="M12 3v12m-5-5l5 5 5-5M4 21h16"/>',
  srv: '<rect x="3" y="3" width="18" height="5" rx="1.5"/><rect x="3" y="10" width="18" height="5" rx="1.5"/><rect x="3" y="17" width="18" height="5" rx="1.5"/><path d="M7 5.5h.01M7 12.5h.01M7 19.5h.01"/>',
  buoy: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="M5.6 5.6l3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-1 .6-1.5 1.2-1.5 2.5M12 17h.01"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  arrows: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  sync: '<path d="M20 11a8 8 0 00-14-4l-2 2M4 13a8 8 0 0014 4l2-2"/><path d="M4 4v5h5M20 20v-5h-5"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="9" r="2"/><path d="M6 7v10M18 11c0 4-6 3-12 6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  app: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  git: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8a2 2 0 002 2h8M18 16V8a2 2 0 00-2-2h-4"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>',
  rel: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16z"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  note: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  tip: '<path d="M9 18h6M10 21h4M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0012 3z"/>',
  warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>'
};
const svgIc = (k, cls) => '<svg class="' + (cls || 'dico') + '" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (IC[k] || IC.doc) + '</svg>';
const L10N = {
  en: { docs: 'Docs', home: 'Docs home', search: 'Search the docs', onPage: 'On this page', prev: 'Previous', next: 'Next', edit: 'Edit on GitHub', rel: 'Release notes', menu: 'Menu', srch: 'Search', close: 'Close the menu', min: 'min read', copy: 'Copy', link: 'Link to this section', nav: 'Documentation', workshop: 'Steam Workshop', title: 'EEM docs', untranslated: '' },
  fr: { docs: 'Docs', home: 'Accueil de la doc', search: 'Rechercher dans la doc', onPage: 'Sur cette page', prev: 'Précédent', next: 'Suivant', edit: 'Modifier sur GitHub', rel: 'Notes de version', menu: 'Menu', srch: 'Rechercher', close: 'Fermer le menu', min: 'min de lecture', copy: 'Copier', link: 'Lien vers cette section', nav: 'Documentation', workshop: 'Steam Workshop', title: 'Documentation EEM', untranslated: 'Cette page n’est pas encore traduite : elle s’affiche en anglais.' }
};
const ADM = { note: 'note', remarque: 'note', tip: 'tip', astuce: 'tip', warning: 'warning', attention: 'warning' };
const ADM_IC = { note: 'note', tip: 'tip', warning: 'warn' };
const hashName = (base, ext, body) => base + '.' + require('node:crypto').createHash('sha256').update(body).digest('hex').slice(0, 8) + ext;

/** Write the hashed CSS / JS from tools/site_docs/ and remove older builds of the same files. */
function buildAssets() {
  const out = {};
  for (const [src, dir, base, ext, old] of [['docs.css', 'css', 'docs', '.css', /^docs(2|\.[0-9a-f]{8})\.css$/], ['docs.js', 'js', 'docs', '.js', /^docs(\.[0-9a-f]{8})?\.js$/], ['docs-boot.js', 'js', 'docs-boot', '.js', /^docs-boot\.[0-9a-f]{8}\.js$/]]) {
    const body = fs.readFileSync(path.join(SRC_DIR, src), 'utf8').replace(/\r\n/g, '\n');
    const name = hashName(base, ext, body);
    const target = path.join(SITE_DIR, dir, name);
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== body) fs.writeFileSync(target, body);
    for (const f of fs.readdirSync(path.join(SITE_DIR, dir))) if (old.test(f) && f !== name) fs.unlinkSync(path.join(SITE_DIR, dir, f));
    out[src] = dir + '/' + name;
  }
  return out;
}

/** Rewrite relative Markdown links and standalone images before rendering (code fences and code spans untouched). */
// The renderer (launcher/src/ui/markdown.js, shared with the app) has no continuation lines: a list item is one line,
// a fence starts at column 0, and a paragraph line that starts with "8090. " becomes a list item (GitHub keeps it in the paragraph).
const LI = /^\s*([-*+]|\d+[.)])\s+\S/;
function lintMarkdown(rel, src) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let fence = false;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i], prev = lines[i - 1];
    if (/^```/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const why = /^\s+```/.test(line) ? 'indented code fence (renders as text)'
      : LI.test(prev) && /^\s+\S/.test(line) && !/^\s*([-*+>|#]|\d+[.)]\s)/.test(line) ? 'list item continues on the next line (join it into one line)'
      : /^([2-9]|\d{2,})[.)]\s/.test(line) && /^\S/.test(prev) && !LI.test(prev) && !/^(#|\||>)/.test(prev) ? 'paragraph line that starts with a number, read as a list item (rewrap it)' : '';
    if (why) console.warn('docs: ' + rel + ':' + (i + 1) + ': ' + why);
  }
}
function preprocess(src, figs) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let fence = false, anchor = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^```/.test(line)) { fence = !fence; out.push(line); continue; }
    if (fence) { out.push(line); continue; }
    // Explicit heading id: '<a id="x"></a>' alone on a line, a blank line, then the heading (works on GitHub too).
    const aid = /^\s*<a id="([a-z0-9-]+)"><\/a>\s*$/.exec(line);
    if (aid) { anchor = aid[1]; continue; }
    if (anchor && /^#{1,6}\s/.test(line)) { out.push(line.replace(/\s*$/, '') + ' EEMID' + anchor + 'X'); anchor = ''; continue; }
    if (anchor && line.trim()) anchor = '';
    const img = /^\s*!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)\s*$/.exec(line);
    if (img) {
      let cap = img[1];
      const nx = lines[i + 1];
      const c = nx !== undefined && /^\s*\*([^*].*?)\*\s*$/.exec(nx);
      if (c) { cap = c[1]; i++; }
      figs.push({ alt: img[1], src: img[2], cap });
      out.push('', 'EEMFIG' + (figs.length - 1) + 'X', '');
      continue;
    }
    // Outside code spans only: [label](relative) -> [label](https://eem.rel/relative), resolved after rendering.
    out.push(line.split(/(`[^`]*`)/).map((part, k) => (k % 2 ? part : part.replace(/\]\(([^)\s]+)\)/g, (m, href) => (/^(https?:|mailto:|#)/i.test(href) ? m : '](https://eem.rel/' + href + ')')))).join(''));
  }
  return out.join('\n');
}

async function buildDocsSite(renderMarkdown, index, eden) {
  const OUTD = path.join(SITE_DIR, 'docs');
  fs.mkdirSync(OUTD, { recursive: true });
  const assets = buildAssets();
  const seo = require('./site_seo.cjs');
  const base = seo.siteUrl();
  const written = new Set();
  const write = (name, body) => { fs.writeFileSync(path.join(OUTD, name), body); written.add(name); };

  // ---- 1. Pages: one record per language version.
  const pages = [];          // ordered: every EN page, then FR versions are reachable through .twin
  const byRepo = new Map();  // docs path -> page
  for (const g of DOC_GROUPS) for (const [slug, enRel, frRel, frSlug] of g[3]) {
    const m = META[slug] || { en: slug, fr: slug, ic: 'doc', d: ['', ''] };
    const en = { slug, file: slug + '.html', rel: enRel, lang: 'en', group: g, meta: m };
    pages.push(en); byRepo.set(enRel, en);
    if (frRel) {
      const fr = { slug, file: (frSlug || slug + '.fr') + '.html', rel: frRel, lang: 'fr', group: g, meta: m };
      if (fs.existsSync(path.join(ROOT, frRel))) { en.twin = fr; fr.twin = en; byRepo.set(frRel, fr); }
      else { console.error('docs: missing ' + frRel + ' (the English page is shown with a "not translated yet" line)'); process.exitCode = 1; }
    }
  }
  const all = [];
  for (const p of pages) { all.push(p); if (p.twin) all.push(p.twin); }
  for (const p of all) {
    const file = path.join(ROOT, p.rel);
    if (!fs.existsSync(file)) { console.error('docs: missing ' + p.rel); process.exitCode = 1; p.missing = true; continue; }
    p.src = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
    lintMarkdown(p.rel, p.src);
  }
  const live = all.filter((p) => !p.missing);
  const forLang = (p, lang) => (lang === 'fr' && p.twin && p.lang === 'en' && !p.twin.missing ? p.twin : p);
  const enPages = pages.filter((p) => !p.missing);

  // ---- 2. Render and post-process each page.
  // Only the header and footer of index.html are reused on docs pages: the home sections' ids (#capacity...) are not.
  const chromeSrc = index.slice(0, index.indexOf('<section class="hero"')) + index.slice(index.indexOf('<footer'));
  const chromeIds = new Set([...(chromeSrc.matchAll(/\bid="([^"]+)"/g))].map((m) => m[1]).concat(['dnav', 'main', 'top']));
  const imgOut = path.join(OUTD, 'img');
  const imgs = new Set();
  const resolve = (raw, p) => {
    const href = raw.replace(/&amp;/g, '&');
    const hi = href.indexOf('#'), file = hi >= 0 ? href.slice(0, hi) : href, hash = hi >= 0 ? href.slice(hi) : '';
    const repo = path.posix.normalize(path.posix.join(path.posix.dirname(p.rel), file));
    if (!file) return hash || '#';
    const target = byRepo.get(repo);
    if (target && !target.missing) return forLang(target, p.lang).file + hash;
    if (MOVED_MD[repo]) return MOVED_MD[repo] + (MOVED_MD[repo].includes('#') ? '' : hash);
    const rm = /^docs\/releases\/v(\d+\.\d+\.\d+)(\.fr)?\.md$/.exec(repo);
    if (rm) return '../releases.html#v' + rm[1];
    if (repo.startsWith('../')) return REPO;
    return REPO + (/\/$/.test(repo) || !/\.[a-z0-9]+$/i.test(repo) ? '/tree/main/' : '/blob/main/') + repo.replace(/\/$/, '') + hash;
  };
  for (const p of live) {
    const figs = [];
    let html = renderMarkdown(preprocess(p.src, figs)).html
      .replace(/<h([1-6]) id="[^"]*">((?:(?!<\/h[1-6]>)[\s\S])*?)\s*EEMID([a-z0-9-]+)X<\/h\1>/g, '<h$1 id="$3">$2</h$1>');
    const h1 = /<h1 id="[^"]*">([\s\S]*?)<\/h1>/.exec(html);
    p.h1 = h1 ? h1[1] : (p.lang === 'fr' ? p.meta.fr : p.meta.en);
    html = html.replace(/<h1[^>]*>[\s\S]*?<\/h1>\s*/, '').replace(/<h1 /g, '<h2 ').replace(/<\/h1>/g, '</h2>');
    // Links.
    html = html.replace(/<a href="https:\/\/eem\.rel\/([^"]*)" target="_blank" rel="noopener noreferrer">/g, (m, h) => {
      const u = resolve(h, p);
      return /^https?:/.test(u) ? '<a href="' + escH(u) + '" rel="noopener">' : '<a href="' + escH(u) + '">';
    });
    // Figures.
    html = html.replace(/<p>EEMFIG(\d+)X<\/p>/g, (m, n) => {
      const f = figs[Number(n)];
      const repo = path.posix.normalize(path.posix.join(path.posix.dirname(p.rel), f.src));
      const abs = path.join(ROOT, repo);
      if (/^https?:/.test(f.src) || !fs.existsSync(abs)) { console.error('docs: ' + p.rel + ': image not found ' + f.src); process.exitCode = 1; return ''; }
      const name = path.basename(repo);
      fs.mkdirSync(imgOut, { recursive: true });
      const dst = path.join(imgOut, name);
      if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(abs).size) fs.copyFileSync(abs, dst);
      imgs.add(name);
      return '<figure class="dfig"><img src="img/' + escH(name) + '" alt="' + escH(f.alt) + '" loading="lazy" decoding="async"><figcaption>' + escH(f.cap) + '</figcaption></figure>';
    });
    // Admonitions.
    html = html.replace(/<blockquote><p><strong>(Note|Tip|Warning|Remarque|Astuce|Attention)<\/strong>\s*[:.]?\s*([\s\S]*?)<\/blockquote>/g, (m, word, rest) => {
      const kind = ADM[word.toLowerCase()];
      rest = rest.replace(/^<\/p>\s*/, '');
      if (!/^<(p|ul|ol|pre|table)/.test(rest)) rest = '<p>' + rest;
      return '<div class="adm ' + kind + '" role="note"><p class="admt">' + svgIc(ADM_IC[kind], 'dico') + word + '</p>' + rest + '</div>';
    });
    // Getting started: the "In Eden" screenshots (only those that exist), before the last section ("Next").
    if (p.slug === 'GETTING_STARTED' && eden && eden.length) {
      const blk = '<h2 id="in-eden">' + (p.lang === 'fr' ? 'Dans Eden' : 'In Eden') + '</h2>' + edenGrid(eden, '../', p.lang);
      const last = html.lastIndexOf('<h2 id=');
      html = last >= 0 ? html.slice(0, last) + blk + html.slice(last) : html + blk;
    }
    // Heading ids: unique on the page and never one of the site chrome's ids; a link affordance on h2 / h3.
    const seen = new Set(chromeIds);
    const heads = [];
    html = html.replace(/<h([2-6]) id="([^"]*)">([\s\S]*?)<\/h\1>/g, (m, lv, id, inner) => {
      let u = id, n = 2;
      while (seen.has(u)) u = id + '-' + (n++);
      seen.add(u);
      const text = inner.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      if (lv === '2' || lv === '3') heads.push({ level: Number(lv), id: u, text });
      const a = (lv === '2' || lv === '3') ? '<a class="ha" href="#' + u + '" aria-label="' + L10N[p.lang].link + '">#</a>' : '';
      return '<h' + lv + ' id="' + u + '">' + inner + a + '</h' + lv + '>';
    });
    // Tables scroll in a frame; code blocks get a label and a copy button.
    html = html.replace(/<table>/g, '<div class="tw"><table>').replace(/<\/table>/g, '</table></div>');
    html = html.replace(/<pre class="md-code"( data-lang="([^"]*)")?><code>([\s\S]*?)<\/code><\/pre>/g, (m, a, lang, code) =>
      '<div class="cb"><div class="cbh"><span class="cbl">' + (lang || '') + '</span><button type="button" class="cp">' + bi(L10N.en.copy, L10N.fr.copy) + '</button></div><pre' + (lang ? ' data-lang="' + lang + '"' : '') + '><code>' + code + '</code></pre></div>');
    p.html = html; p.heads = heads;
    p.title = (p.lang === 'fr' ? p.meta.fr : p.meta.en);
    const plain = (s) => s.replace(/<style>[\s\S]*?<\/style>/g, ' ').replace(/<div class="cbh">[\s\S]*?<\/div>/g, ' ').replace(/<a class="ha"[^>]*>#<\/a>/g, '').replace(/<p class="admt">[\s\S]*?<\/p>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
    p.text = plain(html);
    p.min = Math.max(1, Math.round(p.text.split(/\s+/).length / 200));
    const fp = /<p>([\s\S]*?)<\/p>/.exec(html.replace(/<div class="adm[\s\S]*?<\/div>/g, ''));
    p.desc = (p.lang === 'fr' ? p.meta.d[1] : p.meta.d[0]) || (fp ? plain(fp[1]).slice(0, 155) : p.title);
    // Search sections: the text under each h2 / h3.
    const parts = html.split(/(?=<h[23] id=")/);
    p.sections = parts.map((part) => {
      const hm = /^<h[23] id="([^"]*)">([\s\S]*?)<\/h[23]>/.exec(part);
      const body = plain(hm ? part.slice(hm[0].length) : part);
      return [hm ? plain(hm[2]).replace(/\s*#$/, '') : '', hm ? hm[1] : '', body.slice(0, 1800)];
    }).filter((s) => s[0] || s[2]);
  }
  for (const f of fs.existsSync(imgOut) ? fs.readdirSync(imgOut) : []) if (!imgs.has(f)) fs.unlinkSync(path.join(imgOut, f));
  // Section ids differ between the English and French pages: when both have the same outline, each h2 / h3 carries the
  // id of its twin section (data-tw) so the EN / FR switch lands on the same section (docs.js).
  for (const p of live) {
    const t = p.twin;
    if (!t || t.missing || !t.heads || !p.heads || t.heads.length !== p.heads.length || t.heads.some((h, i) => h.level !== p.heads[i].level)) continue;
    p.heads.forEach((h, i) => { p.html = p.html.replace('<h' + h.level + ' id="' + h.id + '">', '<h' + h.level + ' id="' + h.id + '" data-tw="' + t.heads[i].id + '">'); });
  }

  // ---- 3. Chrome shared by every docs page.
  const head0 = index.slice(0, index.indexOf('<section class="hero"'));
  const foot0 = index.slice(index.indexOf('<footer'));
  const fix = (h) => h.replace(/(href|src)="(css|img|js)\//g, '$1="../$2/').replace(/href="#(?!main")(\w+)"/g, 'href="../index.html#$1"')
    .replace(/href="(tech|releases|credits)\.html"/g, 'href="../$1.html"').replace(/href="index\.html#/g, 'href="../index.html#').replace(/href="docs\/index.html"/g, 'href="index.html"').replace('<a class="brand" href="../index.html#top">', '<a class="brand" href="../index.html">');
  const docHead = fix(head0)
    .replace('<script src="../js/theme-boot.js"></script>', '<script src="../js/theme-boot.js"></script>\n<script src="../' + assets['docs-boot.js'] + '"></script>')
    .replace('</head>', '<link rel="stylesheet" href="../' + assets['docs.css'] + '">\n</head>')
    .replace('<body>', '<body class="page docs">')
    .replace(/<a class="nav-xs" href="index.html">Docs<\/a>/, '<a class="nav-xs" href="index.html" aria-current="page">Docs</a>');
  const docFoot = fix(foot0.replace(/<div class="lb".*?<\/div>\n/s, '')).replace(/<script src="\.\.\/js\/(site\d*\.js)"><\/script>/, '<script src="../js/$1"></script>\n<script src="../' + assets['docs.js'] + '"></script>');
  let sbox = 0;
  const searchBox = (big) => {
    sbox++;
    return '<div class="sbox"><div class="dsearch' + (big ? ' big' : '') + '" data-n="' + sbox + '">' + svgIc('search', 'dico') +
      '<input type="search" role="combobox" aria-expanded="false" aria-controls="dres' + sbox + '" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="' + L10N.en.search + '" aria-label="' + L10N.en.search + '" data-ph-en="' + L10N.en.search + '" data-ph-fr="' + L10N.fr.search + '"><kbd>Ctrl K</kbd></div>' +
      '<div class="dres" id="dres' + sbox + '" role="listbox" aria-label="' + L10N.en.search + '" hidden></div></div>';
  };
  // A link to a doc: the language of the page decides; a page in one language swaps through data-en / data-fr.
  const docLink = (target, from, attrs, inner) => {
    const t = from && from.lang === 'fr' ? forLang(target, 'fr') : target;
    const swap = (!from || !from.twin) && target.twin && !target.twin.missing ? ' data-en="' + target.file + '" data-fr="' + target.twin.file + '"' : '';
    return '<a href="' + t.file + '"' + swap + (attrs || '') + '>' + inner + '</a>';
  };
  const label = (p, from) => (from && from.twin ? escH(from.lang === 'fr' ? p.meta.fr : p.meta.en) : bi(escH(p.meta.en), escH(p.meta.fr)));
  const grp = (g, from) => (from && from.twin ? (from.lang === 'fr' ? g[1] : g[0]) : bi(g[0], g[1]));
  const lx = (from, k) => (from && from.twin ? L10N[from.lang][k] : bi(L10N.en[k], L10N.fr[k]));
  const community = (from) => '<a href="' + DISCORD + '" class="js-discord" rel="noopener">Discord</a><a href="' + WORKSHOP + '" rel="noopener">' + lx(from, 'workshop') + '</a><a href="' + REPO + '" rel="noopener">GitHub</a>';
  const sidebar = (cur) => {
    const curGroup = cur && cur.group;
    return '<nav class="dnav" id="dnav" aria-label="' + L10N.en.nav + '"><div class="dnhead"><a class="dhome" href="index.html"' + (cur ? '' : ' aria-current="page"') + '>' + svgIc('book', 'dico') + '<span>' + lx(cur, 'title') + '</span></a>' +
      '<button type="button" class="dclose" aria-label="' + L10N.en.close + '">' + svgIc('close', 'dico') + '</button></div>' + searchBox(false) +
      DOC_GROUPS.map((g) => {
        const items = g[3].map((it) => byRepo.get(it[1])).filter((p) => p && !p.missing);
        if (!items.length) return '';
        const open = g[2] !== 'legal' || curGroup === g;
        const lis = '<ul>' + items.map((p) =>
          '<li>' + docLink(p, cur, cur && (cur === p || cur.twin === p) ? ' aria-current="page"' : '', svgIc(p.meta.ic, 'dico') + '<span>' + label(p, cur) + '</span>') + '</li>').join('') + '</ul>';
        // A group of one page is the page itself: no heading that repeats its name.
        if (items.length === 1 && g[2] !== 'legal') return '<div class="dgrp one">' + lis + '</div>';
        return '<details class="dgrp"' + (open ? ' open' : '') + '><summary>' + grp(g, cur) + '</summary>' + lis + '</details>';
      }).join('') +
      '<a class="dlnk" href="../releases.html">' + svgIc('rel', 'dico') + '<span>' + lx(cur, 'rel') + '</span></a>' +
      '<div class="dcomm">' + community(cur) + '</div></nav><div class="dscrim" hidden></div>';
  };
  const mbar = (cur) => '<div class="dbarm"><button type="button" class="dmenu" aria-controls="dnav" aria-expanded="false">' + svgIc('menu', 'dico') + '<span>' + lx(cur, 'menu') + '</span></button><button type="button" class="dsbtn" aria-controls="dnav">' + svgIc('search', 'dico') + '<span>' + lx(cur, 'srch') + '</span></button></div>';
  const tocList = (p) => {
    const li = (h) => '<li><a href="#' + h.id + '">' + escH(h.text) + '</a></li>';
    const hs = p.heads, out = [];
    for (let i = 0; i < hs.length;) {
      if (hs[i].level === 2) {
        const h = hs[i++]; let sub = '';
        while (i < hs.length && hs[i].level === 3) sub += li(hs[i++]);
        out.push('<li><a href="#' + h.id + '">' + escH(h.text) + '</a>' + (sub ? '<ul>' + sub + '</ul>' : '') + '</li>');
      } else out.push(li(hs[i++]));
    }
    return out.join('');
  };
  const pageHead = (title, desc, lang, twin, alt) => {
    let h = docHead.replace(/<title>.*?<\/title>/, '<title>' + escH(title) + '</title>')
      .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + escH(desc) + '">');
    h = h.replace(/<html lang="en">/, '<html lang="' + lang + '"' + (twin ? ' data-doc-lang="' + lang + '" data-twin="' + twin + '"' : '') + '>');
    if (alt) h = h.replace('</head>', alt + '\n</head>');
    return h;
  };

  // ---- 4. Doc pages.
  for (const p of live) {
    const L = L10N[p.lang];
    const seq = enPages.map((x) => forLang(x, p.lang));
    const i = seq.findIndex((x) => x.slug === p.slug);
    const prev = seq[i - 1], next = seq[i + 1];
    const pn = '<nav class="pn" aria-label="' + L.prev + ' / ' + L.next + '">' +
      (prev ? docLink(prev, p, ' class="pv"', '<small>' + lx(p, 'prev') + '</small><b>' + label(prev, p) + '</b>') : '<span></span>') +
      (next ? docLink(next, p, ' class="nx"', '<small>' + lx(p, 'next') + '</small><b>' + label(next, p) + '</b>') : '<span></span>') + '</nav>';
    const toc = tocList(p);
    const chip = p.twin ? (p.lang === 'fr' ? 'FR' : 'EN') : 'EN';
    const head = '<nav class="crumb" aria-label="Breadcrumb"><a href="index.html">' + lx(p, 'docs') + '</a><i>/</i><span>' + grp(p.group, p) + '</span><i>/</i><span>' + label(p, p) + '</span></nav>' +
      (p.twin ? '' : '<p class="dnt"><span class="l-fr">' + L10N.fr.untranslated + '</span></p>') +
      '<header class="dh"><span class="dic">' + svgIc(p.meta.ic, 'dico') + '</span><div><h1>' + p.h1 + '</h1><p class="meta">' + (p.twin ? p.min + ' ' + L.min : bi(p.min + ' ' + L10N.en.min, p.min + ' ' + L10N.fr.min)) + '<i></i><span class="lchip">' + chip + '</span><i></i><a href="' + EDIT + p.rel + '" rel="noopener">' + lx(p, 'edit') + '</a></p></div></header>' +
      (toc ? '<details class="tocm"><summary>' + lx(p, 'onPage') + '</summary><ul>' + toc + '</ul></details>' : '');
    const foot = '<div class="dfoot"><a href="' + EDIT + p.rel + '" rel="noopener">' + svgIc('edit', 'dico') + lx(p, 'edit') + '</a><span class="sp"></span>' + community(p) + '</div>' + pn;
    const alt = p.twin && !p.twin.missing ? [p.lang === 'en' ? p : p.twin, p.lang === 'en' ? p.twin : p].map((x) => '<link rel="alternate" hreflang="' + x.lang + '" href="' + base + '/docs/' + x.file + '">').join('\n') + '\n<link rel="alternate" hreflang="x-default" href="' + base + '/docs/' + (p.lang === 'en' ? p : p.twin).file + '">' : '';
    const page = pageHead(p.h1.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&') + ' - ' + L.title, p.desc, p.twin ? p.lang : 'en', p.twin && !p.twin.missing ? p.twin.file : '', alt) +
      '<main id="main" class="dmain">' + mbar(p) + '<div class="dwrap">' + sidebar(p) + '<article class="doc">' + head + '<div class="dbody">' + p.html + '</div>' + foot + '</article>' +
      (toc ? '<aside class="toc" aria-label="' + L.onPage + '"><h2>' + lx(p, 'onPage') + '</h2><ul>' + toc + '</ul></aside>' : '') + '</div></main>\n' + docFoot;
    write(p.file, page);
  }

  // ---- 5. Docs home (both languages in one page, like the rest of the site).
  {
    const card = (slug) => {
      const p = pages.find((x) => x.slug === slug);
      if (!p || p.missing) return '';
      return docLink(p, null, ' class="dcard"', '<span class="dic">' + svgIc(p.meta.ic, 'dico') + '</span><h3>' + bi(escH(p.meta.en), escH(p.meta.fr)) + '</h3><p>' + bi(escH(p.meta.d[0]), escH(p.meta.d[1])) + '</p>');
    };
    const gs = pages.find((x) => x.slug === 'GETTING_STARTED');
    const start = gs && !gs.missing ? docLink(gs, null, ' class="dstart"', '<span class="dic">' + svgIc('rocket', 'dico') + '</span><span><h2>' + bi('New to EEM? Start here', 'Vous découvrez EEM ? Commencez ici') + '</h2><p>' + bi(escH(gs.meta.d[0]), escH(gs.meta.d[1])) + '</p></span><span class="go">' + bi('Getting started', 'Bien démarrer') + ' &rarr;</span>') : '';
    const devs = DOC_GROUPS.find((g) => g[2] === 'dev')[3].map((it) => byRepo.get(it[1])).filter((p) => p && !p.missing);
    const legal = DOC_GROUPS.find((g) => g[2] === 'legal')[3].map((it) => byRepo.get(it[1])).filter((p) => p && !p.missing);
    const body = '<section class="dhero"><p class="eyebrow">' + bi('Documentation', 'Documentation') + '</p><h1>' + bi('EEM documentation', 'Documentation EEM') + '</h1>' +
      '<p class="dsub">' + bi('Edit one Arma 3 mission together in Eden. Install it, host or join a session, and find every answer here.', 'Éditez une même mission Arma 3 à plusieurs dans Eden. Installez-le, hébergez ou rejoignez une session, et trouvez ici toutes les réponses.') + '</p>' + searchBox(true) + start + '</section>' +
      '<section class="dsec"><h2>' + bi('Use EEM', 'Utiliser EEM') + '</h2><div class="dgrid">' + ['GUIDE', 'HOSTING', 'TROUBLESHOOTING', 'FAQ'].map(card).join('') +
      '<a class="dcard" href="../releases.html"><span class="dic">' + svgIc('rel', 'dico') + '</span><h3>' + bi('Release notes', 'Notes de version') + '</h3><p>' + bi('What changed in each version.', 'Ce qui a changé à chaque version.') + '</p></a></div></section>' +
      '<section class="dsec"><h2>' + bi('Developer reference', 'Référence développeur') + '</h2><ul class="dref">' + devs.map((p) => '<li>' + docLink(p, null, '', bi(escH(p.meta.en), escH(p.meta.fr))) + '<span>' + bi(escH(p.meta.d[0]), escH(p.meta.d[1])) + '</span></li>').join('') + '</ul></section>' +
      '<section class="dsec"><h2>' + bi('Help and community', 'Aide et communauté') + '</h2><p class="dhelp"><a href="' + DISCORD + '" class="js-discord" rel="noopener">Discord</a><a href="' + WORKSHOP + '" rel="noopener">Steam Workshop</a><a href="' + REPO + '/issues" rel="noopener">' + bi('Report an issue', 'Signaler un problème') + '</a>' +
      legal.map((p) => docLink(p, null, '', bi(escH(p.meta.en), escH(p.meta.fr)))).join('') + '</p></section>';
    const page = pageHead('Documentation - EEM', 'EEM documentation: getting started, user guide, hosting, troubleshooting, FAQ and the developer reference.', 'en', '', '') +
      '<main id="main" class="dmain home">' + mbar(null) + '<div class="dwrap home">' + sidebar(null) + '<div class="doc dlanding">' + body + '</div></div></main>\n' + docFoot;
    write('index.html', page);
  }

  // ---- 6. Redirect stubs for retired pages (no script, not in the search index or the sitemap).
  for (const [old, to] of Object.entries(MOVED)) {
    if (live.some((p) => p.file === old + '.html')) continue;
    const target = to.split('#')[0];
    if (!written.has(target)) console.warn('docs: redirect ' + old + '.html -> ' + to + ' points to a page that is not built yet');
    write(old + '.html', '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Moved - EEM docs</title>\n<meta name="description" content="This page moved.">\n<meta http-equiv="refresh" content="0; url=' + to + '">\n<link rel="canonical" href="' + base + '/docs/' + to + '">\n<meta name="robots" content="noindex">\n</head>\n<body>\n<p>This page moved: <a href="' + to + '">' + to + '</a>.</p>\n</body>\n</html>\n');
  }

  // ---- 7. Search index and cleanup of pages no longer produced.
  const idx = live.map((p) => ({ u: p.file, l: p.lang, x: p.twin && !p.twin.missing ? 1 : 0, t: p.h1.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&'), g: p.twin && !p.twin.missing ? (p.lang === 'fr' ? p.group[1] : p.group[0]) : [p.group[0], p.group[1]], s: p.sections }));
  write('search.json', JSON.stringify(idx));
  for (const f of fs.readdirSync(OUTD)) if ((f.endsWith('.html') || f.endsWith('.json')) && !written.has(f)) fs.unlinkSync(path.join(OUTD, f));
  console.log('docs: ' + live.length + ' pages (' + live.filter((p) => p.lang === 'fr').length + ' in French), ' + Object.keys(MOVED).length + ' redirects, ' + imgs.size + ' images -> site/docs');
  return live.map((p) => ({ slug: p.file.replace(/\.html$/, ''), d: { en: p.desc } }));
}

async function main() {
  const { renderMarkdown } = await import(pathToFileURL(path.join(ROOT, 'launcher', 'src', 'ui', 'markdown.js')).href);
  buildReleases(renderMarkdown);
  const eden = buildEden();
  buildCredits(buildGallery());
  const index = fs.readFileSync(path.join(ROOT, 'site', 'index.html'), 'utf8').replace(/^﻿/, '');
  const docs = await buildDocsSite(renderMarkdown, index, eden);
  const seo = require('./site_seo.cjs');
  seo.build404(index);
  seo.seoPass(docs);
}
main().catch((e) => { console.error(e); process.exit(1); });
