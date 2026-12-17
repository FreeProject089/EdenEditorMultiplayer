'use strict';
// Triage of an EEM problem report zip (docs/dev/diagnostics.md, "Reading a report").
//
//   node tools/report_read.cjs <EEM-report-*.zip>            the triage summary
//   node tools/report_read.cjs <zip> --json                   the same, as JSON
//   node tools/report_read.cjs --redact <zip> [--planted <tree.json>]
//                                                             privacy check: exit 1 when a secret survived
//
// Reads both layouts: schema eem-report/2 (manifest.json, eem/*.json, trimmed RPTs) and the older
// one (summary.txt, logs/arma/*.rpt). No dependency: the zip is read with node:zlib.
//
// The privacy check is independent of the builders' scrub code on purpose: it looks for what a
// leak looks like (a user folder that is not %USER%, an address that is not a class, a 17-digit
// Steam id, a key=value secret, a long hex run, a tunnel name, a join code) and for the literal
// values of a planted test tree. Raw crash dumps (dumps/) are listed, not scanned: the user chose them.
// tests/report_bundle.test.ts requires the exports below.
const fs = require('node:fs');
const zlib = require('node:zlib');

// A small zip reader of its own (stored and deflate only), so this file stands alone.
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip (no end of central directory)');
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory entry');
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28); const xl = buf.readUInt16LE(p + 30); const cl = buf.readUInt16LE(p + 32);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    const lnl = buf.readUInt16LE(off + 26); const lxl = buf.readUInt16LE(off + 28);
    const data = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    if (!name.endsWith('/')) out.set(name.replace(/\\/g, '/'), method === 8 ? zlib.inflateRawSync(data) : Buffer.from(data));
    p += 46 + nl + xl + cl;
  }
  return out;
}

// Structured log lines.
const LEVELS = ['error', 'warn', 'info', 'debug', 'perf'];
// [EEM] <level> <component> <message words> key=value ...  (values with spaces are "quoted")
const RE_LINE = /^\s*(\d{1,2}:\d\d:\d\d)?(?:\.\d+)?\s*\[EEM\] (error|warn|info|debug|perf) ([A-Za-z][\w-]*) (.*)$/;
function parseLine(l) {
  const m = RE_LINE.exec(l);
  if (!m) return null;
  const words = []; const kv = {};
  const re = /([A-Za-z_][\w.]*)=("(?:[^"])*"|\S*)|(\S+)/g;
  let t;
  while ((t = re.exec(m[4]))) {
    if (t[1]) kv[t[1]] = t[2].startsWith('"') ? t[2].slice(1, -1) : t[2];
    else if (!Object.keys(kv).length) words.push(t[3]);
  }
  return { time: m[1] || '', level: m[2], comp: m[3], msg: words.join(' '), kv };
}
const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };

function text(files, name) { const b = files.get(name); return b ? b.toString('utf8') : ''; }
function json(files, name) { try { return JSON.parse(text(files, name)); } catch (_) { return null; } }

function bump(map, k, n) { map.set(k, (map.get(k) || 0) + (n || 1)); }
function top(map, n) { return [...map.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n); }

