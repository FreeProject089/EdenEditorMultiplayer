'use strict';
// Minimal ustar writer + gzip. Windows tar cannot set the executable bit, this can.
const zlib = require('node:zlib');

function octal(n, width) { return n.toString(8).padStart(width - 1, '0') + '\0'; }

function header(name, size, mode, type, mtime) {
  const b = Buffer.alloc(512);
  let prefix = '';
  if (name.length > 100) { const i = name.lastIndexOf('/', 155); prefix = name.slice(0, i); name = name.slice(i + 1); }
  b.write(name, 0, 100, 'utf8');
  b.write(octal(mode, 8), 100);
  b.write(octal(0, 8), 108);
  b.write(octal(0, 8), 116);
  b.write(octal(size, 12), 124);
  b.write(octal(mtime, 12), 136);
  // ustar: the checksum field counts as eight spaces while the sum is taken, then gets the sum.
  b.write('        ', 148);
  b.write(type, 156);
  b.write('ustar\0', 257);
  b.write('00', 263);
  b.write('root', 265);
  b.write('root', 297);
  b.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const x of b) sum += x;
  b.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return b;
}

/** entries: [{ name, data?: Buffer, mode?: 0o644, dir?: true }] */
function tarGz(entries, mtime) {
  const t = mtime || Math.floor(Date.now() / 1000);
  const parts = [];
  for (const e of entries) {
    if (e.dir) { parts.push(header(e.name.replace(/\/?$/, '/'), 0, e.mode || 0o755, '5', t)); continue; }
    parts.push(header(e.name, e.data.length, e.mode || 0o644, '0', t));
    parts.push(e.data);
    const pad = (512 - (e.data.length % 512)) % 512;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(parts), { level: 9 });
}

module.exports = { tarGz };
