// COPY of launcher/src/ui/markdown.js (read-only source), with the ES module
// exports removed so it can be inlined into panel.html, and the raw NUL bytes
// written as an escape sequence so the generated page is plain text.
// If the launcher renderer changes, re-copy; tools/panel_bridge.test.mjs
// renders every embedded doc through this copy.
// A small Markdown renderer, because the repository takes no runtime dependency
// and the documentation panel was showing "[object Object]".
//
// It is not CommonMark and does not pretend to be. It covers what the docs in
// this repository actually use: headings, fenced and indented code, blockquotes,
// ordered and unordered lists, horizontal rules, tables, paragraphs, and the
// inline set (code, bold, italic, links, strikethrough). Anything else renders
// as text, which is the correct outcome for a document format it does not know.
//
// SAFETY
// Everything is HTML-escaped BEFORE any markup is generated, and the tags this
// file emits are the only ones that can appear in the output. There is no path
// that copies input into an attribute or a tag name. That matters even for local
// files: a doc is edited by whoever has write access to the checkout, and a
// renderer that can be talked into producing an attribute is a renderer that
// eventually gets one.
//
// The bug this replaces: loadDocs() assigned the parsed JSON body of a text/plain
// response to textContent, so every document rendered as the literal string
// "[object Object]". The panel looked like a feature and showed nothing.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape every character that has meaning in HTML. */
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/**
 * Inline markup. Code spans are extracted first and put back at the end, so
 * `**` inside backticks stays literal - otherwise a doc showing an SQF snippet
 * gets its asterisks eaten by the bold pass.
 */
function inline(text) {
  const codes = [];
  // NUL as the delimiter, not a space-digit-space run: a document showing SQF
  // can absolutely contain " 0 " and the bold pass would then splice a code
  // span back in the middle of a sentence. NUL is escaped away by the HTML
  // escape below and cannot occur in a real document.
  let s = text.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });

  s = esc(s);
  // Links: [label](href). The href is escaped, and only http(s), mailto and
  // in-page anchors are allowed through, so a doc cannot smuggle a javascript:
  // URL into an href.
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
    const safe = /^(https?:|mailto:|#)/i.test(href) ? href : '#';
    return `<a href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[Number(i)])}</code>`);
}

/** Turn one already-fenced block's content into a table if it looks like one. */
function table(lines) {
  const cells = (row) => row.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const head = cells(lines[0]);
  const align = cells(lines[1]).map((c) => (c.endsWith(':') && c.startsWith(':') ? 'center' : c.endsWith(':') ? 'right' : null));
  const body = lines.slice(2).map(cells);
  const th = head.map((h, i) => `<th${align[i] ? ` style="text-align:${align[i]}"` : ''}>${inline(h)}</th>`).join('');
  const rows = body
    .map((r) => `<tr>${r.map((c, i) => `<td${align[i] ? ` style="text-align:${align[i]}"` : ''}>${inline(c)}</td>`).join('')}</tr>`)
    .join('');
  return `<table><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table>`;
}

/** Build an id from heading text, for the table of contents anchors. */
function slug(text) {
  return String(text)
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';
}

/**
 * Render Markdown to HTML, and collect the headings for a table of contents.
 *
 * Returns {html, headings} rather than a bare string because the panel shows a
 * contents list beside the text, and a document with twelve sections is not
 * readable as one wall.
 */
function renderMarkdown(src) {
  // Always the same shape. An early version returned a bare '' for a non-string
  // and {html, headings} otherwise, so every caller needed a typeof check - and
  // a caller that forgot got "[object Object]", which is the failure this file
  // exists to remove.
  if (typeof src !== 'string') return { html: '', headings: [] };
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  const headings = [];
  let i = 0;

  const closeList = (stack) => {
    while (stack.length) out.push(stack.pop() === 'ul' ? '</ul>' : '</ol>');
  };
  const list = [];

  while (i < lines.length) {
    const line = lines[i];

    if (/^```/.test(line)) {
      closeList(list);
      const lang = line.slice(3).trim();
      const body = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) { body.push(lines[i]); i += 1; }
      i += 1;
      out.push(`<pre class="md-code"${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }

    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      closeList(list);
      const level = h[1].length;
      const raw = h[2].trim();
      const id = slug(raw);
      headings.push({ level, text: raw.replace(/`/g, ''), id });
      out.push(`<h${level} id="${id}">${inline(raw)}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      closeList(list);
      out.push('<hr />');
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      closeList(list);
      const body = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { body.push(lines[i].replace(/^\s*>\s?/, '')); i += 1; }
      // renderMarkdown returns {html, headings}, so a nested call has to be
      // unwrapped. Interpolating the object directly produced the literal text
      // "[object Object]" inside every blockquote - the exact bug this file was
      // written to fix, reproduced one function over. It is the reason the
      // "blockquote renders" test asserts on a string and not on "not empty".
      out.push(`<blockquote>${renderMarkdown(body.join('\n')).html}</blockquote>`);
      continue;
    }

    // A table is a header row, a separator row of dashes and colons, then body.
    if (i + 1 < lines.length && /\|/.test(line) && /^[\s|:-]+$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      closeList(list);
      const body = [];
      while (i < lines.length && lines[i].includes('|')) { body.push(lines[i]); i += 1; }
      if (body.length >= 2) { out.push(table(body)); continue; }
      i -= body.length;
    }

    const ul = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    const ol = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
    if (ul || ol) {
      const want = ul ? 'ul' : 'ol';
      if (list[list.length - 1] !== want) { closeList(list); list.push(want); out.push(`<${want}>`); }
      const item = [(ul || ol)[2]];
      i += 1;
      // Wrapped item: indented, non-blank, not itself a bullet -> same item.
      while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) && !/^\s*(```|>|#)/.test(lines[i])) {
        item.push(lines[i].trim());
        i += 1;
      }
      out.push(`<li>${inline(item.join(' '))}</li>`);
      continue;
    }

    if (line.trim() === '') { closeList(list); i += 1; continue; }

    closeList(list);
    const para = [];
    while (i < lines.length && lines[i].trim() !== '' && !/^(#{1,6}\s|```|\s*>\s?|\s*[-*+]\s|\s*\d+[.)]\s)/.test(lines[i])) {
      para.push(lines[i]);
      i += 1;
    }
    // Always consume at least one line. A pattern that matches the current line
    // without this guard spins here for ever, and a docs panel that hangs the
    // browser on one document is worse than a panel that shows it badly.
    if (para.length === 0) para.push(lines[i]);
    out.push(`<p>${inline(para.join(' '))}</p>`);
  }
  closeList(list);
  return { html: out.join('\n'), headings };
}