// Triage: one summary object out of whatever the zip holds.
function triage(files) {
  const t = { layout: 'unknown', env: {}, errors: [], engine: [], frames: [], steps: [], refusals: [], queues: {}, transport: [], drops: [], missingMods: [], unsynced: [], skipped: [], options: {}, notes: [] };
  const man = json(files, 'manifest.json');
  if (man && man.schema) {
    t.layout = man.schema;
    t.env = { builtBy: man.builtBy, created: man.createdUtc + ' (' + man.tz + ')', eem: man.eem || {}, game: man.game || {}, os: man.os || {}, language: man.language || '' };
    t.options = man.options || {};
    t.skipped = (man.skipped || []).map((s) => s.path + ' (' + s.note + ')');
    if (!man.eden) t.notes.push('built without the game running: no eem/*.json (error ring, counters, perf)');
  } else if (files.has('summary.txt')) {
    t.layout = 'eem-report/1';
    const s = text(files, 'summary.txt');
    for (const l of s.split(/\r?\n/)) { const i = l.indexOf(': '); if (i > 0) t.env[l.slice(0, i)] = l.slice(i + 2); }
    const v = json(files, 'version.json'); if (v) t.env.versions = v;
    const st = json(files, 'settings.json');
    if (st && st.unsynced) t.unsynced.push('settings.json unsynced=' + st.unsynced);
    t.notes.push('old layout (before 0.7): no error ring, counters or perf; every RPT is complete');
  }
  // eem/*.json from the game
  const errs = json(files, 'eem/errors.json');
  const errMap = new Map();
  if (Array.isArray(errs)) for (const e of errs) bump(errMap, `${e.level} ${e.comp} ${e.msg}`, num(e.count) || 1);
  const cnt = json(files, 'eem/counters.json') || {};
  const refMap = new Map(); const dropMap = new Map(); const trMap = new Map();
  for (const [k, v] of Object.entries(cnt)) {
    if (k.startsWith('refuse.')) bump(refMap, k.slice(7), num(v));
    else if (k.startsWith('transport.')) bump(trMap, k.slice(10), num(v));
    else if (/^(queue\.overflow|ext\.fail|ext\.timeout|op\.fail)\./.test(k)) bump(dropMap, k, num(v));
  }
  const perf = json(files, 'eem/perf.json') || {};
  const windows = Array.isArray(perf.windows) ? perf.windows.slice() : [];
  const series = perf.capture && Array.isArray(perf.capture.rows) ? perf.capture.rows : [];
  const unsy = json(files, 'eem/unsynced.json');
  if (unsy && typeof unsy === 'object') for (const [k, v] of Object.entries(unsy.byReason || unsy)) if (typeof v === 'number') t.unsynced.push(`${k}: ${v}`);
  const state = json(files, 'eem/state.json');
  if (state) {
    t.env.session = { role: state.role, connected: state.connected, joined: state.joined, branch: state.branch, revision: state.revision, entities: state.entities, members: state.members };
    if (Array.isArray(state.missingMods)) t.missingMods.push(...state.missingMods);
  }
  const mods = json(files, 'eem/mods.json');
  if (Array.isArray(mods)) t.env.mods = mods.length + ' loaded, ' + mods.filter((m) => m.eemAddon).length + ' with an EEM addon';

  // RPT lines (both layouts)
  const rptNames = [...files.keys()].filter((n) => /^logs\/(rpt|arma)\/.*\.rpt$/i.test(n)).sort();
  const engMap = new Map();
  let legacyFrames = 0;
  const legacy = new Map();
  for (const n of rptNames) {
    const lines = text(files, n).split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.includes('Error in expression')) {
        let file = '?';
        for (let j = i; j < Math.min(lines.length, i + 40); j++) { const m = /File (.+?)(?:\.\.\.)?, line (\d+)/.exec(lines[j]); if (m) { file = m[1].replace(/ \[.*\]$/, '') + ':' + m[2]; break; } }
        bump(engMap, file);
        continue;
      }
      const p = parseLine(l);
      if (p) {
        if (p.level === 'error' || p.level === 'warn') { if (!errs) bump(errMap, `${p.level} ${p.comp} ${p.msg}`); }
        if (p.level === 'perf' && p.comp === 'pump' && p.msg === 'window' && !perf.windows) windows.push(p.kv);
        if (p.comp === 'server' && (p.msg === 'refused' || p.msg === 'join-refused') && !Object.keys(cnt).length) bump(refMap, p.kv.err || p.kv.code || '?');
        if (p.comp === 'transport' && !Object.keys(cnt).length) bump(trMap, p.msg.split(' ')[0]);
        if (p.comp === 'log' && p.msg === 'repeated') bump(errMap, `(repeated) ${p.kv.key}`, num(p.kv.n));
        continue;
      }
      // Lines of builds before the logger (0.6 and older).
      let m;
      if ((m = /\[EEM\] server error: (\S+)/.exec(l))) bump(refMap, m[1]);
      else if ((m = /\[EEM\] socket (up|down|stopped)/.exec(l))) bump(trMap, m[1]);
      else if ((m = /\[EEM-PERF\] (\w+) n=(\d+) avgMs=([\d.]+) maxMs=([\d.]+)/.exec(l))) {
        legacyFrames++;
        const r = legacy.get(m[1]) || { n: 0, sum: 0, max: 0 };
        r.n += num(m[2]); r.sum += num(m[2]) * num(m[3]); r.max = Math.max(r.max, num(m[4]));
        legacy.set(m[1], r);
      }
      else if ((m = /\[EEM\] ([A-Za-z][\w]*)[: ].*\b(failed|refused|error|cannot|could not|not loaded)\b/i.exec(l))) bump(errMap, `legacy ${m[1]}: ${m[2].toLowerCase()}`);
    }
  }
  for (const [k, r] of legacy) t.steps.push({ step: k + ' (EEM-PERF, ' + r.n + ' calls)', avgMs: Math.round((r.sum / Math.max(1, r.n)) * 10) / 10, maxMs: r.max });
  if (legacyFrames) t.notes.push('perf from [EEM-PERF] lines only (capture/apply batches, not frames)');
  // extension log: drops and reconnects
  const ext = text(files, 'logs/extension.log') + '\n' + text(files, 'logs/eem-extension.log');
  for (const l of ext.split(/\r?\n/)) {
    let m;
    if ((m = /\b(DROP|WARN|ERROR) (.{0,60})/.exec(l)) && /drop|full|stale/i.test(l)) bump(dropMap, 'extension: ' + m[2].replace(/\d+/g, 'N').replace(/kind=\S+/, 'kind=*').slice(0, 50));
    if (/disconnected, retry|tcp connect failed|handshake failed|wss connect failed/.test(l)) bump(trMap, 'extension: ' + /disconnected, retry|tcp connect failed|handshake failed|wss connect failed/.exec(l)[0]);
  }
  t.errors = top(errMap, 12).map(([k, v]) => ({ what: k, count: v }));
  t.engine = top(engMap, 8).map(([k, v]) => ({ file: k, count: v }));
  t.refusals = top(refMap, 10).map(([k, v]) => ({ code: k, count: v }));
  t.transport = top(trMap, 10).map(([k, v]) => ({ event: k, count: v }));
  t.drops = top(dropMap, 10).map(([k, v]) => ({ what: k, count: v }));
  // frames: worst windows and worst capture seconds
  const w = windows.map((x) => ({ at: x.at || x.t || '', maxMs: num(x.maxMs), avgMs: num(x.avgMs), worst: x.worst || '?', over16: num(x.over16), over8: num(x.over8), fps: num(x.fps), fpsMin: num(x.fpsMin), qApply: num(x.qApply), qIn: num(x.qIn), qOut: num(x.qOut) }));
  t.frames = w.slice().sort((a, b) => b.maxMs - a.maxMs).slice(0, 5);
  if (series.length) {
    const worst = series.slice().sort((a, b) => num(b.maxMs) - num(a.maxMs)).slice(0, 5);
    for (const s of worst) t.frames.push({ at: 'capture +' + s.t + ' s', maxMs: num(s.maxMs), avgMs: num(s.avgMs), worst: s.worst || '?', over16: num(s.over16), over8: num(s.over8), fps: num(s.fps), fpsMin: num(s.fpsMin), qApply: num(s.qApply), qIn: num(s.qIn), qOut: num(s.qOut) });
  }
  t.frames.sort((a, b) => b.maxMs - a.maxMs);
  t.frames = t.frames.slice(0, 8);
  if (perf.steps && typeof perf.steps === 'object') for (const [k, v] of Object.entries(perf.steps)) t.steps.push({ step: k, avgMs: num(v.avgMs), maxMs: num(v.maxMs) });
  t.steps.sort((a, b) => b.maxMs - a.maxMs);
  t.steps = t.steps.slice(0, 8);
  for (const q of ['qApply', 'qIn', 'qOut']) t.queues[q] = Math.max(0, ...w.map((x) => x[q]), ...series.map((x) => num(x[q])));
  if (w.length) {
    const eemFrames = w.reduce((a, x) => a + x.over16, 0);
    const lowFps = w.filter((x) => x.fpsMin > 0 && x.fpsMin < 20).length;
    t.notes.push(`frames over 16 ms caused by EEM work: ${eemFrames} in ${w.length} minute(s); minutes with fpsMin < 20: ${lowFps}` + (lowFps && !eemFrames ? ' -> the drops are NOT EEM\'s pump (look at mods, terrain, Eden itself)' : ''));
  }
  return t;
}

