// Read-only PBO reader (the format tools/pack_pbo.py writes).
// Header entries: asciiz name, then packing, originalSize, reserved, timestamp, dataSize (uint32 LE).
// The first entry may be the "Vers" properties block (asciiz key/value pairs, empty key ends it).
// An entry with packing 0x43707273 ("Cprs") is LZSS-compressed: listed, but its data is not decoded.

const fs = require('node:fs');

const PACK_PROPS = 0x56657273;
const PACK_LZSS = 0x43707273;

function readZ(buf, at) {
  let end = at;
  while (end < buf.length && buf[end] !== 0) end += 1;
  if (end >= buf.length) throw new Error('pbo: unterminated string at ' + at);
  return [buf.toString('latin1', at, end), end + 1];
}

function parse(buf) {
  if (!Buffer.isBuffer(buf)) throw new Error('pbo: expected a Buffer');
  const props = {};
  const entries = [];
  let at = 0;
  let first = true;
  for (;;) {
    if (at + 21 > buf.length) throw new Error('pbo: truncated header');
    const r = readZ(buf, at);
    const name = r[0];
    at = r[1];
    const packing = buf.readUInt32LE(at);
    const originalSize = buf.readUInt32LE(at + 4);
    const dataSize = buf.readUInt32LE(at + 16);
    at += 20;
    if (first && name === '' && packing === PACK_PROPS) {
      first = false;
      for (;;) {
        const k = readZ(buf, at);
        at = k[1];
        if (k[0] === '') break;
        const v = readZ(buf, at);
        at = v[1];
        props[k[0]] = v[0];
      }
      continue;
    }
    first = false;
    if (name === '') break;
    entries.push({ name: name.replace(/\\/g, '/'), packing, originalSize, dataSize, offset: 0 });
    if (entries.length > 200000) throw new Error('pbo: too many entries');
  }
  let off = at;
  for (const e of entries) {
    e.offset = off;
    off += e.dataSize;
    if (off > buf.length) throw new Error('pbo: entry ' + e.name + ' runs past the end of the file');
  }
  return { props, entries, buf };
}

function open(file) {
  return parse(fs.readFileSync(file));
}

/** Data of one entry, or null when it is compressed (unsupported). */
function data(pbo, entry) {
  if (entry.packing === PACK_LZSS) return null;
  return pbo.buf.subarray(entry.offset, entry.offset + entry.dataSize);
}

function find(pbo, name) {
  const want = name.toLowerCase().replace(/\\/g, '/');
  return pbo.entries.find((e) => e.name.toLowerCase() === want) || null;
}

exports.parse = parse;
exports.open = open;
exports.data = data;
exports.find = find;
exports.PACK_LZSS = PACK_LZSS;
