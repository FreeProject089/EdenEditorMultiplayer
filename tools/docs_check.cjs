'use strict';
// Docs freshness guard: fails when the docs under docs/user/ and docs/dev/ fall behind the tree.
//   node tools/docs_check.cjs [--root DIR]
//
// A page fails when:
//   - it exists in one language only (name.md without name.fr.md, or the reverse);
//   - it is missing from a navigation (mkdocs.yml, the docs site; tools/site_docs/nav.cjs, read by the native app's
//     build), or a navigation names a missing page, or the two list different pages;
//   - a relative link or an anchor is dead (anchors: GitHub-style heading ids, the ones MkDocs writes with
//     pymdownx.slugs and the app's reader computes, plus '<a id="x"></a>' lines);
//   - a page under docs/user uses MkDocs-only syntax (!!! boxes, === tabs, ```mermaid): those pages are also shown
//     by the EEM app, whose reader knows plain Markdown only (write a box as "> **Note** ...");
//   - inside code (`span` or fenced block) it names a repo path that does not exist (a path .gitignore covers, such
//     as site/docs or server-rs/target, is output a fresh clone does not have yet, so it is not required), an EEM_fnc_ function with no
//     addon/functions/fn_*.sqf, a `node|python <script>` whose script is gone or does not contain one of the --flags
//     given, or a bare `--flag` found in no source;
//   - a bold text is not a UI label: every **bold** (except the admonition words) must be a value of
//     i18n/strings.json in the page language (.md: en, .fr.md: fr; %1..%9 match anything, a leading "[X] " is
//     ignored), or be listed on the page in a comment: <!-- ui-extra: Allow access | Play -->;
//   - a user page names an EEM version other than version.json's, or the stamp pages lack "EEM <version>";
//   - docs/releases/v<version>.md or .fr.md is missing.
// Exit code 0 when clean, 1 otherwise. require('./docs_check.cjs').check(root) returns the problem list.
// tools/verify_release.cjs runs it before a release; tools/docs_check.test.cjs proves each rule fires.
const fs = require('node:fs');
const path = require('node:path');

const DIRS = ['docs/user', 'docs/dev'];
const STAMP_PAGES = ['docs/user/install.md', 'docs/user/install.fr.md'];
// The box words of tools/mkdocs/hooks.py: "> **Warning** text" becomes an admonition on the site.
const ADMONITIONS = new Set(['Note', 'Tip', 'Warning', 'If it goes wrong', 'Remarque', 'Astuce', 'Attention', 'En cas de pépin']);
// Lines the app's Markdown reader cannot show (docs/user only).
const SITE_ONLY = /^\s*(!!!|\?\?\?\+?|===\s|```\s*mermaid)/;

/** GitHub-style heading id (pymdownx.slugs.slugify(case='lower'), app-native anchor()): inline Markdown removed,
    lower case, everything but letters, digits, '_', '-' and spaces dropped, each space a '-'. */
function slug(text) {
  return String(text).replace(/`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__)(.*?)\1/g, '$2').replace(/<[^>]+>/g, '')
    .normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, '').replace(/ /g, '-');
}

/** The docs/<x>.md paths listed in mkdocs.yml's nav. */
function mkdocsNav(text) {
  const out = [];
  let inNav = false;
  for (const line of text.split('\n')) {
    if (/^nav:\s*$/.test(line)) { inNav = true; continue; }
    if (inNav && /^\S/.test(line)) inNav = false;
    const m = inNav && /:\s*([\w./-]+\.md)\s*$/.exec(line);
    if (m) out.push('docs/' + m[1]);
  }
  return out;
}
const IGNORE_TOP = new Set(['build', 'dist', 'node_modules']);
const FLAG_ROOTS = ['server-rs/src', 'tools', 'installer/kit', 'deploy', 'tests'];

