// Message-kind contract between the addon and the server.
//
// Why this exists, measured 2026-09-28.
//
// The Eden dialog sent `lobby.create`, `lobby.join` and `lobby.list`. The server
// accepts `session.create`, `session.join` and `session.list`. Every one of the
// three was answered with `{kind:'error', code:'unknown-kind'}` and dropped, so
// the dialog could not create a session, could not join one, and its lobby list
// never filled. Nothing on screen said so: the buttons rendered, the errors
// went to the RPT, and the launcher kept working because it speaks HTTP
// instead. Weeks of "the visual is broken" had a wiring cause under it.
//
// The trap is that the naming is asymmetric and both halves are plausible.
// The server REPLIES with the historical `lobby.*` kinds and ACCEPTS the
// `session.*` ones, so a client that handles replies correctly and sends
// requests with the same names looks entirely right in review.
//
// Two directions, both checked:
//   1. every kind the addon SENDS must be in the server's inbound switch;
//   2. every kind the addon HANDLES must be a kind the server actually sends.
//
// Run: node tools/check_protocol_kinds.cjs

const fs = require('fs');
const path = require('path');

const fnDir = path.join('addon', 'functions');
const sqfFiles = fs.readdirSync(fnDir).filter((f) => f.endsWith('.sqf'));
const sqf = sqfFiles.map((f) => [f, fs.readFileSync(path.join(fnDir, f), 'utf8')]);

const server = fs.readFileSync(path.join('server', 'src', 'server.ts'), 'utf8');

// Accepted: the REACHABLE inbound set, which is the whitelist in
// validateEnvelope - NOT the `case` arms of the switch in server.ts.
//
// That distinction is the whole point, and getting it wrong makes this tool
// useless. server.ts does have `case 'lobby.create'`, `case 'lobby.join'` and
// `case 'lobby.list'`, so a checker that reads the switch believes those three
// work. They do not: they are not in CLIENT_KINDS, so validateEnvelope answers
// `unknown-kind` and the message never reaches the switch. Three dead branches,
// written by someone who clearly intended them to be the wire protocol.
const protocolSrc = fs.readFileSync(path.join('server', 'src', 'protocol.ts'), 'utf8');
const kindBlock = protocolSrc.match(/CLIENT_KINDS\s*:\s*Set<string>\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
if (!kindBlock) {
  console.error('server/src/protocol.ts: CLIENT_KINDS not found -> cannot check kinds');
  process.exit(1);
}
const accepted = new Set();
for (const m of kindBlock[1].matchAll(/'([a-z]+\.[a-z.]+)'/g)) accepted.add(m[1]);

// Switch arms, for the reachability report below.
const switchArms = new Set();
for (const m of server.matchAll(/case\s+'([a-z]+\.[a-z.]+)'\s*:/g)) switchArms.add(m[1]);

// Sent: every literal kind the server puts in an outgoing frame.
const sent = new Set();
for (const m of server.matchAll(/kind:\s*'([a-z]+\.[a-z.]+)'/g)) sent.add(m[1]);

let bad = 0;

// (0) Reachability: a switch arm for a kind the envelope validator rejects can
// never run. Reported LOUDLY but not fatal.
//
// Measured 2026-09-28: three of them, `lobby.create`, `lobby.join` and
// `lobby.list`. The addon sent exactly those three names, so for as long as the
// dialog has existed, pressing HOST, pressing JOIN and asking for the lobby list
// each produced `unknown-kind` and did nothing. The buttons rendered, the errors
// went to the RPT, and the launcher kept working because it speaks HTTP.
//
// The right fix is to delete those three branches: `session.create`,
// `session.join` and `session.list` are the handlers that carry the settings and
// join logic, and having two names for one operation is how this happened. That
// deletion is a product change and belongs in its own commit with its own test,
// so it is reported here rather than done blind. The addon now speaks
// `session.*`, which is why the check passes.
const deadArms = [...switchArms].filter((k) => !accepted.has(k)).sort();
for (const k of deadArms) {
  console.warn(`DEAD BRANCH: server.ts has "case '${k}'" but CLIENT_KINDS does not list it -> validateEnvelope answers unknown-kind, so this arm can never run`);
}

// (1) outbound. `["kind", "x.y"]` and `"kind":"x.y"`.
//
// Two exclusions, both for a reason rather than for convenience:
//   - fn_autotest.sqf emulates the server on purpose (it stamps a revision onto
//     an op and feeds it back through the same path a broadcast takes), so
//     sending `op.broadcast` there is the test working, not a mistake.
//   - `docs.open` is an EXTENSION verb, delivered by callExtension, not a
//     protocol message. It never reaches the server and must not be checked
//     against the server's switch.
//   - an EXTENSION frame (below) is never sent to the server; a test that feeds one
//     to the dispatcher is not a send.
const NOT_PROTOCOLS = new Set(['docs.open']);
// Frames the EXTENSION itself pushes into the SQF inbox (0.4.8: mfile.note, the short summary of a
// mission-file transfer; the mfile.* frames of the server stop in the extension). They are not server
// kinds, so they are checked against the extension source instead: a handler for an extension frame
// the DLL never emits is as dead as one for a kind the server never sends.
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
  if (name === 'fn_autotest.sqf') continue;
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
// This is deliberately narrow. `fn_applyDispatch` and `fn_invertOp` also switch
// on `case "entity.create":` and friends, but those are OP TYPES carried inside
// an op.broadcast, not message kinds. A checker that cannot tell the two apart
// reports forty dead branches, and a checker that cries wolf is one you learn to
// ignore - which is the failure this whole tool exists to prevent. So the
// inbound check runs on the one file that switches on message kinds.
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
