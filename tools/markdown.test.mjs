// Pins the docs site's markdown renderer (tools/lib/markdown.mjs), above all that everything it emits is
// escaped: a doc is a file in the checkout, and whoever can write it can write script.
//   node --test tools/markdown.test.mjs      (tools/check.bat runs it)
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, slug, esc } from './lib/markdown.mjs';

test('headings become elements and are collected for the contents list', () => {
  const { html, headings } = renderMarkdown('# Title\n\n## Section Two\n\ntext');
  assert.match(html, /<h1 id="title">Title<\/h1>/);
  assert.match(html, /<h2 id="section-two">Section Two<\/h2>/);
  assert.deepEqual(headings.map((h) => h.level), [1, 2]);
  assert.deepEqual(headings.map((h) => h.id), ['title', 'section-two']);
});

test('HTML in the source is escaped, not rendered', () => {
  const { html } = renderMarkdown('Hello <script>alert(1)</script> and <b>bold</b>');
  assert.ok(!html.includes('<script>'), 'a script tag survived');
  assert.match(html, /&lt;script&gt;/);
  assert.ok(!html.includes('<b>bold</b>'), 'raw bold tag survived');
});

test('a javascript: href is refused', () => {
  const { html } = renderMarkdown('[click](javascript:alert(1))');
  assert.ok(!html.includes('javascript:'), 'a javascript: href survived');
  assert.match(html, /href="#"/);
});

test('http and mailto links are kept', () => {
  const { html } = renderMarkdown('[docs](https://example.org/a) and [mail](mailto:a@b.c)');
  assert.match(html, /href="https:\/\/example\.org\/a"/);
  assert.match(html, /href="mailto:a@b\.c"/);
});

test('code fences keep their contents verbatim', () => {
  const src = '```sqf\nif (a < b && c > d) then { hint "x" };\n```';
  const { html } = renderMarkdown(src);
  assert.match(html, /<pre class="md-code" data-lang="sqf"><code>/);
  assert.match(html, /if \(a &lt; b &amp;&amp; c &gt; d\)/);
});

test('markdown inside a code span stays literal', () => {
  // Code spans are extracted before the bold pass: SQF contains ** and _ that must survive.
  const { html } = renderMarkdown('use `if (x ** 2)` and `a_b` verbatim');
  assert.match(html, /<code>if \(x \*\* 2\)<\/code>/);
  assert.match(html, /<code>a_b<\/code>/);
});

test('lists nest and close', () => {
  const { html } = renderMarkdown('- one\n- two\n\n1. first\n2. second');
  // Whitespace-insensitive: pin behaviour, not the exact join between blocks.
  assert.match(html, /<ul>\s*<li>one<\/li>\s*<li>two<\/li>\s*<\/ul>/);
  assert.match(html, /<ol>\s*<li>first<\/li>\s*<li>second<\/li>\s*<\/ol>/);
  // An unclosed list would swallow everything after it, so the counts are checked.
  assert.equal((html.match(/<ul>/g) || []).length, (html.match(/<\/ul>/g) || []).length);
  assert.equal((html.match(/<ol>/g) || []).length, (html.match(/<\/ol>/g) || []).length);
});

test('tables render with a header row', () => {
  const src = '| Cle | Valeur |\n| --- | ---: |\n| a | 1 |\n| b | 2 |';
  const { html } = renderMarkdown(src);
  assert.match(html, /<th>Cle<\/th><th style="text-align:right">Valeur<\/th>/);
  assert.match(html, /<td style="text-align:right">1<\/td>/);
  assert.equal((html.match(/<tr>/g) || []).length, 3);
});

test('a table whose header row is empty renders no thead', () => {
  // The launcher showed an empty grey bar above such a table.
  const { html } = renderMarkdown('| | |\n| --- | --- |\n| Arma 3 | installe |\n| Node | 22 |');
  assert.ok(!html.includes('<thead>'), 'an empty header row became a grey bar');
  assert.equal((html.match(/<tr>/g) || []).length, 2);
  assert.match(html, /<td>Arma 3<\/td>/);
});

test('a table body row after a paragraph is not a table', () => {
  // The separator row is the only signal. Without it, a sentence containing a
  // pipe must stay a sentence.
  const { html } = renderMarkdown('use a | b in prose');
  assert.ok(!html.includes('<table>'), 'a table was invented out of prose');
});

test('paragraphs join their wrapped lines', () => {
  const { html } = renderMarkdown('one line\nsecond line\n\nnew paragraph');
  assert.match(html, /<p>one line second line<\/p>/);
  assert.match(html, /<p>new paragraph<\/p>/);
});

test('blockquotes and rules', () => {
  const { html } = renderMarkdown('> quoted **text**\n\n---\n');
  // Asserted on a real <strong>: a length check would pass "[object Object]".
  assert.ok(!html.includes('[object Object]'), 'a blockquote rendered the object itself');
  assert.match(html, /<blockquote>[\s\S]*<strong>text<\/strong>[\s\S]*<\/blockquote>/);
  assert.match(html, /<hr \/>/);
});

test('non-strings and empty input do not throw', () => {
  // The panel assigns whatever the fetch returned, so a null body must not be a
  // crash in the middle of a click handler.
  for (const v of [undefined, null, 0, {}, []]) {
    const r = renderMarkdown(v);
    assert.equal(typeof r.html, 'string');
  }
});

test('slug is stable and never empty', () => {
  assert.equal(slug('Section Two'), 'section-two');
  assert.equal(slug('`code` only'), 'code-only');
  assert.equal(slug('!!!'), 'section');
  assert.equal(slug('Réflexion réseau'), 'r-flexion-r-seau');
});

test('esc covers every character that has meaning', () => {
  assert.equal(esc(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
});

test('a document that is only front matter still renders', () => {
  const { html } = renderMarkdown('');
  assert.equal(html, '');
  const r2 = renderMarkdown('\n\n\n');
  assert.equal(r2.html, '');
});
