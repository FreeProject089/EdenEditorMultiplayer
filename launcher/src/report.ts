'use strict';
// "Report a problem": one zip with everything needed to understand a crash.
//
// The same bundle is built by the game extension (extension/eem_extension.cpp,
// `report.bundle`) when the user clicks the button in Eden, and by this module
// when the user clicks it in the app. The layout and the redaction rules are
// the same on purpose; tests/report.test.ts and extension/ext_selftest.py
// check both against the same fixtures.
//
// BUNDLE LAYOUT
//   README.txt                what this is, what to do with it
//   REDACTION.txt             what was masked, and how many times
//   summary.txt               when, where it was built from, OS, Arma build, versions
//   version.json              EEM versions
//   mods.txt                  mod list
//   settings.json             EEM settings (launcher-settings.json)
//   startup-checks.json       the app's start-up checks
//   launch-intents.log        history of launch orders (secrets already stripped)
//   crash-marker.txt          the session marker state
//   logs/arma/<name>          EVERY *.rpt / *.log / *.txt at the top level of %LOCALAPPDATA%\Arma 3
//                             (RPTs, BattlEye / launcher logs, netlog...), full
//   logs/arma/crash-dumps.txt names of .mdmp / .bidmp from the last 24 h
//   logs/eem/<name>           %LOCALAPPDATA%\EEM top level *.log / *.txt / *.json (install.log...)
//   logs/eem/intents|sessions|crash/<name>   launch intents, session records, crash markers
//   SKIPPED.txt               ONLY if something was left out: what, and why (size cap, unreadable)
//   logs/eem-extension.log    %TEMP%\EEM_traffic.log
//   logs/eem-launcher.log     launcher log (+ .1 rotation)
//   logs/eem-server.log.tail  last SERVER_TAIL_LINES lines
//   logs/launcher-crash/*.json   newest launcher crash records
//   dumps/*                   only with includeDumps (cannot be redacted)
//
// ORDER AND LIMITS. The Arma and EEM logs are taken newest first. Their total
// uncompressed size is capped at TOTAL_CAP_BYTES (512 MB); the first file that
// does not fit, and every older one, is listed in SKIPPED.txt instead. A single
// file is capped at MAX_FILE_BYTES (the end is kept).
//
// REDACTION (always on, text files only; see REDACT_RULES)
//   1. secret keys   token / password / passwd / passphrase / secret / ticket /
//                    authorization followed by : or =  -> value becomes ***
//   2. bearer        "Bearer <value>"                  -> ***
//   3. URL userinfo  scheme://user:pass@host           -> scheme://***@host
//   4. long hex      32 or more hex digits             -> <hex-masked>
//   5. user names    Users\<name> / Users/<name>       -> Users\%USER%
// Server URLs (host, port, path) are kept.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

/** Per file cap. A 128 MB RPT is a bug of its own; keep the END, say so. */
const MAX_FILE_BYTES = 128 * 1024 * 1024;
const SERVER_TAIL_LINES = 2000;
/** Total uncompressed bytes of the Arma + EEM log files in one bundle. */
let TOTAL_CAP_BYTES = 512 * 1024 * 1024;
const LOG_EXT = /\.(rpt|log|txt)$/i;
const EEM_EXT = /\.(log|txt|json)$/i;
const EEM_SUBDIRS = ['intents', 'sessions', 'crash'];
const DUMP_WINDOW_MS = 24 * 3600 * 1000;
const KEEP_REPORTS = 10;

