// Parser for text Arma configs (config.cpp, .hpp). Same tree shape as tools/lib/rap.cjs.
// The preprocessor is minimal: comments, #include (through a resolver), object-like and simple
// function-like #define, #ifdef/#ifndef/#else/#endif on defined names. Anything it cannot
// follow throws; callers report it rather than guess.
// Used by the compat tools (gen_compat, compat_check, compat_lint) and tools/lib/compat_sheet.cjs.

// Drops // and /* */ comments outside strings. A block comment leaves its newlines behind, so the
// line numbers in a parse error still match the file. A quote inside a string is doubled ("").
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '"') {
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === '"' && src[j + 1] === '"') { j += 2; continue; }
        if (src[j] === '"' || src[j] === '\n') break;
        j += 1;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i += 1;
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, '');
      i = stop;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function expandMacros(line, defs, depth) {
  if (depth > 16 || defs.size === 0) return line;
  let changed = false;
  const out = line.replace(/"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_]*/g, (tok, off) => {
    if (tok[0] === '"') return tok;
    const d = defs.get(tok);
    if (!d) return tok;
    if (d.params === null) { changed = true; return d.body; }
    return tok;
  });
  let res = out;
  // Function-like macros: NAME(args) with no nested parentheses inside the arguments.
  for (const [name, d] of defs) {
    if (d.params === null) continue;
    const re = new RegExp('\\b' + name + '\\s*\\(([^()]*)\\)', 'g');
    res = res.replace(re, (_m, args) => {
      changed = true;
      const vals = args.split(',').map((s) => s.trim());
      let body = d.body;
      d.params.forEach((p, k) => {
        // #p stringizes the argument, config style: an inner quote is doubled, not escaped.
        body = body.replace(new RegExp('#\\s*' + p + '\\b', 'g'), JSON.stringify(vals[k] || '').replace(/\\"/g, '""'));
        body = body.replace(new RegExp('\\b' + p + '\\b', 'g'), vals[k] || '');
      });
      return body.replace(/\s*##\s*/g, '');
    });
  }
  return changed ? expandMacros(res, defs, depth + 1) : res;
}

/** Preprocess `src`. `resolve(name, fromFile)` returns { text, file } or null. */
function preprocess(src, file, resolve, defs, depth) {
  defs = defs || new Map();
  depth = depth || 0;
  if (depth > 32) throw new Error('cfgtext: #include nesting too deep at ' + file);
  const lines = stripComments(src.replace(/\r\n?/g, '\n')).replace(/\\\n/g, ' ').split('\n');
  const out = [];
  const cond = [];
  const active = () => cond.every(Boolean);
  for (const raw of lines) {
    const t = raw.trim();
    if (t.startsWith('#')) {
      const m = /^#\s*(\w+)\s*(.*)$/.exec(t);
      if (!m) throw new Error('cfgtext: bad directive "' + t + '" in ' + file);
      const kw = m[1];
      const rest = m[2].trim();
      if (kw === 'ifdef') { cond.push(defs.has(rest)); continue; }
      if (kw === 'ifndef') { cond.push(!defs.has(rest)); continue; }
      if (kw === 'else') { if (!cond.length) throw new Error('cfgtext: #else without #if in ' + file); cond.push(!cond.pop()); continue; }
      if (kw === 'endif') { if (!cond.length) throw new Error('cfgtext: #endif without #if in ' + file); cond.pop(); continue; }
      if (!active()) continue;
      if (kw === 'define') {
        const dm = /^([A-Za-z_]\w*)(\(([^)]*)\))?\s*(.*)$/.exec(rest);
        if (!dm) throw new Error('cfgtext: bad #define in ' + file);
        defs.set(dm[1], { params: dm[2] ? dm[3].split(',').map((s) => s.trim()).filter(Boolean) : null, body: dm[4] });
        continue;
      }
      if (kw === 'undef') { defs.delete(rest); continue; }
      if (kw === 'include') {
        const im = /^["<]([^">]+)[">]$/.exec(rest);
        if (!im) throw new Error('cfgtext: bad #include in ' + file);
        const r = resolve ? resolve(im[1], file) : null;
        if (!r) throw new Error('cfgtext: cannot resolve #include "' + im[1] + '" from ' + file);
        out.push(preprocess(r.text, r.file, resolve, defs, depth + 1));
        continue;
      }
      throw new Error('cfgtext: unsupported directive #' + kw + ' in ' + file);
    }
    if (!active()) continue;
    out.push(expandMacros(raw, defs, 0));
  }
  if (cond.length) throw new Error('cfgtext: unterminated #if in ' + file);
  return out.join('\n');
}

function tokenize(text) {
  const toks = [];
  let i = 0;
  let line = 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\n') { line += 1; i += 1; continue; }
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === '"') {
      let j = i + 1;
      let s = '';
      for (;;) {
        if (j >= text.length) throw new Error('cfgtext: unterminated string at line ' + line);
        if (text[j] === '"' && text[j + 1] === '"') { s += '"'; j += 2; continue; }
        if (text[j] === '"') break;
        if (text[j] === '\n') line += 1;
        s += text[j];
        j += 1;
      }
      toks.push({ t: 'str', v: s, line });
      i = j + 1;
      continue;
    }
    if ('{}[];:=,+'.includes(c)) {
      if (c === '+' && text[i + 1] === '=') { toks.push({ t: '+=', line }); i += 2; continue; }
      toks.push({ t: c, line });
      i += 1;
      continue;
    }
    let j = i;
    while (j < text.length && !/[\s{}[\];:=,"]/.test(text[j])) j += 1;
    if (j === i) throw new Error('cfgtext: unexpected character "' + c + '" at line ' + line);
    toks.push({ t: 'word', v: text.slice(i, j), line });
    i = j;
  }
  return toks;
}

function scalar(word) {
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(word)) return Number(word);
  if (/^0x[0-9a-fA-F]+$/.test(word)) return parseInt(word, 16);
  return word;
}

