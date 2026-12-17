// Main pages of the website: the home page template, hashed CSS / JS / font / topo assets, the "See it" screenshots,
// the mod compatibility page, and the final EN / FR split of every page (X.html in English, X.fr.html in French).
// Called by tools/build_site_docs.cjs (stage, buildSeeIt, buildCompat) and tools/site_seo.cjs (localize). Zero dependency.
//
// Sources (this folder): index.html (both languages: {{English || Français}}), site.css, site.js, boot.js.
// Links between pages are written "@/<page>.html[#id]" or "@doc/<KEY>" and resolved per page at the end, because a page
// may be published at the root, under docs/ or as 404.html, and a docs page's file name belongs to the docs build.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const SRC = __dirname;
const SITE = process.env.EEM_SITE_DIR ? path.resolve(process.env.EEM_SITE_DIR) : path.join(ROOT, 'site');
// site/data/addons.json is tracked (written by tools/gen_compat.cjs); build/compat-index.json is not, so CI never has it.
const COMPAT = process.env.EEM_COMPAT_INDEX ? path.resolve(process.env.EEM_COMPAT_INDEX) : path.join(SITE, 'data', 'addons.json');
const escH = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bi = (en, fr) => '<span class="l-en">' + en + '</span><span class="l-fr">' + fr + '</span>';
const readText = (f) => fs.readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
const readJson = (f, dflt) => { try { return JSON.parse(readText(f)); } catch (e) { if (dflt !== undefined) return dflt; throw e; } };
const tx = (v) => (v && typeof v === 'object' ? { en: String(v.en || ''), fr: String(v.fr || v.en || '') } : { en: String(v || ''), fr: String(v || '') });
const hash8 = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);

// Titles and descriptions per page and language (the page builders write English only).
const META = {
  'index.html': { en: ['EEM - Eden Editor Multiplayer for Arma 3', 'Build one Arma 3 mission together, live in the Eden editor. Host from Eden, send an invite, edit together. Free and open source.'],
    fr: ['EEM - Eden Editor Multiplayer pour Arma 3', 'Construisez une mission Arma 3 à plusieurs, en direct dans l’éditeur Eden. Hébergez depuis Eden, envoyez une invitation, éditez ensemble. Libre et gratuit.'] },
  'releases.html': { en: ['EEM - Changelog', 'Every EEM version with its release notes, newest first.'], fr: ['EEM - Historique des versions', 'Chaque version d’EEM avec ses notes de version, de la plus récente à la plus ancienne.'] },
  'credits.html': { en: ['EEM - Credits', 'The people who build EEM and the players who lent their screenshots.'], fr: ['EEM - Crédits', 'Les personnes qui construisent EEM et les joueurs qui ont prêté leurs captures.'] },
  'tech.html': { en: ['EEM - How it works', 'How an edit travels from your Eden to your friends’, in seven pictures, then short answers for the curious.'], fr: ['EEM - Comment ça marche', 'Comment une modification va de votre Eden à celui de vos amis, en sept images, puis des réponses courtes pour les curieux.'] },
  'compat.html': { en: ['EEM - Mod compatibility', 'Eden mods EEM keeps in sync, and what to know about each.'], fr: ['EEM - Compatibilité des mods', 'Les mods d’Eden qu’EEM garde synchronisés, et ce qu’il faut savoir sur chacun.'] }
};

// ---------------------------------------------------------------------------------------------------------------------
// Assets: written under a content-hashed name (/css, /js and /img are served as immutable), older builds removed.
function publish(dir, base, ext, body) {
  const name = base + '.' + hash8(body) + ext;
  const d = path.join(SITE, dir);
  fs.mkdirSync(d, { recursive: true });
  const target = path.join(d, name);
  if (!fs.existsSync(target) || !fs.readFileSync(target).equals(Buffer.from(body))) fs.writeFileSync(target, body);
  const old = new RegExp('^' + base.replace(/[.-]/g, '\\$&') + '\\.[0-9a-f]{8}' + ext.replace('.', '\\.') + '$');
  for (const f of fs.readdirSync(d)) if (old.test(f) && f !== name) fs.unlinkSync(path.join(d, f));
  return name;
}