const read = (f) => fs.readFileSync(f, 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');

/** Split a page into lines with a flag telling whether each one is inside a fenced block. */
function lines(src) {
  let fence = false;
  return src.split('\n').map((text, i) => {
    if (/^```/.test(text)) { fence = !fence; return { n: i + 1, text, fence: true, marker: true }; }
    return { n: i + 1, text, fence };
  });
}

/** Ids a page exposes: the renderer's heading slugs and explicit '<a id>' lines. */
function anchors(src, slug) {
  const ids = new Set();
  for (const l of lines(src)) {
    if (l.fence) continue;
    const a = /^\s*<a id="([a-z0-9-]+)"><\/a>\s*$/.exec(l.text);
    if (a) ids.add(a[1]);
    const h = /^(#{1,6})\s+(.*)$/.exec(l.text);
    if (h) ids.add(slug(h[2].trim()));
  }
  return ids;
}

/**
 * -> (relPath) => true when .gitignore covers it. Plain gitignore lines only: '#' comments, '!' negation, a leading
 * or inner '/' anchors to the root, '*' stays inside one folder. The last matching line wins, as in git.
 */
function ignoredBy(root) {
  let text = '';
  try { text = read(path.join(root, '.gitignore')); } catch (e) { return () => false; }
  const rules = [];
  for (let line of text.split('\n')) {
    line = line.trim();
    if (!line || line.startsWith('#')) continue;
    const neg = line.startsWith('!');
    if (neg) line = line.slice(1);
    const body = line.replace(/^\//, '').replace(/\/$/, '');
    const anchored = line.startsWith('/') || body.includes('/');
    const re = body.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*');
    rules.push({ neg, re: new RegExp((anchored ? '^' : '(^|/)') + re + '(/|$)') });
  }
  return (rel) => {
    let hit = false;
    for (const r of rules) if (r.re.test(rel)) hit = !r.neg;
    return hit;
  };
}

function walk(dir, out) {
  let ents = [];
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of ents) {
    if (e.name === 'node_modules' || e.name === 'target' || e.name.startsWith('target-')) continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, out);
    else if (/\.(ts|js|cjs|mjs|rs|sh|bat|ps1|py|yml|toml|json)$/.test(e.name)) out.push(f);
  }
  return out;
}

async function check(root) {
  root = path.resolve(root);
  const problems = [];
  const bad = (file, n, msg) => problems.push(file + (n ? ':' + n : '') + ': ' + msg);
  const exists = (rel) => fs.existsSync(path.join(root, rel));
  const ignored = ignoredBy(root);

  // pages and languages
  const pages = [];
  for (const d of DIRS) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.md')); } catch (e) { names = []; }
    for (const f of names) {
      const rel = d + '/' + f;
      pages.push(rel);
      const twin = f.endsWith('.fr.md') ? f.replace(/\.fr\.md$/, '.md') : f.replace(/\.md$/, '.fr.md');
      if (!names.includes(twin)) bad(rel, 0, 'no ' + (f.endsWith('.fr.md') ? 'English' : 'French') + ' version (' + d + '/' + twin + ')');
    }
  }

  // navigation: mkdocs.yml (the site) and tools/site_docs/nav.cjs (the app's build) list the same pages
  const navFile = path.join(root, 'tools', 'site_docs', 'nav.cjs');
  const appNav = new Set();
  if (fs.existsSync(navFile)) {
    delete require.cache[require.resolve(navFile)];
    const { DOC_GROUPS } = require(navFile);
    const listed = new Set();
    for (const g of DOC_GROUPS) for (const it of g[3]) for (const rel of [it[1], it[2]]) {
      if (!rel) continue;
      listed.add(rel);
      if (/^docs\/(user|dev)\//.test(rel) && !rel.endsWith('.fr.md')) appNav.add(rel);
      if (!exists(rel)) bad('tools/site_docs/nav.cjs', 0, 'lists ' + rel + ', which does not exist');
    }
    for (const rel of pages) if (!listed.has(rel)) bad(rel, 0, 'not in the site navigation (tools/site_docs/nav.cjs)');
  } else bad('tools/site_docs/nav.cjs', 0, 'missing');
  const ymlFile = path.join(root, 'mkdocs.yml');
  if (fs.existsSync(ymlFile)) {
    const nav = mkdocsNav(read(ymlFile));
    for (const rel of nav) if (!exists(rel)) bad('mkdocs.yml', 0, 'nav lists ' + rel + ', which does not exist');
    const inYml = new Set(nav);
    for (const rel of pages) if (!rel.endsWith('.fr.md') && !inYml.has(rel)) bad(rel, 0, 'not in the mkdocs.yml nav');
    for (const rel of appNav) if (!inYml.has(rel)) bad('tools/site_docs/nav.cjs', 0, 'lists ' + rel + ', which the mkdocs.yml nav does not');
    for (const rel of inYml) if (/^docs\/(user|dev)\//.test(rel) && !appNav.has(rel)) bad('mkdocs.yml', 0, 'nav lists ' + rel + ', which tools/site_docs/nav.cjs does not');
  } else bad('mkdocs.yml', 0, 'missing');

  // labels, version
  let strings = { en: {}, fr: {} };
  try { strings = require('./lib/langs.cjs').readTables(root); } catch (e) { bad('i18n/strings.json', 0, 'unreadable: ' + e.message); }
  const labels = {};
  for (const lang of ['en', 'fr']) {
    const exact = new Set(), patterns = [];
    for (const v of Object.values(strings[lang] || {})) {
      if (typeof v !== 'string' || v.length > 120) continue;
      const s = v.replace(/^\[X\]\s*/, '').trim();
      if (/%\d/.test(s)) patterns.push(new RegExp('^' + s.split(/%\d/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$'));
      else exact.add(s);
    }
    labels[lang] = { exact, patterns };
  }
  let version = '';
  try { version = JSON.parse(read(path.join(root, 'version.json'))).addon; } catch (e) { bad('version.json', 0, 'unreadable'); }
  if (version) {
    for (const f of ['v' + version + '.md', 'v' + version + '.fr.md']) if (!exists('docs/releases/' + f)) bad('docs/releases/' + f, 0, 'release notes for version.json ' + version + ' are missing (node tools/new_release_notes.cjs ' + version + ')');
    for (const rel of STAMP_PAGES) if (exists(rel) && !read(path.join(root, rel)).includes('EEM ' + version)) bad(rel, 0, 'no version stamp "EEM ' + version + '" (version.json)');
  }

  // per page
  const top = new Set(fs.readdirSync(root).filter((f) => !IGNORE_TOP.has(f)));
  let flagText = null;
  const flagKnown = (flag) => {
    if (flagText === null) flagText = FLAG_ROOTS.flatMap((d) => walk(path.join(root, d), [])).map((f) => { try { return fs.readFileSync(f, 'utf8'); } catch (e) { return ''; } }).join('\n');
    return flagText.includes(flag);
  };
  const anchorCache = new Map();
  const anchorsOf = (rel) => {
    if (!anchorCache.has(rel)) anchorCache.set(rel, anchors(read(path.join(root, rel)), slug));
    return anchorCache.get(rel);
  };
  for (const rel of pages) {
    const src = read(path.join(root, rel));
    const lang = rel.endsWith('.fr.md') ? 'fr' : 'en';
    const extra = new Set();
    for (const m of src.matchAll(/<!--\s*ui-extra:([\s\S]*?)-->/g)) for (const x of m[1].split('|')) if (x.trim()) extra.add(x.trim());
    const codeChecks = (text, n) => {
      // Repo paths.
      for (const m of text.matchAll(/(?:^|[\s"'(=:,])((?:[A-Za-z0-9_.*<>{}-]+\/)+[A-Za-z0-9_.*<>{}-]*)/g)) {
        const p = m[1].replace(/[.,:;)]+$/, '');
        const first = p.split('/')[0];
        // Globs and placeholders (fn_*.sqf, <name>, vX.Y.Z.md) name a family of files, not one file.
        if (!top.has(first) || /[*<>{}]|X\.Y\.Z/i.test(p)) continue;
        if (!exists(p.replace(/\/$/, '')) && !ignored(p.replace(/\/$/, ''))) bad(rel, n, 'names ' + p + ', which does not exist');
      }
      // Functions.
      for (const m of text.matchAll(/\bEEM_fnc_([A-Za-z0-9_]+)/g)) {
        const fn = 'addon/functions/fn_' + m[1] + '.sqf';
        // The autotest functions live in addon/functions/at (CfgFunctions class Test).
        if (!exists(fn) && !exists('addon/functions/at/fn_' + m[1] + '.sqf')) bad(rel, n, 'names EEM_fnc_' + m[1] + ', but ' + fn + ' does not exist');
      }
      // node / python commands and their flags.
      for (const m of text.matchAll(/(?:^|[\s(`])(?:node|python3?|py)\s+([\w./\\-]+\.(?:cjs|mjs|js|ts|py))([^&|;\n`]*)/g)) {
        const script = m[1].replace(/\\/g, '/');
        if (!top.has(script.split('/')[0])) continue;
        if (!exists(script)) { bad(rel, n, 'command runs ' + script + ', which does not exist'); continue; }
        const body = fs.readFileSync(path.join(root, script), 'utf8');
        for (const f of m[2].matchAll(/(?:^|\s)(--[a-z][\w-]*)/g)) if (!body.includes(f[1])) bad(rel, n, script + ' has no option ' + f[1]);
      }
    };
    for (const l of lines(src)) {
      if (rel.startsWith('docs/user/') && SITE_ONLY.test(l.text) && (!l.fence || l.marker)) bad(rel, l.n, 'MkDocs-only syntax on a page the EEM app also shows (write a box as "> **Note** ...")');
      if (l.marker) continue;
      if (l.fence) { codeChecks(l.text, l.n); continue; }
      const spans = [];
      const plain = l.text.replace(/`([^`]+)`/g, (m, c) => { spans.push(c); return '\u0000'; });
      for (const c of spans) {
        codeChecks(c, l.n);
        const bare = /^(--[a-z][\w-]*)(?:[ =].*)?$/.exec(c.trim());
        if (bare && !flagKnown(bare[1])) bad(rel, l.n, 'option ' + bare[1] + ' is found in no source');
      }
      // Links.
      for (const m of plain.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
        const href = m[1];
        if (/^(https?:|mailto:)/i.test(href)) continue;
        const hi = href.indexOf('#');
        const file = hi >= 0 ? href.slice(0, hi) : href, hash = hi >= 0 ? href.slice(hi + 1) : '';
        const target = file ? path.posix.normalize(path.posix.join(path.posix.dirname(rel), file)) : rel;
        if (target.startsWith('..') || !exists(target)) { bad(rel, l.n, 'dead link ' + href); continue; }
        if (hash && target.endsWith('.md') && !anchorsOf(target).has(hash)) bad(rel, l.n, 'dead anchor ' + href);
      }
      // UI labels.
      for (const m of plain.matchAll(/\*\*([^*]+)\*\*/g)) {
        const t = m[1].trim();
        if (ADMONITIONS.has(t) || extra.has(t)) continue;
        const L = labels[lang];
        if (L.exact.has(t) || L.patterns.some((r) => r.test(t))) continue;
        bad(rel, l.n, 'bold "' + t + '" is not a ' + lang + ' UI label in i18n/strings.json (list it in <!-- ui-extra: ... --> if it is not EEM\'s)');
      }
      // Versions named on user pages.
      if (version && rel.startsWith('docs/user/')) {
        for (const m of plain.matchAll(/\b(?:EEM\s+v?|v)(\d+\.\d+\.\d+)\b/g)) if (m[1] !== version) bad(rel, l.n, 'names version ' + m[1] + ', version.json says ' + version);
      }
    }
  }
  return problems;
}

module.exports = { check, slug, mkdocsNav };

if (require.main === module) {
  const args = process.argv.slice(2);
  const root = args.includes('--root') ? args[args.indexOf('--root') + 1] : path.join(__dirname, '..');
  check(root).then((problems) => {
    for (const p of problems) console.error('FAIL  ' + p);
    console.log(problems.length ? 'docs_check: ' + problems.length + ' problem(s)' : 'docs_check: OK');
    process.exit(problems.length ? 1 : 0);
  }, (e) => { console.error(e); process.exit(1); });
}
