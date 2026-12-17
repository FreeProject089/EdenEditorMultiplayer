// Message-kind contract between the addon and the server: every kind the addon
// sends must be accepted by the server, and every kind it handles must be one the
// server sends. The server replies with lobby.* but accepts session.*, which looks
// right in review and fails silently in game. Run: node tools/check_protocol_kinds.cjs
// from the repository root (every path below is relative to the working directory).
// tools/check.bat runs it.

const fs = require('fs');
const path = require('path');

const fnDir = path.join('addon', 'functions');
const sqfFiles = fs.readdirSync(fnDir).filter((f) => f.endsWith('.sqf'));
const atDir = path.join(fnDir, 'at');
const sqf = sqfFiles.map((f) => [f, fs.readFileSync(path.join(fnDir, f), 'utf8')])
  .concat(fs.readdirSync(atDir).filter((f) => f.endsWith('.sqf')).map((f) => [f, fs.readFileSync(path.join(atDir, f), 'utf8')]));

// The Rust server's sources, without their unit tests (a test builds client frames too).
const rsDir = path.join('server-rs', 'src');
const rsText = (f) => { const t = fs.readFileSync(path.join(rsDir, f), 'utf8'); const i = t.indexOf('#[cfg(test)]'); return i < 0 ? t : t.slice(0, i); };
const rsFiles = fs.readdirSync(rsDir).filter((f) => f.endsWith('.rs'));
const server = rsFiles.map(rsText).join('\n');

// Accepted: the whitelist the envelope check reads (CLIENT_KINDS in protocol.rs), not the match arms of the
// dispatcher: an arm missing from the whitelist never runs.
const kindBlock = rsText('protocol.rs').match(/pub const CLIENT_KINDS: &\[&str\] = &\[([\s\S]*?)\];/);
if (!kindBlock) {
  console.error('server-rs/src/protocol.rs: CLIENT_KINDS not found -> cannot check kinds');
  process.exit(1);
}
const accepted = new Set();
for (const m of kindBlock[1].matchAll(/"([a-z]+\.[a-z.]+)"/g)) accepted.add(m[1]);

// Dispatcher arms (handlers.rs: `"a.b" | "c.d" =>`), for the reachability report below.
const switchArms = new Set();
for (const line of rsText('handlers.rs').split('\n')) {
  if (!/^\s*"[a-z]+\.[a-z.]+"(\s*\|\s*"[a-z]+\.[a-z.]+")*\s*=>/.test(line)) continue;
  for (const m of line.matchAll(/"([a-z]+\.[a-z.]+)"/g)) switchArms.add(m[1]);
}

// Sent: every literal kind the server puts in an outgoing frame: obj("x.y") and .with("kind", "x.y").
const sent = new Set();
for (const m of server.matchAll(/\bobj\("([a-z]+\.[a-z.]+)"\)/g)) sent.add(m[1]);
for (const m of server.matchAll(/\.with\("kind", "([a-z]+\.[a-z.]+)"\)/g)) sent.add(m[1]);
// The import answers go out through one helper that takes the kind as its second argument
// (imports.rs: import_answer(pid, "session.import.ack", ...)).
for (const m of server.matchAll(/\bimport_answer\(\s*\w+\s*,\s*"([a-z]+\.[a-z.]+)"/g)) sent.add(m[1]);

let bad = 0;

// (0) Reachability: a switch arm for a kind the envelope validator rejects can
// never run. Reported as a warning, not fatal.
const deadArms = [...switchArms].filter((k) => !accepted.has(k)).sort();
for (const k of deadArms) {
  console.warn(`DEAD BRANCH: handlers.rs has an arm for "${k}" but CLIENT_KINDS does not list it -> the envelope check answers unknown-kind, so this arm can never run`);
}

// (1) outbound. `["kind", "x.y"]` and `"kind":"x.y"`.
//
// Exclusions: the autotest files (fn_autotest.sqf, fn_at*.sqf) emulate the server (it feeds op.broadcast back on
// purpose); `docs.open` is an extension verb, not a protocol message; extension
// frames (below) never reach the server.
const NOT_PROTOCOLS = new Set(['docs.open']);
// Frames the extension itself pushes into the SQF inbox (mfile.note; the server's mfile.* frames stop
// in the extension). They are checked against the extension source instead of the server.
const extSrc = fs.readFileSync(path.join('extension', 'eem_extension.cpp'), 'utf8');
const EXTENSION_FRAMES = new Set(['mfile.note']);
for (const k of EXTENSION_FRAMES) {
  if (!extSrc.includes('\\"kind\\":\\"' + k + '\\"')) {
    console.error(`extension/eem_extension.cpp never builds a "${k}" frame, but the checker lists it as an extension frame`);
    process.exitCode = 1;
  }
  NOT_PROTOCOLS.add(k);
}
for (const [name, text] of sqf) {
  if (name === 'fn_autotest.sqf' || /^fn_at[A-Z]/.test(name)) continue;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const a = line.match(/\[\s*"kind"\s*,\s*"([a-z]+\.[a-z.]+)"\s*\]/);
    const b = line.match(/"kind"\s*:\s*"([a-z]+\.[a-z.]+)"/);
    const k = (a || b || [])[1];
    if (!k) return;
    if (k === 'ping' || k === 'pong') return;   // liveness, and not a routed kind
    if (NOT_PROTOCOLS.has(k)) return;
    if (!accepted.has(k)) {
      console.error(
        `${name}:${i + 1} sends kind "${k}" but the server's inbound switch has no such case` +
        (sent.has(k) ? ' - the server only REPLIES with that name, it does not accept it' : '')
      );
      bad++;
    }
  });
}

// (2) inbound, and only in the dispatcher.
//
// Deliberately narrow: fn_applyDispatch and fn_invertOp switch on op types
// (entity.create, ...), not message kinds, and would only produce false alarms.
for (const [name, text] of sqf) {
  if (name !== 'fn_dispatchMsg.sqf') continue;
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const m = line.match(/^\s*case\s+"([a-z]+\.[a-z.]+)"\s*;?\s*\{?/);
    if (!m) return;
    const k = m[1];
    if (!sent.has(k) && !EXTENSION_FRAMES.has(k)) {
      console.error(`${name}:${i + 1} handles kind "${k}" but the server never sends it - that branch can never run`);
      bad++;
    }
  });
}

console.log(`kinds: ${accepted.size} accepted, ${sent.size} sent by the server, ${deadArms.length} unreachable switch arm(s), ${sqfFiles.length} addon files scanned`);
if (bad === 0) console.log('all message kinds line up');
process.exit(bad === 0 && !process.exitCode ? 0 : 1);
