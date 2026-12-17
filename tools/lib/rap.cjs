// Reader for binarized Arma configs (config.bin, "\0raP").
// Tree shape shared with tools/lib/cfgtext.cjs:
//   class node: { kind: 'class', name, parent, entries: [node, ...] }
//   value:      { kind: 'value', name, value }             (string or number)
//   array:      { kind: 'array', name, value: [...], append }
//   extern:     { kind: 'extern', name }   delete: { kind: 'delete', name }
// Used by tools/compat_check.cjs for a mod's config.bin (or the output of CfgConvert).

function reader(buf) {
  let at = 0;
  const r = {
    seek(n) { at = n; },
    pos() { return at; },
    u8() { if (at >= buf.length) throw new Error('rap: truncated'); return buf[at++]; },
    u32() { const v = buf.readUInt32LE(at); at += 4; return v; },
    i32() { const v = buf.readInt32LE(at); at += 4; return v; },
    f32() { const v = buf.readFloatLE(at); at += 4; return v; },
    z() {
      let end = at;
      while (end < buf.length && buf[end] !== 0) end += 1;
      if (end >= buf.length) throw new Error('rap: unterminated string');
      const s = buf.toString('utf8', at, end);
      at = end + 1;
      return s;
    },
    // A compressed integer: 7 bits per byte, low bits first, the high bit set while more follow.
    cint() {
      let v = 0;
      let mul = 1;
      for (let i = 0; i < 5; i += 1) {
        const b = r.u8();
        v += (b & 0x7f) * mul;
        if (!(b & 0x80)) return v;
        mul *= 128;
      }
      throw new Error('rap: bad compressed integer');
    },
  };
  return r;
}

function isRap(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 16 && buf[0] === 0 && buf.toString('latin1', 1, 4) === 'raP';
}

function readArray(r, depth) {
  if (depth > 32) throw new Error('rap: array nesting too deep');
  const n = r.cint();
  if (n > 1000000) throw new Error('rap: array too long');
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const t = r.u8();
    if (t === 0 || t === 4) out.push(r.z());
    else if (t === 1) out.push(r.f32());
    else if (t === 2) out.push(r.i32());
    else if (t === 3) out.push(readArray(r, depth + 1));
    else throw new Error('rap: unknown array element type ' + t);
  }
  return out;
}

function readClass(r, name, offset, depth, seen) {
  if (depth > 64) throw new Error('rap: class nesting too deep');
  if (seen.has(offset)) throw new Error('rap: class body loop');
  seen.add(offset);
  r.seek(offset);
  const parent = r.z();
  const n = r.cint();
  const node = { kind: 'class', name, parent, entries: [] };
  const subs = [];
  for (let i = 0; i < n; i += 1) {
    const t = r.u8();
    if (t === 0) {
      const cn = r.z();
      const off = r.u32();
      const child = { kind: 'class', name: cn, parent: '', entries: [] };
      node.entries.push(child);
      subs.push([child, off]);
    } else if (t === 1) {
      const st = r.u8();
      const vn = r.z();
      let v;
      if (st === 0 || st === 4) v = r.z();
      else if (st === 1) v = r.f32();
      else if (st === 2) v = r.i32();
      else throw new Error('rap: unknown value type ' + st);
      node.entries.push({ kind: 'value', name: vn, value: v });
    } else if (t === 2) {
      const an = r.z();
      node.entries.push({ kind: 'array', name: an, value: readArray(r, 0), append: false });
    } else if (t === 3) {
      node.entries.push({ kind: 'extern', name: r.z() });
    } else if (t === 4) {
      node.entries.push({ kind: 'delete', name: r.z() });
    } else if (t === 5) {
      // `name[] += {...}`: a 4-byte field this reader does not need, then a normal array.
      r.u32();
      const an = r.z();
      node.entries.push({ kind: 'array', name: an, value: readArray(r, 0), append: true });
    } else {
      throw new Error('rap: unknown entry type ' + t + ' in class ' + name);
    }
  }
  for (const [child, off] of subs) {
    const filled = readClass(r, child.name, off, depth + 1, seen);
    child.parent = filled.parent;
    child.entries = filled.entries;
  }
  return node;
}

function parse(buf) {
  if (!isRap(buf)) throw new Error('rap: not a binarized config');
  const r = reader(buf);
  // The root class body starts right after the 16-byte header ("\0raP" and three 32-bit fields).
  return readClass(r, '', 16, 0, new Set());
}

exports.parse = parse;
exports.isRap = isRap;
