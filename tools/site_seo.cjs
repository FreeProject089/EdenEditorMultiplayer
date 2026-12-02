// SEO, 404 page, sitemap and robots for the static site. Called by tools/build_site_docs.cjs (zero dependency).
//
// SITE_URL, the one origin used for canonical, og:url, og:image, sitemap.xml and robots.txt:
//   1. the SITE_URL environment variable
//   2. Netlify: DEPLOY_PRIME_URL on previews/branch deploys (CONTEXT != production), URL in production
//   3. "siteUrl" in site/site.config.json (placeholder https://eem.example.com)
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'site');
const escH = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bi = (en, fr) => '<span class="l-en">' + en + '</span><span class="l-fr">' + fr + '</span>';

function siteUrl() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(SITE, 'site.config.json'), 'utf8').replace(/^﻿/, '')); } catch (e) { cfg = {}; }
  const ctx = process.env.CONTEXT;
  const nl = ctx && ctx !== 'production'
    ? (process.env.DEPLOY_PRIME_URL || process.env.URL)
    : (process.env.URL || process.env.DEPLOY_PRIME_URL);
  const u = String(process.env.SITE_URL || nl || cfg.siteUrl || 'https://eem.example.com').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s"<>]+$/.test(u)) throw new Error('SITE_URL is not an absolute http(s) URL: ' + u);
  return u;
}

// 404.html: the site's own header and footer. It is served at any depth, so paths go through <base href="/">.
function build404(index) {
  const head = index.slice(0, index.indexOf('<section class="hero"'));
  const foot = index.slice(index.indexOf('<footer'));
  const top = head
    .replace(/href="#main"/, 'href="404.html#main"')
    .replace(/href="#(\w+)"/g, 'href="index.html#$1"')
    .replace('<a class="brand" href="index.html#top">', '<a class="brand" href="index.html">')
    .replace(/<title>.*?<\/title>/, '<title>Page not found - EEM</title>')
    .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="This page does not exist.">')
    .replace('<head>', '<head>\n<base href="/">')
    .replace('<body>', '<body class="page">');
  const bot = foot.replace(/href="#(\w+)"/g, 'href="index.html#$1"').replace(/<div class="lb".*?<\/div>\n/s, '');
  const page = top + '<main id="main"><section class="rpage nf"><div class="wrap narrow"><p class="eyebrow">404</p><h1>' + bi('Lost on the map', 'Perdu sur la carte') + '</h1>' +
    '<p class="sub">' + bi('This page does not exist, or it moved. Pick a destination below.', 'Cette page n’existe pas, ou elle a changé de place. Choisissez une destination ci-dessous.') + '</p>' +
    '<p class="nfa"><a class="btn primary" href="index.html">' + bi('Home', 'Accueil') + '</a> <a class="btn" href="docs/index.html">Docs</a> <a class="btn" href="releases.html">' + bi('Releases', 'Versions') + '</a></p></div></section></main>\n' + bot;
  fs.writeFileSync(path.join(SITE, '404.html'), '﻿' + page);
  console.log('404: site/404.html');
}

// Canonical, Open Graph, Twitter card and icons on every page (between SEO-BEGIN/SEO-END), sitemap.xml, robots.txt.
function seoPass(docs) {
  const base = siteUrl();
  const files = [];
  const walk = (dir, rel) => {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory()) { if (f === 'docs') walk(full, 'docs/'); } else if (f.endsWith('.html')) files.push(rel + f);
    }
  };
  walk(SITE, '');
  const dd = new Map((docs || []).map((d) => [d.slug + '.html', d.d && d.d.en]));
  const urls = [];
  for (const rel of files) {
    const file = path.join(SITE, rel);
    let h = fs.readFileSync(file, 'utf8');
    const bom = h.charCodeAt(0) === 0xfeff; if (bom) h = h.slice(1);
    // A redirect stub (docs/<retired page>.html) keeps its own canonical and stays out of the sitemap.
    if (/<meta http-equiv="refresh"/.test(h)) continue;
    const crlf = h.includes('\r\n'); h = h.replace(/\r\n/g, '\n');
    const inDocs = rel.startsWith('docs/'), pre = inDocs ? '../' : '', is404 = rel === '404.html';
    const title = ((/<title>(.*?)<\/title>/s.exec(h) || [])[1] || 'EEM').replace(/&amp;/g, '&');
    let desc = (/<meta name="description" content="([^"]*)">/.exec(h) || [])[1];
    if (!desc) {
      desc = (inDocs && dd.get(rel.slice(5))) || title + ' - Eden Editor Multiplayer, real-time collaboration for the Arma 3 Eden editor.';
      h = h.replace('</title>', '</title>\n<meta name="description" content="' + escH(desc) + '">');
    }
    const loc = '/' + (rel === 'index.html' ? '' : rel.replace(/(^|\/)index\.html$/, '$1'));
    const url = base + loc;
    const img = base + '/img/og-eem.png';
    const blk = ['<!--SEO-BEGIN-->',
      is404 ? '<meta name="robots" content="noindex">' : '<link rel="canonical" href="' + url + '">',
      '<meta property="og:type" content="website"><meta property="og:site_name" content="EEM"><meta property="og:locale" content="' + (/<html lang="fr"/.test(h) ? 'fr_FR' : 'en_US') + '">',
      '<meta property="og:title" content="' + escH(title) + '"><meta property="og:description" content="' + escH(desc) + '">',
      is404 ? '' : '<meta property="og:url" content="' + url + '">',
      '<meta property="og:image" content="' + img + '"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="EEM - Eden Editor Multiplayer: build one Arma 3 mission together, in real time.">',
      '<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="' + escH(title) + '"><meta name="twitter:description" content="' + escH(desc) + '"><meta name="twitter:image" content="' + img + '">',
      '<link rel="icon" href="' + pre + 'favicon.ico" sizes="48x48"><link rel="icon" type="image/png" sizes="32x32" href="' + pre + 'img/favicon-32.png"><link rel="apple-touch-icon" href="' + pre + 'img/apple-touch-icon.png">',
      '<!--SEO-END-->'].filter(Boolean).join('\n');
    h = h.replace(/<!--SEO-BEGIN-->[\s\S]*?<!--SEO-END-->\n?/, '');
    h = h.replace('</head>', blk + '\n</head>');
    if (crlf) h = h.replace(/\n/g, '\r\n');
    fs.writeFileSync(file, (bom ? '﻿' : '') + h);
    if (!is404) urls.push(url);
  }
  urls.sort();
  fs.writeFileSync(path.join(SITE, 'sitemap.xml'), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map((u) => '  <url><loc>' + u + '</loc></url>').join('\n') + '\n</urlset>\n');
  fs.writeFileSync(path.join(SITE, 'robots.txt'), 'User-agent: *\nAllow: /\n\nSitemap: ' + base + '/sitemap.xml\n');
  console.log('seo: ' + files.length + ' pages, ' + base);
}

module.exports = { siteUrl, build404, seoPass };