/** CSS custom properties from theme/tokens.json (app.light / app.dark): the one source of the site's colours. */
function tokenCss() {
  const t = readJson(path.join(ROOT, 'theme', 'tokens.json'));
  const kebab = (k) => k.replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase();
  const block = (o) => Object.entries(o).filter(([, v]) => typeof v === 'string').map(([k, v]) => '--' + kebab(k) + ':' + v).join(';');
  const display = t.acetateFonts && t.acetateFonts.display ? t.acetateFonts.display : "'Saira Stencil One', Impact, sans-serif";
  const common = '--font:' + t.app.font + ';--mono:' + t.app.mono + ';--display:' + display + ';--r-sm:' + t.shape.sm + 'px;--r-md:' + t.shape.md + 'px;--r-lg:' + t.shape.lg + 'px';
  return ':root{color-scheme:light;' + common + ';' + block(t.app.light) + '}\n' +
    ':root[data-theme=dark]{color-scheme:dark;' + block(t.app.dark) + '}\n' +
    '@media (prefers-color-scheme:dark){:root:not([data-theme]){color-scheme:dark;' + block(t.app.dark) + '}}\n';
}

/** The Ko-fi block: home page (Help section) and credits page. A secondary button: the one primary action stays Steam. */
// Where a problem goes, in this order: Discord first, then the Steam bug discussion, GitHub issues otherwise.
const DISCORD = 'https://discord.gg/9nv24TgwMu';
const STEAM_BUGS = 'https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/';
const ISSUES = 'https://github.com/FreeProject089/EdenEditorMultiplayer/issues';
const KOFI = 'https://ko-fi.com/freeproject';
function support(h) {
  return '<div class="support" id="support"><div class="support-t"><' + h + '>' + bi('Support the project', 'Soutenir le projet') + '</' + h + '><p>' +
    bi('EEM is free. A tip on Ko-fi helps keep it going.', 'EEM est gratuit. Un don sur Ko-fi l’aide à continuer.') +
    '</p></div><a class="btn" href="' + KOFI + '" rel="noopener">' + bi('Support on Ko-fi', 'Soutenir sur Ko-fi') + '</a></div>';
}

