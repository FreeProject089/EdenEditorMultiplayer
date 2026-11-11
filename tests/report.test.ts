'use strict';
// "Report a problem" (launcher/src/report.ts): redaction and bundle contents.
//
// Redaction is checked against tests/report_redaction.fixtures.json, which the
// extension self-test (extension/ext_selftest.py) runs through the DLL too.
// The bundle is built from FAKE Arma reports carrying planted secrets, then
// READ BACK as a zip: a test that only checks the function returned is not a
// test that no token survived.
import type { Stats } from 'fs';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const rep = require('../launcher/src/report.ts');

/** Read every entry of a zip (central directory), inflating as needed. */
function unzip(file: string): Record<string, Buffer> {
  const st: Stats = fs.statSync(file);
  assert.ok(st.size > 22, 'zip is not empty');
  const b: Buffer = fs.readFileSync(file);
  let eocd = -1;
  for (let i = b.length - 22; i >= 0; i--) { if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  assert.ok(eocd >= 0, 'zip end record found');
  const n = b.readUInt16LE(eocd + 10);
  let p = b.readUInt32LE(eocd + 16);
  const out: Record<string, Buffer> = {};
  for (let i = 0; i < n; i++) {
    assert.strictEqual(b.readUInt32LE(p), 0x02014b50, 'central header');
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20);
    const nl = b.readUInt16LE(p + 28);
    const off = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nl).toString('utf8');
    const ln = b.readUInt16LE(off + 26), le = b.readUInt16LE(off + 28);
    const raw = b.subarray(off + 30 + ln + le, off + 30 + ln + le + csize);
    const data: Buffer = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
    assert.strictEqual(zlib.crc32(data) >>> 0, crc, 'crc of ' + name);
    out[name] = data;
    p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}

