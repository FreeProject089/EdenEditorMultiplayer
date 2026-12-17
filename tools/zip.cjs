'use strict';
// Minimal zip writer/reader, zero dependencies (node:zlib only). Used by
// tools/release.cjs, release_all.cjs, release_verify.cjs and verify_release.cjs so a
// release builds the same way on Windows, Linux and CI without needing a zip binary.
// No zip64: sizes and offsets are 32-bit and the entry count 16-bit, so one zip stays
// under 4 GB and 65535 files.
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');

function dosTime(d) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

/** entries: [{ name: 'a/b.txt', data: Buffer, mode?, level? }]. Names use forward slashes. mode is the
 *  unix permission bits, kept in the external attributes; level is the deflate level (default 9). An entry
 *  that deflate does not shrink is stored. Returns a Buffer. */
exports.writeZip = function (entries, when) {
  const { time, date } = dosTime(when || new Date());
  const parts = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const raw = e.data;
    const comp = zlib.deflateRawSync(raw, { level: e.level || 9 });
    const useDeflate = comp.length < raw.length;
    const body = useDeflate ? comp : raw;
    const crc = zlib.crc32(raw) >>> 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(useDeflate ? 8 : 0, 8); lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(e.mode ? (3 << 8) | 20 : 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(useDeflate ? 8 : 0, 10); ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28); if (e.mode) ch.writeUInt32LE(((0o100000 | e.mode) << 16) >>> 0, 38); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat(parts.concat([cd, end]));
};

/** Returns [{ name, size, csize, mode, method, data() }]; data() inflates and checks the CRC. mode is null unless
 *  the entry was written with unix attributes (host 3). method is 0 (stored) or 8 (deflated) in what writeZip makes. */
exports.readZip = function (buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 70000; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip: no end-of-central-directory');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const host = buf.readUInt16LE(p + 4) >> 8, mode = host === 3 ? (buf.readUInt32LE(p + 38) >>> 16) & 0o7777 : null;
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    out.push({
      name, size, csize, mode, method,
      data() {
        const lnl = buf.readUInt16LE(lho + 26), lxl = buf.readUInt16LE(lho + 28);
        const start = lho + 30 + lnl + lxl;
        const body = buf.subarray(start, start + csize);
        const raw = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
        if ((zlib.crc32(raw) >>> 0) !== crc) throw new Error('crc mismatch: ' + name);
        return raw;
      }
    });
    p += 46 + nl + xl + cl;
  }
  return out;
};

/** Every file under dir as zip entries named prefix + relative path, sorted. */
exports.collect = function (dir, prefix) {
  const out = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else out.push({ name: prefix + path.relative(dir, f).split(path.sep).join('/'), data: fs.readFileSync(f) });
    }
  })(dir);
  return out;
};