/** Copy the home page template into the site and write the hashed assets. Run first: every other page copies its header. */
function stage() {
  const fontSrc = path.join(ROOT, 'assets', 'font');
  const font = publish('css', 'saira-stencil', '.woff2', fs.readFileSync(path.join(fontSrc, 'saira-stencil-400-latin.woff2')));
  const lic = fs.readFileSync(path.join(fontSrc, 'OFL-sairastencilone.txt'));
  const licOut = path.join(SITE, 'css', 'OFL-saira-stencil.txt');
  if (!fs.existsSync(licOut) || !fs.readFileSync(licOut).equals(lic)) fs.writeFileSync(licOut, lic);
  // Text read with LF line ends: a Windows checkout (CRLF) and CI (LF) must give the same bytes, hence the same name.
  const topo = publish('img', 'topo', '.svg', readText(path.join(ROOT, 'assets', 'texture', 'topo-neutral.svg')));
  const css = publish('css', 'site', '.css', readText(path.join(SRC, 'site.css')).replace('/*@tokens*/', tokenCss()).replace(/@font@/g, font).replace(/@topo@/g, '../img/' + topo));
  const js = publish('js', 'site', '.js', readText(path.join(SRC, 'site.js')));
  const boot = publish('js', 'boot', '.js', readText(path.join(SRC, 'boot.js')));
  // site/data/server.json { publicServerUrl }: an optional shared server, shown as text only (nothing connects to it).
  const pub = String((readJson(path.join(SITE, 'data', 'server.json'), {}) || {}).publicServerUrl || '').trim();
  const pubBlk = /^wss?:\/\/[^\s"<>]+$/.test(pub) ? '<div class="note-b pub"><h3>{{A shared server to try || Un serveur partagé pour essayer}}</h3><p>{{In Eden: <b>Server and public list</b> &gt; <b>Server address…</b>, paste it, then <b>Connect</b>. || Dans Eden : <b>Serveur et liste publique</b> &gt; <b>Adresse du serveur…</b>, collez-la, puis <b>Se connecter</b>.}}</p><p class="mono-l"><code>' + escH(pub) + '</code></p></div>' : '';
  const html = expand(readText(path.join(SRC, 'index.html')).replace('<!--PUBLIC-->', pubBlk).replace('<!--SUPPORT-->', support('h3'))).replace('{{CSS}}', css).replace('{{JS}}', js).replace('{{BOOT}}', boot).replace('{{FONT}}', font);
  if (/\{\{|\}\}/.test(html)) throw new Error('site_pages: unexpanded {{...}} left in index.html');
  fs.writeFileSync(path.join(SITE, 'index.html'), html);
  console.log('pages: index.html staged, css/' + css + ', js/' + js + ', js/' + boot);
  return { css, js, boot, font, topo };
}
/** {{English || Français}} -> the two language spans. Innermost first, so a pair may sit inside another element's text. */
function expand(s) {
  let prev;
  do { prev = s; s = s.replace(/\{\{((?:(?!\{\{|\}\})[\s\S])*?)\s\|\|\s((?:(?!\{\{|\}\})[\s\S])*?)\}\}/g, (m, en, fr) => bi(en.trim(), fr.trim())); } while (s !== prev);
  return s;
}

// ---------------------------------------------------------------------------------------------------------------------
// Screenshot slots: site/data/gallery.json lists { file, group, alt {en,fr}, caption {en,fr}, credit }. The image is
// site/img/shots/<file>.(webp|png|jpg) (first found) and is published as <file>.<hash8>.<ext>. Replacing a screenshot is a
// file drop under the same slot name plus one build. A slot without a file is left out; no image at all, no section.
const IMG_EXT = ['.webp', '.png', '.jpg'];
const HASHED = /^[a-z0-9-]+\.[0-9a-f]{8}\.(webp|png|jpg)$/;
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
/** Publish the images of a slot folder. slots: [{ file, ... }]; extra: also take files no slot names. */
function publishSlots(dirRel, slots, extra) {
  const dir = path.join(SITE, dirRel);
  const have = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  const list = (Array.isArray(slots) ? slots : []).filter((s) => s && /^[a-z0-9-]+$/.test(String(s.file || '')));
  if (extra) {
    for (const f of have) {
      const m = /^([a-z0-9-]+)\.(webp|png|jpg)$/.exec(f);
      if (m && !list.some((s) => s.file === m[1])) list.push({ file: m[1] });
    }
  }
  const out = [], keep = new Set();
  for (const s of list) {
    const ext = IMG_EXT.find((e) => have.includes(s.file + e));
    if (!ext) continue;
    const body = fs.readFileSync(path.join(dir, s.file + ext));
    const size = imageSize(body);
    if (!size || !size.w || !size.h) { console.error('pages: cannot read the size of ' + dirRel + '/' + s.file + ext); process.exitCode = 1; continue; }
    const name = s.file + '.' + hash8(body) + ext;
    if (!fs.existsSync(path.join(dir, name))) fs.writeFileSync(path.join(dir, name), body);
    keep.add(name);
    out.push(Object.assign({}, s, { src: dirRel + '/' + name, w: size.w, h: size.h }));
  }
  for (const f of have) if (HASHED.test(f) && !keep.has(f)) fs.unlinkSync(path.join(dir, f));
  return out;
}
/** A readable caption from a file name when no text is given ("two-editors" -> "Two editors"). */
const fromName = (f) => { const t = String(f).replace(/-/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };

/** One picture that opens full size in the lightbox (site.js). */
function shotFigure(s, pre, cls) {
  const alt = tx(s.alt || s.caption || fromName(s.file)), cap = tx(s.caption || s.alt || fromName(s.file));
  const img = '<img src="' + pre + escH(s.src) + '" width="' + s.w + '" height="' + s.h + '" alt="' + escH(alt.en) + '" data-fr-alt="' + escH(alt.fr) + '"' + (cls === 'first' ? ' fetchpriority="high"' : ' loading="lazy"') + ' decoding="async">';
  const button = (src, extra) => '<button type="button" class="zoom' + extra + '" data-shot="' + pre + escH(src) + '" aria-label="Enlarge: ' + escH(alt.en) + '" data-fr-aria-label="Agrandir : ' + escH(alt.fr) + '">' + img.replace(' src="' + pre + escH(s.src) + '"', ' src="' + pre + escH(src) + '"') + '</button>';
  // Optional variants (<file>-fr, -dark, -fr-dark): one button per language and theme. The EN / FR split drops the other
  // language's buttons, CSS hides the other theme's, and a hidden lazy image is never fetched.
  const v = s.variants || {};
  const btn = !(v.fr || v.dark || v['fr-dark']) ? button(s.src, '') :
    [['en', 'light', s], ['en', 'dark', v.dark || s], ['fr', 'light', v.fr || s], ['fr', 'dark', v['fr-dark'] || v.fr || v.dark || s]]
      .map((c) => button(c[2].src, ' l-' + c[0] + ' th-' + c[1])).join('');
  const framed = s.frame === 'window' ? '<div class="win"><div class="win-bar" aria-hidden="true"><i></i><i></i><i></i></div>' + btn + '</div>' : btn;
  const shape = s.w / s.h < 0.9 ? ' tall' : ' wide';
  return '<figure class="shot' + shape + (cls ? ' ' + cls : '') + '">' + framed + '<figcaption>' + bi(escH(cap.en), escH(cap.fr)) + '</figcaption></figure>';
}
const replaceBlock = (html, name, body) => {
  const re = new RegExp('<!--' + name + '-BEGIN-->[\\s\\S]*?<!--' + name + '-END-->');
  if (!re.test(html)) { console.error('pages: markers ' + name + ' missing in index.html'); process.exitCode = 1; return html; }
  return html.replace(re, () => '<!--' + name + '-BEGIN-->' + body + '<!--' + name + '-END-->');
};

/** "See it": rows of text and screenshot, from site/data/gallery.json. Returns [{ src, credit }] for the credits page. */
function buildSeeIt() {
  const man = readJson(path.join(SITE, 'data', 'gallery.json'), { images: [] });
  const VAR = ['fr', 'dark', 'fr-dark'];
  const base = (man.images || []).filter((s) => s && /^[a-z0-9-]+$/.test(String(s.file || '')));
  const all = publishSlots('img/shots', base.concat(...base.map((s) => VAR.map((k) => ({ file: s.file + '-' + k, of: s.file, v: k })))), false);
  const shots = all.filter((s) => !s.v).map((s) => Object.assign(s, { variants: Object.fromEntries(all.filter((x) => x.of === s.file).map((x) => [x.v, x])) }));
  const idxFile = path.join(SITE, 'index.html');
  let index = readText(idxFile);
  let sec = '';
  if (shots.length) {
    const lead = tx(man.lead);
    const row = (s, i) => {
      const t = tx(s.title), p = tx(s.text), pts = s.points || {}, en = Array.isArray(pts.en) ? pts.en : [], fr = Array.isArray(pts.fr) ? pts.fr : en;
      return '<div class="tour-row' + (i % 2 ? ' flip' : '') + '"><div class="tour-text">' + (t.en ? '<h3>' + bi(escH(t.en), escH(t.fr)) + '</h3>' : '') + (p.en ? '<p>' + bi(escH(p.en), escH(p.fr)) + '</p>' : '') +
        (en.length ? '<ul class="ticks">' + en.map((x, k) => '<li>' + bi(escH(x), escH(fr[k] || x)) + '</li>').join('') + '</ul>' : '') + '</div>' + shotFigure(s, '') + '</div>';
    };
    sec = '\n<section class="sec see" id="see" aria-labelledby="see-h"><div class="wrap">\n  <header class="sec-head"><h2 id="see-h">' + bi('See it', 'En images') + '</h2>' +
      (lead.en ? '<p class="lead">' + bi(escH(lead.en), escH(lead.fr)) + '</p>' : '') + '</header>\n  ' + shots.filter((s) => !s.hero).map(row).join('\n  ') + '\n</div></section>\n';
  }
  const hero = shots.find((s) => s.hero);
  index = replaceBlock(index, 'SEE', sec);
  index = replaceBlock(index, 'HERO', hero ? '<div class="hero-shot">' + shotFigure(hero, '', 'first') + '</div>' : '');
  index = replaceBlock(index, 'SEENAV', shots.length ? '<li><a href="@/index.html#see">' + bi('See it', 'En images') + '</a></li>' : '');
  fs.writeFileSync(idxFile, index);
  console.log('see it: ' + shots.length + ' of ' + (man.images || []).length + ' screenshots -> site/index.html');
  return shots.map((s) => ({ src: s.src, credit: s.credit }));
}

/** "In Eden": every image in site/img/eden/ (site/data/eden.json gives captions by file name, in its order first). */
function edenShots() {
  return publishSlots('img/eden', readJson(path.join(SITE, 'data', 'eden.json'), []), true)
    .map((s) => ({ src: s.src, w: s.w, h: s.h, alt: tx(s.alt || s.caption || fromName(s.file)), cap: tx(s.caption || s.alt || fromName(s.file)) }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Mod compatibility: the official EEM addons in site/data/addons.json (override the path with EEM_COMPAT_INDEX).
// Read loosely, as the schema belongs to its producer: an array, or { mods | items | entries: [...] }; per mod a name
// (name | title | displayName), an optional Workshop id (workshopId | workshop_id | steamId | publishedFileId | id, digits
// only), an optional status (status | support | level) and optional notes (notes | note | summary | details, a string
// or { en, fr }). Statuses saying a mod was not checked are left out: the page lists what is known to work or not.
// A mod whose minEem is newer than the published version (site/version.json) is left out too.
// No file, or no mod in it: no section on the home page, no compat page, no link to it.
function readCompat() {
  if (!fs.existsSync(COMPAT)) return null;
  let data;
  try { data = JSON.parse(readText(COMPAT)); } catch (e) { console.error('compat: ' + COMPAT + ' is not valid JSON: ' + e.message); process.exitCode = 1; return null; }
  const arr = Array.isArray(data) ? data : (data && (data.mods || data.items || data.entries)) || [];
  const STATUS = [
    [/^(supported|ok|yes|full|works|compatible|green)$/i, 'ok', ['Works', 'Fonctionne']],
    [/^(partial|partly|limited|some|yellow|caveats?)$/i, 'part', ['Partly', 'En partie']],
    [/^(unsupported|no|broken|incompatible|red|fails?)$/i, 'no', ['Does not work', 'Ne fonctionne pas']]
  ];
  const released = String((readJson(path.join(SITE, 'version.json'), {}) || {}).addon || '');
  const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
  const mods = [];
  for (const e of Array.isArray(arr) ? arr : []) {
    if (!e || typeof e !== 'object') continue;
    const name = String(e.name || e.title || e.displayName || '').trim();
    if (!name) continue;
    const rawId = [e.workshopId, e.workshop_id, e.steamId, e.publishedFileId, e.id].find((x) => /^\d{5,12}$/.test(String(x || '')));
    const st = String(e.status || e.support || e.level || 'supported').trim();
    if (/untested|unknown|unverified|pending|todo/i.test(st)) continue;
    // A bridge that needs a newer EEM than the published one is not something a visitor can use yet.
    if (e.minEem && released && newer(String(e.minEem), released)) continue;
    const hit = STATUS.find((s) => s[0].test(st));
    const notes = e.notes || e.note || e.summary || e.details || '';
    const version = /^\d+\.\d+\.\d+$/.test(String(e.version || '')) ? String(e.version) : '';
    const gh = (u) => (/^https:\/\/github\.com\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : '');
    const source = gh(e.source), modSource = gh(e.modSource);
    const role = e.role === 'editor' || e.role === 'content' ? e.role : '';
    mods.push({ name, id: rawId ? String(rawId) : '', cls: hit ? hit[1] : 'ok', label: hit ? hit[2] : [st, st], notes: tx(Array.isArray(notes) ? notes.join(' ') : notes), version, source, modSource, role });
  }
  const order = { ok: 0, part: 1, no: 2 };
  mods.sort((a, b) => order[a.cls] - order[b.cls] || a.name.localeCompare(b.name));
  return mods.length ? { mods, updated: String((data && (data.updated || data.generated || data.date)) || '').slice(0, 10) } : null;
}
/** The site's header and footer around a body (same rules as releases.html and credits.html). */
function chromePage(index, title, desc, body) {
  const head = index.slice(0, index.indexOf('<section class="hero"'));
  const foot = index.slice(index.indexOf('<footer'));
  const top = head.replace(/href="#(?!main")([\w-]+)"/g, 'href="@/index.html#$1"').replace(/<title>.*?<\/title>/, '<title>' + escH(title) + '</title>')
    .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + escH(desc) + '">').replace('<body>', '<body class="page">');
  const bot = foot.replace(/href="#(?!main")([\w-]+)"/g, 'href="@/index.html#$1"').replace(/<div class="lb".*?<\/div>\n/s, '');
  return top + '<main id="main">' + body + '</main>\n' + bot;
}
function buildCompat() {
  const c = readCompat();
  const idxFile = path.join(SITE, 'index.html');
  let index = readText(idxFile);
  const files = ['compat.html', 'compat.fr.html'].map((f) => path.join(SITE, f));
  if (!c) {
    index = replaceBlock(replaceBlock(index, 'COMPAT', ''), 'COMPATNAV', '');
    fs.writeFileSync(idxFile, index);
    for (const f of files) if (fs.existsSync(f)) fs.unlinkSync(f);
    console.log('compat: ' + (fs.existsSync(COMPAT) ? 'no mod usable with the published version in ' : 'no ') + path.relative(ROOT, COMPAT).replace(/\\/g, '/') + ': no section, no page');
    return null;
  }
  const n = c.mods.length, ok = c.mods.filter((m) => m.cls !== 'no');
  const ws = (m) => (m.id ? '<a href="https://steamcommunity.com/sharedfiles/filedetails/?id=' + m.id + '" rel="noopener">' + escH(m.name) + '</a>' : escH(m.name));
  const sec = '\n<section class="sec" id="mods" aria-labelledby="mods-h"><div class="wrap">\n  <header class="sec-head"><h2 id="mods-h">' + bi('Eden mods', 'Mods d’Eden') + '</h2>' +
    '<p class="lead">' + bi('EEM ships an addon that keeps each of these in sync. Everyone still needs the mods.', 'EEM fournit un addon qui garde chacun d’eux synchronisé. Chacun a quand même besoin des mods.') + '</p></header>\n' +
    '  <ul class="modchips">' + ok.slice(0, 16).map((m) => '<li class="s-' + m.cls + '">' + escH(m.name) + '</li>').join('') + '</ul>\n' +
    '  <p><a class="more" href="@/compat.html">' + bi('The full list (' + n + ')', 'La liste complète (' + n + ')') + '</a></p>\n</div></section>\n';
  index = replaceBlock(replaceBlock(index, 'COMPAT', sec), 'COMPATNAV', '<li><a href="@/compat.html">' + bi('Mod compatibility', 'Compatibilité des mods') + '</a></li>');
  fs.writeFileSync(idxFile, index);
  const ROLE = { editor: ['Only the editors need the mod', 'Seuls les éditeurs ont besoin du mod'], content: ['Players need the mod too', 'Les joueurs ont aussi besoin du mod'] };
  const rows = c.mods.map((m) => '<tr><th scope="row">' + ws(m) +
    (m.version || m.role ? '<small class="am">' + (m.version ? bi('EEM addon', 'Addon EEM') + ' <code>' + escH(m.version) + '</code>' : '') + (m.version && m.role ? ' · ' : '') + (m.role ? bi(ROLE[m.role][0], ROLE[m.role][1]) : '') + '</small>' : '') +
    '</th><td><span class="st s-' + m.cls + '">' + bi(escH(m.label[0]), escH(m.label[1])) + '</span></td><td>' + bi(escH(m.notes.en), escH(m.notes.fr)) +
    (m.source ? ' <a class="src" href="' + escH(m.source) + '" rel="noopener">' + bi('Addon source', 'Source de l’addon') + '</a>' : '') +
    (m.modSource ? ' <a class="src" href="' + escH(m.modSource) + '" rel="noopener">' + bi('Mod source', 'Source du mod') + '</a>' : '') + '</td></tr>').join('\n');
  const body = '<section class="rpage"><div class="wrap narrow"><p class="eyebrow">' + bi('Mods', 'Mods') + '</p><h1>' + bi('Mod compatibility', 'Compatibilité des mods') + '</h1>' +
    '<p class="sub">' + bi('Each addon ships inside EEM and loads only with its mod. Everyone in the session still needs the same mods.', 'Chaque addon est fourni dans EEM et ne se charge qu’avec son mod. Tout le monde dans la session a quand même besoin des mêmes mods.') +
    (c.updated ? ' ' + bi('List updated ' + escH(c.updated) + '.', 'Liste mise à jour le ' + escH(c.updated) + '.') : '') + '</p>' +
    '<div class="tw"><table class="compat"><thead><tr><th scope="col">Mod</th><th scope="col">' + bi('In a session', 'En session') + '</th><th scope="col">' + bi('Notes', 'Remarques') + '</th></tr></thead><tbody>\n' + rows + '\n</tbody></table></div>' +
    '<p class="note">' + bi('A mod not listed may still work. Tell us on <a href="' + DISCORD + '" rel="noopener">Discord</a>, else in the <a href="' + STEAM_BUGS + '" rel="noopener">Steam bug discussion</a>, else in a <a href="' + ISSUES + '" rel="noopener">GitHub issue</a>.', 'Un mod absent peut fonctionner quand même. Dites-le-nous sur <a href="' + DISCORD + '" rel="noopener">Discord</a>, sinon dans la <a href="' + STEAM_BUGS + '" rel="noopener">discussion des bugs sur Steam</a>, sinon dans une <a href="' + ISSUES + '" rel="noopener">issue GitHub</a>.') + '</p></div></section>';
  fs.writeFileSync(files[0], chromePage(index, META['compat.html'].en[0], META['compat.html'].en[1], body));
  console.log('compat: ' + n + ' mods -> site/compat.html and the home page');
  return c;
}

// ---------------------------------------------------------------------------------------------------------------------
// EN / FR split. A bilingual page carries both languages (.l-en / .l-fr elements, <!--l:en-->...<!--/l--> runs,
// data-fr-<attr> attributes). Each main page X.html becomes X.html (English) and X.fr.html (French); the docs home is
// split the same way; a docs page that has a translation keeps only its own language; a docs page in one language
// stays bilingual (its header and sidebar switch in place).

/** Keep one language: drop the other's elements and runs, unwrap a plain <span class="l-xx">, apply data-fr-*. */
function keepLang(html, lang) {
  const other = lang === 'en' ? 'fr' : 'en';
  html = html.replace(/<!--l:(en|fr)-->([\s\S]*?)<!--\/l-->/g, (m, l, t) => (l === lang ? t : ''));
  const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;
  const open = /<([a-zA-Z][\w-]*)(\s[^<>]*?)?\sclass="([^"]*\bl-(?:en|fr)\b[^"]*)"([^<>]*)>/g;
  let out = '', pos = 0, m;
  open.lastIndex = 0;
  while ((m = open.exec(html))) {
    const [tag, name, before = '', cls, after] = m;
    const which = /\bl-en\b/.test(cls) ? 'en' : 'fr';
    // Find the matching close tag of the same name.
    let depth = 1, i = m.index + tag.length;
    const re = new RegExp('<(/?)' + name + '(?=[\\s>/])[^>]*>', 'gi');
    re.lastIndex = i;
    let end = -1, endLen = 0, x;
    if (VOID.test(name)) { end = i; endLen = 0; }
    else {
      while ((x = re.exec(html))) {
        if (x[1]) { if (--depth === 0) { end = x.index; endLen = x[0].length; break; } } else if (!/\/>$/.test(x[0])) depth++;
      }
    }
    if (end < 0) continue; // unbalanced: leave as is
    out += html.slice(pos, m.index);
    const inner = html.slice(i, end);
    if (which === other) { /* dropped */ }
    else {
      const rest = (before + ' class="' + cls.replace(/\bl-(en|fr)\b/, '').replace(/\s+/g, ' ').trim() + '"' + after).replace(/\sclass=""/, '');
      if (name.toLowerCase() === 'span' && !rest.trim()) out += keepLang(inner, lang);
      else out += '<' + name + rest + '>' + keepLang(inner, lang) + (endLen ? html.slice(end, end + endLen) : '');
    }
    pos = end + endLen;
    open.lastIndex = pos;
  }
  out += html.slice(pos);
  // data-fr-alt="..." -> alt="..." on the French page; dropped on the English one.
  out = out.replace(/<[a-zA-Z][^<>]*\sdata-fr-[\w-]+="[^"]*"[^<>]*>/g, (t) => {
    const fr = {};
    t = t.replace(/\sdata-fr-([\w-]+)="([^"]*)"/g, (mm, a, v) => { fr[a] = v; return ''; });
    if (lang === 'fr') for (const [a, v] of Object.entries(fr)) t = new RegExp('\\s' + a + '="[^"]*"').test(t) ? t.replace(new RegExp('(\\s' + a + '=")[^"]*"'), (mm, p) => p + v + '"') : t.replace(/(\/?>)$/, ' ' + a + '="' + v + '"$1');
    return t;
  });
  return out;
}

const posix = path.posix;
/** Every link written as "@/page.html#id" or "@doc/KEY", resolved from the page's own folder, in its language. */
function resolveLinks(html, rel, lang, frOf, docsKeys) {
  const dir = posix.dirname(rel) === '.' ? '' : posix.dirname(rel);
  const relFrom = (target) => { const r = posix.relative(dir || '.', target); return r || posix.basename(target); };
  const inLang = (target) => (lang === 'fr' && frOf.has(target) ? frOf.get(target) : target);
  const base404 = /<base href="\/">/.test(html);
  return html.replace(/\s(href)="(@\/|@doc\/)([^"#]*)(#[^"]*)?"/g, (m, attr, kind, p, hash) => {
    let target = kind === '@/' ? p : docTarget(p, docsKeys);
    target = inLang(target);
    return ' ' + attr + '="' + (base404 ? target : relFrom(target)) + (hash || '') + '"';
  }).replace(/\s(href)="((?!@|#|[a-z]+:|\/)[^"#]+\.html)(#[^"]*)?"/g, (m, attr, p, hash) => {
    if (lang !== 'fr') return m;
    const target = posix.normalize(posix.join(base404 ? '' : dir, p));
    if (!frOf.has(target)) return m;
    return ' ' + attr + '="' + (base404 ? frOf.get(target) : relFrom(frOf.get(target))) + (hash || '') + '"';
  });
}
/** @doc/HOSTING -> the docs page whose file name matches (docs/HOSTING.html, docs/user/hosting.html...), else the docs home. */
function docTarget(key, docsKeys) {
  const k = String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
  const hit = docsKeys.find((d) => d.k === k) || docsKeys.filter((d) => d.k.endsWith(k)).sort((a, b) => a.k.length - b.k.length)[0];
  if (!hit && docsKeys.length) { console.error('pages: @doc/' + key + ' matches no docs page'); process.exitCode = 1; }
  return hit ? hit.rel : 'docs/index.html';
}
function setMeta(html, title, desc) {
  return html.replace(/<title>[\s\S]*?<\/title>/, '<title>' + escH(title) + '</title>').replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + escH(desc) + '">');
}
/** The EN / FR switch in the header: links to this page and its twin, the current one marked. */
function setSwitch(html, lang, self, twin) {
  return html.replace(/<div class="lang" id="lang"([^>]*)>([\s\S]*?)<\/div>/, (m, attrs, inner) => '<div class="lang" id="lang"' + attrs + '>' +
    inner.replace(/<a href="[^"]*" data-l="(en|fr)"([^>]*)>/g, (mm, l, rest) => '<a href="' + (l === lang ? self : twin) + '" data-l="' + l + '"' + rest.replace(/\saria-current="[^"]*"/, '') + (l === lang ? ' aria-current="true"' : '') + '>') + '</div>');
}
const hasBoth = (h) => /\bclass="[^"]*\bl-fr\b/.test(h) || /<!--l:fr-->/.test(h) || /\sdata-fr-[\w-]+="/.test(h);