function parse(text) {
  const toks = tokenize(text);
  let p = 0;
  const peek = () => toks[p];
  const want = (t) => {
    const k = toks[p];
    if (!k || k.t !== t) throw new Error('cfgtext: expected "' + t + '" at line ' + (k ? k.line : 'end') + (k ? ', got "' + (k.v || k.t) + '"' : ''));
    p += 1;
    return k;
  };
  function readArray() {
    want('{');
    const out = [];
    while (peek() && peek().t !== '}') {
      const k = peek();
      if (k.t === '{') out.push(readArray());
      else if (k.t === 'str') { out.push(k.v); p += 1; }
      else if (k.t === 'word') {
        let w = k.v;
        p += 1;
        // The engine takes unquoted text: words in a row are one element, joined with one space.
        while (peek() && peek().t === 'word') { w += ' ' + peek().v; p += 1; }
        out.push(scalar(w));
      } else throw new Error('cfgtext: bad array element at line ' + k.line);
      if (peek() && peek().t === ',') p += 1;
    }
    want('}');
    return out;
  }
  function readBody(node, top) {
    for (;;) {
      const k = peek();
      if (!k) { if (top) return; throw new Error('cfgtext: missing "}" for class ' + node.name); }
      if (k.t === '}') { if (top) throw new Error('cfgtext: extra "}" at line ' + k.line); return; }
      if (k.t === ';') { p += 1; continue; }
      if (k.t !== 'word') throw new Error('cfgtext: unexpected "' + (k.v || k.t) + '" at line ' + k.line);
      if (k.v === 'class') {
        p += 1;
        const name = want('word').v;
        if (peek() && peek().t === ';') { p += 1; node.entries.push({ kind: 'extern', name }); continue; }
        let parent = '';
        if (peek() && peek().t === ':') { p += 1; parent = want('word').v; }
        want('{');
        const child = { kind: 'class', name, parent, entries: [] };
        readBody(child, false);
        want('}');
        want(';');
        node.entries.push(child);
        continue;
      }
      if (k.v === 'delete') {
        p += 1;
        node.entries.push({ kind: 'delete', name: want('word').v });
        want(';');
        continue;
      }
      p += 1;
      const name = k.v;
      if (peek() && peek().t === '[') {
        want('[');
        want(']');
        let append = false;
        if (peek() && peek().t === '+=') { p += 1; append = true; } else want('=');
        node.entries.push({ kind: 'array', name, value: readArray(), append });
        want(';');
        continue;
      }
      want('=');
      const v = peek();
      if (!v) throw new Error('cfgtext: missing value for ' + name);
      let value;
      if (v.t === 'str') { value = v.v; p += 1; } else {
        let w = '';
        while (peek() && peek().t !== ';') {
          const q = peek();
          w += (w ? ' ' : '') + (q.v !== undefined ? q.v : q.t);
          p += 1;
        }
        value = scalar(w);
      }
      node.entries.push({ kind: 'value', name, value });
      want(';');
    }
  }
  const root = { kind: 'class', name: '', parent: '', entries: [] };
  readBody(root, true);
  return root;
}

function parseConfig(src, file, resolve) {
  return parse(preprocess(src, file || 'config.cpp', resolve));
}

exports.preprocess = preprocess;
exports.parse = parse;
exports.parseConfig = parseConfig;