function print(t, out) {
  const say = (s) => out.push(s);
  say(`EEM report (${t.layout})`);
  const e = t.env;
  if (e.eem) say(`  EEM ${Object.entries(e.eem).map(([k, v]) => k + '=' + v).join(' ')}`);
  if (e.game) say(`  game ${Object.entries(e.game).map(([k, v]) => k + '=' + v).join(' ')}   os ${Object.values(e.os || {}).join(' ')}   lang ${e.language || '?'}`);
  if (t.layout !== 'eem-report/1') for (const k of ['created', 'builtBy', 'mods']) if (e[k]) say(`  ${k}: ${e[k]}`);
  if (e.session) say(`  session: ${Object.entries(e.session).filter(([, v]) => v !== undefined).map(([k, v]) => k + '=' + v).join(' ')}`);
  if (t.layout === 'eem-report/1') for (const k of ['created', 'built by', 'os', 'arma build']) if (e[k]) say(`  ${k}: ${e[k]}`);
  if (Object.keys(t.options).length) say(`  options: ${Object.entries(t.options).map(([k, v]) => k + '=' + v).join(' ')}`);
  const sec = (title, rows, fmt) => { say(''); say(title + (rows.length ? '' : ': none')); for (const r of rows) say('  ' + fmt(r)); };
  sec('Top EEM errors and warnings', t.errors, (r) => `${String(r.count).padStart(5)}  ${r.what}`);
  sec('Engine script errors (file:line)', t.engine, (r) => `${String(r.count).padStart(5)}  ${r.file}`);
  sec('Worst frames (EEM work per frame)', t.frames, (r) => `${r.at || '-'}  max ${r.maxMs} ms (step ${r.worst})  avg ${r.avgMs} ms  >8ms ${r.over8}  >16ms ${r.over16}  fps ${r.fps}/${r.fpsMin} min`);
  sec('Slowest steps', t.steps, (r) => `${r.step}: max ${r.maxMs} ms, avg ${r.avgMs} ms`);
  say(''); say(`Queue peaks: apply ${t.queues.qApply || 0}, inbox ${t.queues.qIn || 0}, outbox ${t.queues.qOut || 0}`);
  sec('Server refusals', t.refusals, (r) => `${String(r.count).padStart(5)}  ${r.code}`);
  sec('Transport (connect, drop, reconnect)', t.transport, (r) => `${String(r.count).padStart(5)}  ${r.event}`);
  sec('Drops, overflows, extension failures', t.drops, (r) => `${String(r.count).padStart(5)}  ${r.what}`);
  sec('Missing mods', t.missingMods, (r) => String(r));
  sec('Unsynced changes by reason', t.unsynced, (r) => r);
  if (t.skipped.length) sec('Left out of the zip', t.skipped, (r) => r);
  if (t.notes.length) sec('Notes', t.notes, (r) => r);
  return out;
}