function localize() {
  const read = (rel) => readText(path.join(SITE, rel));
  const write = (rel, h) => fs.writeFileSync(path.join(SITE, rel), h);
  // Stale French copies: rebuilt below from the bilingual pages of this build.
  for (const f of fs.readdirSync(SITE)) if (/\.fr\.html$/.test(f)) fs.unlinkSync(path.join(SITE, f));
  const roots = fs.readdirSync(SITE).filter((f) => f.endsWith('.html') && f !== '404.html' && !/\.fr\.html$/.test(f));
  // Twins: EN path -> FR path and back.
  // twinOf: both ways (returned, for hreflang); frOf: English page -> its French copy (link rewriting on French pages).
  const twinOf = new Map(), frOf = new Map();
  const pair = (en, fr) => { twinOf.set(en, fr); twinOf.set(fr, en); frOf.set(en, fr); };
  for (const f of roots) pair(f, f.replace(/\.html$/, '.fr.html'));
  // The docs are MkDocs pages (site/docs/<dir>/index.html, French under site/docs/fr/), never rewritten here: only
  // their addresses are needed, for "@doc/<name>" links and for French pages pointing at the French docs.
  const { DOC_GROUPS, sitePath } = require('../site_docs/nav.cjs');
  frOf.set('docs/index.html', 'docs/fr/index.html');
  const docsKeys = [];
  for (const g of DOC_GROUPS) for (const it of g[3]) {
    const rel = 'docs/' + sitePath(it[1]) + 'index.html';
    if (!fs.existsSync(path.join(SITE, rel))) continue;
    frOf.set(rel, 'docs/fr/' + sitePath(it[1]) + 'index.html');
    docsKeys.push({ rel, k: sitePath(it[1]).toLowerCase().replace(/[^a-z0-9]/g, '') });
  }
  if (!docsKeys.length) { console.error('pages: no docs page in site/docs (run python -m mkdocs build first): @doc links cannot resolve'); process.exitCode = 1; }
  const finish = (rel, h, lang, twinRel) => {
    if (twinRel) {
      const self = posix.basename(rel), twin = posix.relative(posix.dirname(rel), twinRel);
      h = setSwitch(h, lang, self, twin);
      h = h.replace(/<html lang="[a-z]+"([^>]*)>/, (m, a) => '<html lang="' + lang + '"' + a.replace(/\sdata-(twin|doc-lang)="[^"]*"/g, '') + ' data-doc-lang="' + lang + '" data-twin="' + twin + '">');
    }
    const meta = META[rel.replace(/\.fr\.html$/, '.html')];
    if (meta) h = setMeta(h, meta[lang][0], meta[lang][1]);
    return resolveLinks(h, rel, lang, frOf, docsKeys);
  };
  let n = 0;
  for (const f of roots) {
    const h = read(f);
    const fr = f.replace(/\.html$/, '.fr.html');
    write(fr, finish(fr, keepLang(h, 'fr'), 'fr', f));
    write(f, finish(f, keepLang(h, 'en'), 'en', fr));
    n++;
  }
  if (fs.existsSync(path.join(SITE, '404.html'))) {
    // Served at any address, so it has no twin: it stays bilingual and switches in place (boot.js, site.js).
    write('404.html', resolveLinks(read('404.html'), '404.html', 'en', frOf, docsKeys));
  }
  console.log('languages: ' + n + ' pages split into English and French; ' + docsKeys.length + ' docs pages known for @doc links');
  return twinOf;
}

module.exports = { support, stage, expand, buildSeeIt, edenShots, buildCompat, readCompat, chromePage, localize, keepLang, resolveLinks, docTarget, imageSize, META };