async function test(): Promise<string> {
  // ---- redaction: the shared fixtures ----
  const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'report_redaction.fixtures.json'), 'utf8')) as { cases: { in: string; out: string }[] };
  for (const c of fx.cases) assert.strictEqual(rep.redact(c.in), c.out, 'redact ' + JSON.stringify(c.in));

  // ---- bundle with fake reports ----
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eem-report-'));
  const la = path.join(root, 'AppData', 'Local');
  const rptDir = path.join(la, 'Arma 3');
  const data = path.join(root, 'data');
  const tmp = path.join(root, 'tmp');
  for (const d of [rptDir, data, tmp, path.join(la, 'EEM')]) fs.mkdirSync(d, { recursive: true });
  const ADMIN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const RESUME = 'feedfacefeedfacefeedfacefeedface';
  const PASS = 'hunter2-very-secret';
  const LOCALTOK = 'LocalOnlyTok3n_xyz';
  fs.writeFileSync(path.join(la, 'EEM', 'local-server.token'), LOCALTOK + '\n');
  const rpts: string[] = [];
  for (let i = 0; i < 5; i++) {
    const f = path.join(rptDir, 'arma3_x64_2026-10-2' + i + '_10-00-00.rpt');
    fs.writeFileSync(f, [
      ' 10:00:00 Arma 3 Version 2.20.152984 x64',
      ' 10:00:01 [EEM] connect ws://192.168.1.5:8090/ws adminToken=' + ADMIN,
      ' 10:00:02 {"kind":"session.join","resumeToken":"' + RESUME + '","password":"' + PASS + '"}',
      ' 10:00:03 Path C:\\Users\\Alice\\Documents\\Arma 3\\Missions\\x.Altis',
      ' 10:00:04 leaked ' + LOCALTOK + ' in a free sentence',
      ' 10:00:05 run ' + i
    ].join('\n'));
    const t = new Date(Date.now() - (5 - i) * 60000);
    fs.utimesSync(f, t, t);
    rpts.push(f);
  }
  // Other Arma logs (netlog, BattlEye, launcher) and the EEM folders.
  fs.writeFileSync(path.join(rptDir, 'acre2_plugin.log'), 'acre ' + LOCALTOK + '\n');
  fs.writeFileSync(path.join(rptDir, 'netlog.txt'), 'net C:\\Users\\Alice\\x\n');
  fs.writeFileSync(path.join(rptDir, 'ignored.bin'), 'BIN');
  fs.mkdirSync(path.join(rptDir, 'sub'), { recursive: true }); fs.writeFileSync(path.join(rptDir, 'sub', 'nested.log'), 'nested');
  const eem = path.join(la, 'EEM');
  fs.writeFileSync(path.join(eem, 'install.log'), 'install ok\n');
  fs.writeFileSync(path.join(eem, 'admin.token'), ADMIN);
  for (const sub of ['intents', 'sessions', 'crash']) fs.mkdirSync(path.join(eem, sub), { recursive: true });
  fs.writeFileSync(path.join(eem, 'intents', 'default.json'), JSON.stringify({ role: 'join', serverUrl: 'ws://10.0.0.2:8090', token: ADMIN }));
  fs.writeFileSync(path.join(eem, 'sessions', 's1.json'), JSON.stringify({ id: 's1', password: PASS }));
  fs.writeFileSync(path.join(eem, 'crash', 'c1.txt'), 'crash marker');
  fs.writeFileSync(path.join(eem, 'crash-pending.txt'), 'pid=1\n');
  const fresh = path.join(rptDir, 'crash_fresh.mdmp'); fs.writeFileSync(fresh, 'DUMPDATA-' + 'x'.repeat(2000));
  const stale = path.join(rptDir, 'crash_stale.bidmp'); fs.writeFileSync(stale, 'OLD');
  // Fixed clock: the report is built with `now` below, so file ages are set against
  // that same instant (a Date.now() based age made this test date-dependent).
  const NOW = new Date(2026, 9, 21, 14, 32, 0);
  const old = new Date(NOW.getTime() - 3 * 24 * 3600 * 1000); fs.utimesSync(stale, old, old);
  const recent = new Date(NOW.getTime() - 3600 * 1000); fs.utimesSync(fresh, recent, recent);
  fs.writeFileSync(path.join(tmp, 'EEM_traffic.log'), 'SEND {"adminToken":"' + ADMIN + '"}\nINFO connect ws://127.0.0.1:8090\n');
  fs.writeFileSync(path.join(data, 'eem-launcher.log'), '{"event":"x","adminToken":"' + ADMIN + '"}\n');
  const srvLines: string[] = [];
  for (let i = 0; i < 3000; i++) srvLines.push('line ' + i + (i === 2999 ? ' password=' + PASS : ''));
  fs.writeFileSync(path.join(data, 'eem-server.log'), srvLines.join('\n'));
  fs.writeFileSync(path.join(data, 'launch-intents.log'), '{"role":"join","serverUrl":"ws://10.0.0.2:8090"}\n');
  fs.writeFileSync(path.join(data, 'launcher-settings.json'), JSON.stringify({ adminToken: ADMIN, name: 'Alice' }));

  const outDir = path.join(la, 'EEM', 'reports');
  const base = { outDir, localAppData: la, dataDir: data, rptDir, tempDir: tmp };
  const r = rep.build(Object.assign({}, base, { versionFile: path.join(__dirname, '..', 'version.json'), mods: ['@EEM', '@CBA_A3'], startup: { phase: 'ready', steps: [] }, now: NOW }));
  assert.ok(r.ok, 'build ok: ' + r.error);
  assert.strictEqual(path.basename(r.path), 'EEM-report-20261021-143200.zip', 'name carries the date');
  const z = unzip(r.path);
  const names = Object.keys(z);
  const arma = names.filter((n) => n.startsWith('logs/arma/') && n.endsWith('.rpt'));
  assert.strictEqual(arma.length, 5, 'ALL the RPTs, got ' + arma.join(','));
  for (const n of ['logs/arma/acre2_plugin.log', 'logs/arma/netlog.txt', 'logs/eem/install.log', 'logs/eem/intents/default.json', 'logs/eem/sessions/s1.json', 'logs/eem/crash/c1.txt']) assert.ok(names.includes(n), 'bundle holds ' + n);
  assert.ok(!names.includes('logs/arma/ignored.bin') && !names.some((n) => n.includes('nested.log')), 'only *.rpt / *.log / *.txt at the top level');
  assert.ok(!names.some((n) => /token/i.test(n)), 'no token file');
  assert.ok(!names.includes('SKIPPED.txt'), 'nothing skipped, no SKIPPED.txt');
  for (const n of ['README.txt', 'REDACTION.txt', 'summary.txt', 'version.json', 'mods.txt', 'settings.json', 'startup-checks.json', 'launch-intents.log', 'logs/eem-extension.log', 'logs/eem-launcher.log', 'logs/eem-server.log.tail', 'logs/arma/crash-dumps.txt']) assert.ok(names.includes(n), 'bundle holds ' + n);
  assert.ok(!names.some((n) => n.startsWith('dumps/')), 'no dump unless asked');
  const dl = z['logs/arma/crash-dumps.txt'].toString('utf8');
  assert.ok(dl.includes('crash_fresh.mdmp') && !dl.includes('crash_stale'), 'only dumps of the last 24 h are listed, by name');
  assert.strictEqual(z['logs/eem-server.log.tail'].toString('utf8').split('\n').length, 2000, 'server log is a 2000-line tail');
  assert.ok(z['summary.txt'].toString('utf8').includes('2.20.152984'), 'the Arma build is read from the RPT');
  // Nothing secret survives, anywhere.
  for (const n of names) {
    const txt = z[n].toString('utf8');
    for (const s of [ADMIN, RESUME, PASS, LOCALTOK, 'Alice\\Documents']) assert.ok(!txt.includes(s), n + ' still holds ' + s.slice(0, 12));
  }
  const newestRpt = z['logs/arma/' + path.basename(rpts[4])].toString('utf8');
  assert.ok(newestRpt.includes('ws://192.168.1.5:8090/ws'), 'server URLs are kept');
  assert.ok(newestRpt.includes('Users\\%USER%\\Documents'), 'user names are replaced');
  const red = z['REDACTION.txt'].toString('utf8');
  assert.ok(/secret-key: .*\(\d+ replaced\)/.test(red) && /long-hex/.test(red) && /user-name/.test(red), 'REDACTION.txt says what was masked');
  // The total cap: a tiny cap leaves the OLDEST files out and says so.
  const prevCap = rep.TOTAL_CAP_BYTES;
  rep.setTotalCap(600);
  const rc = rep.build(Object.assign({}, base, { now: new Date(2026, 9, 21, 14, 32, 30) }));
  rep.setTotalCap(prevCap);
  const zc = unzip(rc.path);
  assert.ok(zc['SKIPPED.txt'], 'SKIPPED.txt is written when the cap is hit');
  const sk = zc['SKIPPED.txt'].toString('utf8');
  assert.ok(/total cap/.test(sk) && /arma3_x64_2026-10-20_/.test(sk), 'SKIPPED.txt lists the oldest RPT and the reason: ' + sk);
  assert.ok(!Object.keys(zc).some((n) => n.endsWith('2026-10-20_10-00-00.rpt')), 'the oldest RPT is left out');
  assert.ok(Object.keys(zc).includes('README.txt') && /SKIPPED/.test(zc['README.txt'].toString('utf8')), 'README mentions SKIPPED.txt');
  // With dumps: present, and flagged as raw.
  const r2 = rep.build(Object.assign({}, base, { includeDumps: true, now: new Date(2026, 9, 21, 14, 33, 0) }));
  const z2 = unzip(r2.path);
  assert.ok(z2['dumps/crash_fresh.mdmp'] && z2['dumps/crash_fresh.mdmp'].toString('utf8').startsWith('DUMPDATA-'), 'dumps are added on request');
  assert.ok(/NOT redacted/.test(z2['REDACTION.txt'].toString('utf8')), 'the bundle warns that dumps are raw');
  // Only the newest 10 zips are kept.
  for (let i = 0; i < 12; i++) rep.build(Object.assign({}, base, { now: new Date(2026, 9, 21, 15, i, 0) }));
  assert.strictEqual(fs.readdirSync(outDir).length, 10, 'the reports folder keeps 10 zips');

  // The issue link: title and environment only.
  const u = rep.issueUrl(rep.REPO_URL, { version: '0.4.1', arma: '2.20' });
  assert.ok(u.startsWith(rep.REPO_URL + '/issues/new?title='), 'issue link');
  assert.ok(!u.includes(ADMIN) && decodeURIComponent(u).includes('EEM: 0.4.1'), 'environment summary only');
  fs.rmSync(root, { recursive: true, force: true });
  return 'report: ' + fx.cases.length + ' redaction fixtures, bundle of fake logs read back as a zip (all RPTs + .log/.txt + EEM folders, 512 MB cap with SKIPPED.txt, dumps by name only, no secret survives, 10 zips kept), issue link without logs OK';
}

module.exports = { test };