// Privacy check. Each rule is [name, regex, filter]: the filter drops the known false positives.
const LEAKS = [
  ['user-folder', /\bUsers[\\/]+(?!%USER%)([^\\/"'\s:*?<>|]+)/gi, (m) => !/^(Public|Default|All Users)$/i.test(m[1])],
  ['ipv4', /(^|[^\w.])((\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}))(?![\w])/g, (m, line) => {
    const o = [m[3], m[4], m[5], m[6]].map(Number);
    if (o.some((x) => x > 255) || o[0] === 127 || o[0] >= 224 || o.every((x) => x === 0)) return false;
    const before = line.slice(Math.max(0, m.index - 12), m.index + m[1].length);
    return !/version/i.test(line) && !/\.\w?bo - $/i.test(before);
  }],
  ['steam-id', /(^|\D)(7656119\d{10})(?!\d)/g, () => true],
  ['secret-value', /\b(token|password|passwd|passphrase|secret|ticket|authorization)\\?(["']?)\s*([:=])\s*\\?(["']?)(?!\*\*\*)(?!Bearer \*\*\*)([^"'\s,&;}\])\\]{3,})/gi,
    // An unquoted JSON literal after ':' is a value of a key that ends in a secret word ("has_password":true).
    (m) => !(m[3] === ':' && !m[4] && /^(true|false|null|-?[\d.]+)$/.test(m[5]))],
  ['long-hex', /[0-9a-fA-F]{32,}/g, () => true],
  ['tunnel-name', /\b(?!<tunnel>)([\w-]+)\.trycloudflare\.com/gi, (m) => m[1] !== 'tunnel'],
  ['join-code', /\b(?:code|joinCode|inviteCode)["']?\s*[:= ]\s*["']?(?!\*\*\*)([A-Za-z0-9]{4,12})(?![\w.-])/g, (m) => /[A-Z0-9]/.test(m[1]) && !/^[a-z]+$/.test(m[1])],
  ['bearer', /\bBearer\s+(?!\*\*\*)[\w.~+/=-]{8,}/gi, () => true]
];

function leakScan(files, planted) {
  const hits = [];
  const lits = (planted || []).filter((s) => s && s.length >= 3).map((s) => s.toLowerCase());
  for (const [name, buf] of files) {
    if (name.startsWith('dumps/')) continue;
    const s = buf.toString('utf8');
    const low = s.toLowerCase();
    for (const p of lits) { const at = low.indexOf(p); if (at >= 0) hits.push({ file: name, rule: 'planted', text: s.substr(at, p.length) }); }
    const lines = s.split(/\r?\n/);
    for (const line of lines) {
      for (const [rule, re, ok] of LEAKS) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(line))) { if (ok(m, line)) hits.push({ file: name, rule, text: m[0].trim().slice(0, 60) }); if (!re.global) break; }
      }
    }
  }
  return hits;
}

