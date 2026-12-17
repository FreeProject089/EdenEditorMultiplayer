'use strict';
// Zero-dependency PE reader for the icon resources, plus the icon replacement (Windows only).
//   listIcons(file) -> { groups: [{ id, entries: [{w,h,bits,iconId,bytes}] }], icons: count }
//   setIcon(exe, ico) replaces RT_GROUP_ICON/RT_ICON through the Win32 UpdateResource API
//   (PowerShell + P/Invoke, nothing to download). Run it BEFORE postject injects the SEA blob.
//   node tools/lib/peicons.cjs <file.exe>   prints the icon table (what tools/verify_release.cjs checks)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function listIcons(file) {
  const b = fs.readFileSync(file);
  const pe = b.readUInt32LE(0x3c);
  if (b.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file');
  const nsec = b.readUInt16LE(pe + 6), optSize = b.readUInt16LE(pe + 20), opt = pe + 24;
  const magic = b.readUInt16LE(opt);
  const dd = opt + (magic === 0x20b ? 112 : 96);
  const rva = b.readUInt32LE(dd + 16);
  if (!rva) return { groups: [], icons: 0 };
  const secs = [];
  for (let i = 0; i < nsec; i++) { const s = opt + optSize + i * 40; secs.push({ va: b.readUInt32LE(s + 12), vs: b.readUInt32LE(s + 8), raw: b.readUInt32LE(s + 20) }); }
  const off = (r) => { const s = secs.find((x) => r >= x.va && r < x.va + Math.max(x.vs, 1)); if (!s) throw new Error('bad rva'); return s.raw + r - s.va; };
  const base = off(rva);
  const dir = (o) => { const n = b.readUInt16LE(o + 12) + b.readUInt16LE(o + 14); const out = []; for (let i = 0; i < n; i++) { const id = b.readUInt32LE(o + 16 + i * 8), v = b.readUInt32LE(o + 20 + i * 8); out.push({ id, sub: !!(v & 0x80000000), off: v & 0x7fffffff }); } return out; };
  const leaves = (type) => { const t = dir(base).find((e) => e.id === type); if (!t) return []; const r = []; for (const n of dir(base + t.off)) { for (const l of dir(base + n.off)) { const de = base + l.off; r.push({ id: n.id, data: b.subarray(off(b.readUInt32LE(de)), off(b.readUInt32LE(de)) + b.readUInt32LE(de + 4)) }); } } return r; };
  const icons = new Map(leaves(3).map((l) => [l.id, l.data.length]));
  const groups = leaves(14).map((g) => {
    const n = g.data.readUInt16LE(4), entries = [];
    for (let i = 0; i < n; i++) { const e = 6 + i * 14; entries.push({ w: g.data[e] || 256, h: g.data[e + 1] || 256, bits: g.data.readUInt16LE(e + 6), iconId: g.data.readUInt16LE(e + 12), bytes: icons.get(g.data.readUInt16LE(e + 12)) || 0 }); }
    return { id: g.id, entries };
  });
  return { groups, icons: icons.size };
}

const PS = `
param([string]$Exe, [string]$IcoPath)
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public static class R {
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern IntPtr BeginUpdateResource(string f, bool del);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool UpdateResource(IntPtr h, IntPtr type, IntPtr name, ushort lang, byte[] data, uint cb);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool EndUpdateResource(IntPtr h, bool discard);
}
"@
$ico = [IO.File]::ReadAllBytes($IcoPath)
$n = [BitConverter]::ToUInt16($ico, 4)
$grp = New-Object System.Collections.Generic.List[byte]
$grp.AddRange([byte[]]@(0,0,1,0)); $grp.AddRange([BitConverter]::GetBytes([uint16]$n))
$h = [R]::BeginUpdateResource($Exe, $false)
if ($h -eq [IntPtr]::Zero) { throw "BeginUpdateResource failed" }
for ($i = 0; $i -lt $n; $i++) {
  $e = 6 + 16 * $i
  $size = [BitConverter]::ToUInt32($ico, $e + 8); $off = [BitConverter]::ToUInt32($ico, $e + 12)
  $data = New-Object byte[] $size; [Array]::Copy($ico, $off, $data, 0, $size)
  $id = $i + 1
  if (-not [R]::UpdateResource($h, [IntPtr]3, [IntPtr]$id, 1033, $data, [uint32]$size)) { throw "UpdateResource RT_ICON $id failed" }
  $grp.AddRange([byte[]]$ico[$e..($e + 7)]); $grp.AddRange([BitConverter]::GetBytes([uint32]$size)); $grp.AddRange([BitConverter]::GetBytes([uint16]$id))
}
$g = $grp.ToArray()
if (-not [R]::UpdateResource($h, [IntPtr]14, [IntPtr]1, 1033, $g, [uint32]$g.Length)) { throw "UpdateResource RT_GROUP_ICON failed" }
if (-not [R]::EndUpdateResource($h, $false)) { throw "EndUpdateResource failed" }
`;

function setIcon(exe, ico) {
  if (process.platform !== 'win32') throw new Error('setIcon needs Windows');
  const f = path.join(os.tmpdir(), 'eem-seticon-' + process.pid + '.ps1');
  fs.writeFileSync(f, PS);
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f, exe, ico], { encoding: 'utf8' });
  fs.rmSync(f, { force: true });
  if (r.status !== 0) throw new Error('setIcon failed: ' + r.stdout + r.stderr);
}

module.exports = { listIcons, setIcon };
if (require.main === module) console.log(JSON.stringify(listIcons(process.argv[2]), null, 1));