const KEYS = 'token|password|passwd|passphrase|secret|ticket|authorization';
const RE_KV = new RegExp('(' + KEYS + ')(\\\\?["\']?)(\\s*[:=]\\s*)(\\\\?["\']?)(Bearer\\s+)?([^"\'\\s,&;}\\])\\\\]+)', 'gi');
const RE_BEARER = /\b(bearer\s+)([A-Za-z0-9._~+\/=-]{8,})/gi;
const RE_USERINFO = /(:\/\/)([^\/\s@"']+)@/g;
const RE_HEX = /[0-9a-fA-F]{32,}/g;
const RE_USERS = /(\bUsers)([\\\/]+)([^\\\/"'\s:*?<>|]+)/gi;
const QUICK = /token|password|passwd|passphrase|secret|ticket|authorization|bearer|users|:\/\/|[0-9a-f]{32}/i;

const REDACT_RULES = [
  ['secret-key', 'value after token / password / passwd / passphrase / secret / ticket / authorization'],
  ['bearer', 'value after "Bearer"'],
  ['url-userinfo', 'user:password@ part of a URL'],
  ['long-hex', 'runs of 32 or more hex digits (admin tokens, resume tokens, hashes)'],
  ['user-name', 'the account name in Users\\<name> paths']
];

type Counts = Record<string, number>;

/** Mask one text. Counts per rule are added to `counts`. `secrets` are literal values to mask anywhere. */
function redact(text: string, counts?: Counts, secrets?: string[]): string {
  const c: Counts = counts || {};
  const bump = (k: string): void => { c[k] = (c[k] || 0) + 1; };
  const lits = (secrets || []).filter((s) => typeof s === 'string' && s.length >= 6);
  const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    for (const s of lits) {
      if (l.includes(s)) { l = l.split(s).join('***'); bump('secret-key'); }
    }
    if (QUICK.test(l)) {
      l = l.replace(RE_KV, (_m: string, k: string, q1: string, sep: string, q2: string, b: string | undefined) => { bump('secret-key'); return k + q1 + sep + q2 + (b || '') + '***'; });
      l = l.replace(RE_BEARER, (_m: string, b: string) => { bump('bearer'); return b + '***'; });
      l = l.replace(RE_USERINFO, (_m: string, s: string, u: string) => (u.includes(':') ? (bump('url-userinfo'), s + '***@') : _m));
      l = l.replace(RE_HEX, () => { bump('long-hex'); return '<hex-masked>'; });
      l = l.replace(RE_USERS, (_m: string, u: string, sep: string) => { bump('user-name'); return u + sep + '%USER%'; });
    }
    lines[i] = l;
  }
  return lines.join('\n');
}

// ---- zip (deflate, no dependency) ------------------------------------------------
interface ZipEntry { name: string; crc: number; csize: number; usize: number; method: number; offset: number; dosTime: number; dosDate: number }

function dosStamp(d: Date): { t: number; d: number } {
  return { t: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), d: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

function zipWriter(file: string, when: Date) {
  const fd = fs.openSync(file, 'w');
  const entries: ZipEntry[] = [];
  let pos = 0;
  const write = (b: Buffer): void => { fs.writeSync(fd, b, 0, b.length, pos); pos += b.length; };
  const st = dosStamp(when);
  return {
    add(name: string, data: Buffer): void {
      const nm = Buffer.from(name, 'utf8');
      const comp = data.length > 64 ? zlib.deflateRawSync(data, { level: 6 }) : data;
      const method = comp === data ? 0 : 8;
      const crc = zlib.crc32(data) >>> 0;
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(method, 8);
      h.writeUInt16LE(st.t, 10); h.writeUInt16LE(st.d, 12); h.writeUInt32LE(crc, 14);
      h.writeUInt32LE(comp.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26); h.writeUInt16LE(0, 28);
      const offset = pos;
      write(h); write(nm); write(comp);
      entries.push({ name, crc, csize: comp.length, usize: data.length, method, offset, dosTime: st.t, dosDate: st.d });
    },
    finish(): void {
      const start = pos;
      for (const e of entries) {
        const nm = Buffer.from(e.name, 'utf8');
        const h = Buffer.alloc(46);
        h.writeUInt32LE(0x02014b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); h.writeUInt16LE(0x0800, 8); h.writeUInt16LE(e.method, 10);
        h.writeUInt16LE(e.dosTime, 12); h.writeUInt16LE(e.dosDate, 14); h.writeUInt32LE(e.crc, 16);
        h.writeUInt32LE(e.csize, 20); h.writeUInt32LE(e.usize, 24); h.writeUInt16LE(nm.length, 28);
        h.writeUInt32LE(e.offset, 42);
        write(h); write(nm);
      }
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
      end.writeUInt32LE(pos - start, 12); end.writeUInt32LE(start, 16);
      write(end);
      fs.closeSync(fd);
    }
  };
}

// ---- sources ---------------------------------------------------------------------
function readCapped(file: string): { buf: Buffer; truncated: boolean } | null {
  let st;
  try { st = fs.statSync(file); } catch (_) { return null; }
  if (!st.isFile()) return null;
  const span = Math.min(st.size, MAX_FILE_BYTES);
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(span);
      fs.readSync(fd, buf, 0, span, st.size - span);
      return { buf, truncated: st.size > span };
    } finally { fs.closeSync(fd); }
  } catch (_) { return null; }
}

function lastLines(buf: Buffer, n: number): string {
  const all = buf.toString('utf8').split(/\r?\n/);
  return all.slice(-n).join('\n');
}

function newest(dir: string, re: RegExp, limit: number): { p: string; name: string; mtime: number; size: number }[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((n: string) => re.test(n)); } catch (_) { return []; }
  const out: { p: string; name: string; mtime: number; size: number }[] = [];
  for (const n of names) {
    const p = path.join(dir, n);
    try { const s = fs.statSync(p); if (s.isFile()) out.push({ p, name: n, mtime: s.mtimeMs, size: s.size }); } catch (_) { /* raced */ }
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, limit);
}

/** Every regular file of `dir` (not recursive) whose name matches `re`, newest first. */
function listAll(dir: string, re: RegExp): { p: string; name: string; mtime: number; size: number }[] {
  return newest(dir, re, Number.MAX_SAFE_INTEGER);
}

function stamp(d: Date): string {
  const z = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

function reportsDir(localAppData?: string): string {
  const la = localAppData || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(la, 'EEM', 'reports');
}

interface BuildOpts {
  /** Where the zip goes. Default %LOCALAPPDATA%\EEM\reports. */
  outDir?: string;
  localAppData?: string;
  dataDir?: string;
  /** Folder holding the *.rpt and dumps. Default %LOCALAPPDATA%\Arma 3. */
  rptDir?: string;
  tempDir?: string;
  versionFile?: string;
  includeDumps?: boolean;
  now?: Date;
  source?: string;
  mods?: string[];
  startup?: unknown;
  armaBuild?: string;
}

interface BuildResult { ok: boolean; path: string; name: string; size: number; entries: { name: string; size: number; note?: string }[]; redactions: Counts; error?: string }

function build(o: BuildOpts): BuildResult {
  const now = o.now || new Date();
  const la = o.localAppData || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const outDir = o.outDir || reportsDir(la);
  const rptDir = o.rptDir || path.join(la, 'Arma 3');
  const tmp = o.tempDir || os.tmpdir();
  const counts: Counts = {};
  const secrets: string[] = [];
  for (const f of [path.join(la, 'EEM', 'local-server.token')]) {
    try { const s = String(fs.readFileSync(f, 'utf8')).trim(); if (s) secrets.push(s); } catch (_) { /* none */ }
  }
  const files: { name: string; size: number; note?: string }[] = [];
  const outPath0 = path.join(outDir, `EEM-report-${stamp(now)}.zip`);
  try { fs.mkdirSync(outDir, { recursive: true }); } catch (_) { /* reported below */ }
  // Entries go to the zip as they are made: 512 MB of logs must not sit in memory.
  let zw: ReturnType<typeof zipWriter>;
  try { zw = zipWriter(outPath0 + '.part', now); } catch (e) {
    return { ok: false, path: outPath0, name: path.basename(outPath0), size: 0, entries: [], redactions: counts, error: e instanceof Error ? e.message : String(e) };
  }
  const addRaw = (name: string, data: Buffer, note?: string): void => { zw.add(name, data); files.push({ name, size: data.length, note }); };
  const skipped: string[] = [];
  const done = new Set<string>();
  const key = (f: string): string => path.resolve(f).toLowerCase();
  let totalBytes = 0;
  const notes: string[] = [];
  const text = (name: string, s: string, note?: string): number => { const b = Buffer.from(redact(s, counts, secrets), 'utf8'); addRaw(name, b, note); return b.length; };
  const fromFile = (name: string, file: string, tailLines?: number): boolean => {
    const r = readCapped(file);
    if (!r) return false;
    done.add(key(file));
    let body = tailLines ? lastLines(r.buf, tailLines) : r.buf.toString('utf8');
    if (r.truncated) { body = `[EEM report: only the last ${MAX_FILE_BYTES} bytes were kept]\n` + body; notes.push(`${name}: truncated to the last ${MAX_FILE_BYTES} bytes`); }
    if (/^logs\/(arma|eem)\//.test(name) && !/crash-dumps\.txt$/.test(name)) totalBytes += text(name, body, r.truncated ? 'truncated' : undefined);
    else text(name, body, r.truncated ? 'truncated' : undefined);
    return true;
  };

  // Candidates: every Arma log and every EEM log, newest first (written after the fixed files).
  const eemDir = path.join(la, 'EEM');
  const cand: { p: string; name: string; mtime: number; size: number; zip: string }[] = [];
  const rpts = listAll(rptDir, /\.rpt$/i);
  for (const f of listAll(rptDir, LOG_EXT)) cand.push(Object.assign(f, { zip: 'logs/arma/' + f.name }));
  for (const f of listAll(eemDir, EEM_EXT)) {
    if (/^(crash-pending\.txt|local-server\.token|admin\.token)$/i.test(f.name)) continue;
    cand.push(Object.assign(f, { zip: 'logs/eem/' + f.name }));
  }
  for (const sub of EEM_SUBDIRS) {
    for (const f of listAll(path.join(eemDir, sub), EEM_EXT)) cand.push(Object.assign(f, { zip: 'logs/eem/' + sub + '/' + f.name }));
  }
  cand.sort((x, y) => y.mtime - x.mtime);
  const rptNames = rpts.map((r) => r.name);
  let armaBuild = o.armaBuild || '';
  if (rpts.length && !armaBuild) {
    const head = readCapped(rpts[0].p);
    const m = head ? /Version (\d+\.\d+\.\d+[\w.\-]*)/.exec(head.buf.subarray(0, 8192).toString('utf8')) : null;
    if (m) armaBuild = m[1];
  }
  // Dumps: names only, unless asked.
  const dumps = newest(rptDir, /\.(mdmp|bidmp)$/i, 50).filter((d) => now.getTime() - d.mtime <= DUMP_WINDOW_MS);
  text('logs/arma/crash-dumps.txt', dumps.length
    ? dumps.map((d) => `${d.name}\t${d.size} bytes\t${new Date(d.mtime).toISOString()}`).join('\n') + '\n' + (o.includeDumps ? '(included under dumps/)\n' : '(not included: tick "include crash dumps" to add them)\n')
    : 'no .mdmp / .bidmp in the last 24 h\n');
  if (o.includeDumps) {
    for (const d of dumps) {
      try { addRaw('dumps/' + d.name, fs.readFileSync(d.p), 'raw, not redacted'); } catch (_) { /* unreadable */ }
    }
  }

  fromFile('logs/eem-extension.log', path.join(tmp, 'EEM_traffic.log'));
  if (o.dataDir) {
    fromFile('logs/eem-launcher.log', path.join(o.dataDir, 'eem-launcher.log'));
    fromFile('logs/eem-launcher.log.1', path.join(o.dataDir, 'eem-launcher.log.1'));
    fromFile('logs/eem-server.log.tail', path.join(o.dataDir, 'eem-server.log'), SERVER_TAIL_LINES);
    fromFile('launch-intents.log', path.join(o.dataDir, 'launch-intents.log'));
    fromFile('settings.json', path.join(o.dataDir, 'launcher-settings.json'));
    for (const c of newest(path.join(o.dataDir, 'crash'), /\.json$/i, 5)) fromFile('logs/launcher-crash/' + c.name, c.p);
  }
  if (o.startup !== undefined) text('startup-checks.json', JSON.stringify(o.startup, null, 2));

  // The logs, newest first, under the total cap.
  const capMb = TOTAL_CAP_BYTES / 1048576;
  let capHit = false;
  for (const c of cand) {
    if (done.has(key(c.p))) continue;
    const row = `${c.zip}\t${c.size} bytes\t${new Date(c.mtime).toISOString()}\t`;
    if (capHit) { skipped.push(row + `older than the point where the ${capMb} MB total cap was reached`); continue; }
    if (totalBytes + Math.min(c.size, MAX_FILE_BYTES) > TOTAL_CAP_BYTES) {
      capHit = true;
      skipped.push(row + `does not fit in the ${capMb} MB total cap (${totalBytes} bytes already written)`);
      continue;
    }
    if (!fromFile(c.zip, c.p)) skipped.push(row + 'could not be read (locked or removed)');
  }

  // Versions, mods, OS.
  let ver = '{}';
  try { ver = fs.readFileSync(o.versionFile || path.join(__dirname, '..', '..', 'version.json'), 'utf8'); } catch (_) { /* not shipped */ }
  text('version.json', ver);
  text('mods.txt', (o.mods && o.mods.length ? o.mods.join('\n') : '(no mod list available)') + '\n');
  let marker = 'no pending crash marker\n';
  try { marker = fs.readFileSync(path.join(la, 'EEM', 'crash-pending.txt'), 'utf8'); } catch (_) { /* none */ }
  text('crash-marker.txt', marker);
  text('summary.txt', [
    'EEM problem report',
    'created: ' + now.toISOString(),
    'built by: ' + (o.source || 'app'),
    'os: ' + os.type() + ' ' + os.release() + ' ' + os.arch(),
    'arma build: ' + (armaBuild || 'unknown'),
    'node: ' + process.version,
    'rpt files (' + rptNames.length + '): ' + rptNames.join(', '),
    'log bytes written: ' + totalBytes + ' of ' + TOTAL_CAP_BYTES + (skipped.length ? ' (' + skipped.length + ' left out: see SKIPPED.txt)' : ''),
    'crash dumps (24 h): ' + dumps.length + (o.includeDumps ? ' (included)' : ' (listed by name only)'),
    ''
  ].join('\n'));
  text('README.txt', [
    'This archive was made by EEM "Report a problem".',
    'It holds every Arma 3 log (*.rpt, *.log, *.txt from %LOCALAPPDATA%\\Arma 3) and the EEM logs, newest first, up to ' + capMb + ' MB.',
    'If something was left out, SKIPPED.txt says what and why.',
    'Send the whole .zip to the person who asked for it (a GitHub issue, Discord).',
    'Nothing was uploaded: the file only exists on your disk.',
    'Secrets were masked before they were written here: see REDACTION.txt.',
    ''
  ].join('\n'));

  const red = [
    'EEM redaction report',
    '',
    'Always masked in every text file of this archive:',
    ...REDACT_RULES.map((r) => ` - ${r[0]}: ${r[1]}  (${counts[r[0]] || 0} replaced)`),
    'Kept on purpose: server URLs (host, port, path).',
    o.includeDumps ? 'WARNING: dumps/ holds raw crash dumps. They are NOT redacted and can contain memory (paths, names, tokens).' : 'Crash dumps are listed by name only; none are included.',
    'Applied to every .rpt / .log / .txt / .json file under logs/ and to the generated files.',
    ...notes,
    ''
  ].join('\n');
  if (skipped.length) addRaw('SKIPPED.txt', Buffer.from('EEM report: files left out of this archive (name, size, date, reason)\n\n' + skipped.join('\n') + '\n', 'utf8'));
  addRaw('REDACTION.txt', Buffer.from(red, 'utf8'));

  const name = path.basename(outPath0);
  const out = outPath0;
  try {
    zw.finish();
    fs.renameSync(out + '.part', out);
  } catch (e) {
    try { fs.unlinkSync(out + '.part'); } catch (_) { /* none */ }
    return { ok: false, path: out, name, size: 0, entries: [], redactions: counts, error: e instanceof Error ? e.message : String(e) };
  }
  // Keep the folder small: the newest KEEP_REPORTS only.
  for (const old of newest(outDir, /^EEM-report-.*\.zip$/, 1000).slice(KEEP_REPORTS)) { try { fs.unlinkSync(old.p); } catch (_) { /* in use */ } }
  return {
    ok: true, path: out, name, size: fs.statSync(out).size,
    entries: files.map((f) => ({ name: f.name, size: f.size, note: f.note })),
    redactions: counts
  };
}

/** A GitHub "new issue" link: title and environment summary ONLY. Logs never go in a URL. */
function issueUrl(repo: string, info: { version?: string; os?: string; arma?: string; reportName?: string }): string {
  const body = [
    '**What happened?**', '', '', '**Environment**',
    `- EEM: ${info.version || 'unknown'}`, `- OS: ${info.os || os.type() + ' ' + os.release()}`, `- Arma: ${info.arma || 'unknown'}`,
    '', info.reportName ? `I will attach ${info.reportName} (made by "Report a problem").` : 'I will attach the zip made by "Report a problem".'
  ].join('\n');
  return `${repo}/issues/new?title=${encodeURIComponent('[bug] ')}&body=${encodeURIComponent(body)}`;
}

const REPO_URL = 'https://github.com/FreeProject089/EdenEditorMultiplayer';
/** The project's Discord invite: the ONE place the app keeps it (the page never carries it; POST /api/discord/open
 *  opens it). An invalid value opens nothing and the page shows its "no Discord" modal instead. */
const DISCORD_URL = 'https://discord.gg/9nv24TgwMu';
const discordReady = (): boolean => /^https:\/\/discord\.(gg|com)\/[A-Za-z0-9/-]+$/.test(DISCORD_URL) && !/\/x+$/.test(DISCORD_URL);

/** Test hook: lower the total cap. */
function setTotalCap(n: number): void { TOTAL_CAP_BYTES = n; }

module.exports = { get TOTAL_CAP_BYTES() { return TOTAL_CAP_BYTES; }, setTotalCap, DISCORD_URL, REDACT_RULES, REPO_URL, build, discordReady, issueUrl, redact, reportsDir, stamp, zipWriter };