function main(argv) {
  const out = [];
  const flag = (f) => { const i = argv.indexOf(f); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v === undefined ? '' : v; };
  const redact = flag('--redact');
  const planted = flag('--planted');
  const asJson = argv.includes('--json');
  const zipPath = redact || argv.filter((a) => !a.startsWith('--'))[0];
  if (!zipPath) { console.error('usage: node tools/report_read.cjs <zip> [--json] | --redact <zip> [--planted <tree.json>]'); return 4; }
  let files;
  try { files = readZip(fs.readFileSync(zipPath)); } catch (e) { console.error('report_read: ' + (e && e.message)); return 4; }
  if (redact !== null) {
    let lits = [];
    if (planted) { try { lits = JSON.parse(fs.readFileSync(planted, 'utf8')).planted || []; } catch (e) { console.error('report_read: --planted ' + e.message); return 4; } }
    const hits = leakScan(files, lits);
    const raw = [...files.keys()].filter((n) => n.startsWith('dumps/'));
    if (raw.length) console.log(`note: ${raw.length} raw crash dump(s) under dumps/ (opt-in, not scanned)`);
    if (!hits.length) { console.log(`PRIVACY OK: ${files.size} files scanned, no secret found` + (lits.length ? ` (${lits.length} planted values checked)` : '')); return 0; }
    for (const h of hits.slice(0, 50)) console.log(`LEAK ${h.rule}  ${h.file}  ${JSON.stringify(h.text)}`);
    console.log(`PRIVACY FAIL: ${hits.length} finding(s)`);
    return 1;
  }
  const t = triage(files);
  if (asJson) console.log(JSON.stringify(t, null, 2));
  else console.log(print(t, out).join('\n'));
  return 0;
}

exports.readZip = readZip;
exports.parseLine = parseLine;
exports.triage = triage;
exports.leakScan = leakScan;
exports.print = (t) => print(t, []).join('\n');
exports.main = main;
if (require.main === module) process.exit(main(process.argv.slice(2)));
