// Tests for launcher/src/ui/components/commands.js: the parser, the completion, the help
// and the HTTP executor that the in-game panel, the launcher console and the terminal share.
//
//   node tools/commands.test.mjs
//
// The module is plain ES5 UMD: required here as CommonJS, exactly as tools/eem.cjs does.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const require = createRequire(import.meta.url);
const CMD = require(path.join(root, 'launcher', 'src', 'ui', 'components', 'commands.js'));

let pass = 0, fail = 0;
const pending = [];
function t(name, fn) { pending.push([name, fn]); }
const ok = (line) => { const r = CMD.parse(line); assert.ok(r.ok, `"${line}" should parse, got ${JSON.stringify(r.error)}`); return r.cmd; };
const bad = (line, code) => { const r = CMD.parse(line); assert.ok(!r.ok, `"${line}" should be refused`); if (code) assert.equal(r.error.code, code, `"${line}" -> ${JSON.stringify(r.error)}`); return r.error; };

// ------------------------------------------------------------------ tokenizer
t('tokenize: words, quotes, escapes', () => {
  assert.deepEqual(CMD.tokenize('a  b   c').tokens, ['a', 'b', 'c']);
  assert.deepEqual(CMD.tokenize('save "two words"').tokens, ['save', 'two words']);
  assert.deepEqual(CMD.tokenize("save 'it is'").tokens, ['save', 'it is']);
  assert.deepEqual(CMD.tokenize('save "say \\"hi\\""').tokens, ['save', 'say "hi"']);
  assert.deepEqual(CMD.tokenize('save ""').tokens, ['save', '']);
  assert.equal(CMD.tokenize('save "open').error, 'quote');
});
t('tokenize: bounded and clean', () => {
  assert.equal(CMD.tokenize('x'.repeat(CMD.MAX_LINE + 1)).error, 'tooLong');
  assert.equal(CMD.tokenize('save \u0007').error, 'chars');
  assert.equal(CMD.tokenize('save\u0000x').error, 'chars');
  assert.equal(CMD.tokenize(Array(40).fill('a').join(' ')).error, 'tooMany');
  assert.deepEqual(CMD.tokenize('').tokens, []);
  assert.deepEqual(CMD.tokenize(null).tokens, []);
});

// ------------------------------------------------------------------ one command per button
t('every command the brief names exists, with an English and a French description', () => {
  for (const id of ['status', 'connect', 'disconnect', 'host', 'join', 'sessions', 'branch.list', 'branch.new', 'branch.switch', 'branch.merge', 'branch.delete', 'save', 'restore', 'undo', 'redo', 'who', 'invite', 'help']) {
    const c = CMD.byId(id);
    assert.ok(c, id + ' is missing');
    assert.ok(c.desc.en && c.desc.fr && c.desc.en !== c.desc.fr, id + ' needs both languages');
    assert.ok(c.usage && c.names.length, id + ' needs a usage and a name');
  }
});
t('simple commands', () => {
  for (const id of ['status', 'disconnect', 'sessions', 'who', 'invite', 'undo', 'redo', 'versions', 'leave', 'clear']) assert.equal(ok(id).id, id);
  assert.equal(ok('STATUS').id, 'status', 'case-insensitive command words');
  assert.equal(ok('  status  ').id, 'status');
  assert.deepEqual(ok('connect').args, {});
  assert.equal(ok('connect 192.168.1.20:8090').args.url, '192.168.1.20:8090');
  assert.equal(ok('connect ws://host:8090').args.url, 'ws://host:8090');
});
t('host: title, privacy, max players, password, world', () => {
  const c = ok('host "Night operation" --private --max 6 --password hunter2 --world Stratis');
  assert.equal(c.id, 'host');
  assert.equal(c.args.title, 'Night operation');
  assert.deepEqual(c.flags, { private: true, max: 6, password: 'hunter2', world: 'Stratis' });
  assert.equal(ok('host').args.title, undefined);
  assert.equal(ok('host Night op').args.title, 'Night op', 'unquoted words join into the title');
  assert.equal(ok('host --max=8').flags.max, 8);
  bad('host --max 1', 'badNumber');
  bad('host --max 999', 'badNumber');
  bad('host --max x', 'badNumber');
  bad('host --private --public');
  bad('host --world "no way"');
  bad('host ' + 'x'.repeat(60), 'tooLong');
});
t('join needs a well-formed code', () => {
  assert.equal(ok('join k7q2mx').args.code, 'K7Q2MX', 'codes are upper-cased');
  assert.equal(ok('join K7Q2-MX --password p').flags.password, 'p');
  assert.equal(ok('join sess_Night_1').args.code, 'sess_Night_1', 'a session id keeps its case');
  bad('join', 'missing');
  bad('join a', 'badCode');
  bad('join "bad code"', 'badCode');
  bad('join K7Q2MX extra', 'extra');
  bad('join K7Q2MX --password', 'missingValue');
});
t('branch family: list, new, switch, merge, delete, and the short spellings', () => {
  assert.equal(ok('branch').id, 'branch.list');
  assert.equal(ok('branch list').id, 'branch.list');
  assert.equal(ok('branches').id, 'branch.list');
  assert.equal(ok('branch ls').id, 'branch.list');
  assert.deepEqual(ok('branch new roads').args, { name: 'roads', from: '@current' });
  assert.deepEqual(ok('branch new roads from main').args, { name: 'roads', from: 'main' });
  assert.deepEqual(ok('branch create roads main').args, { name: 'roads', from: 'main' });
  assert.deepEqual(ok('branch switch roads').args, { name: 'roads' });
  assert.equal(ok('switch roads').id, 'branch.switch');
  assert.equal(ok('branch checkout roads').id, 'branch.switch');
  assert.equal(ok('branch delete roads').id, 'branch.delete');
  assert.equal(ok('branch rm roads').id, 'branch.delete');
  assert.deepEqual(ok('branch merge').args, { from: '@current', into: 'main' }, 'merge with nothing: yours into main');
  assert.deepEqual(ok('branch merge roads').args, { from: 'roads', into: 'main' });
  assert.deepEqual(ok('branch merge roads into night').args, { from: 'roads', into: 'night' });
  assert.deepEqual(ok('branch merge roads night').args, { from: 'roads', into: 'night' });
  assert.equal(ok('merge a b --strategy theirs').flags.strategy, 'theirs');
  assert.equal(ok('branch merge a --strategy=OURS').flags.strategy, 'ours');
  bad('branch merge a --strategy maybe', 'badStrategy');
  bad('branch merge a into a');
  bad('branch frobnicate', 'unknownSub');
  bad('branch new', 'missing');
  bad('branch new main', 'reserved');
  bad('branch delete main', 'reserved');
  bad('branch new "bad name"', 'badName');
  bad('branch new -x', 'unknownOption');
  bad('branch new ' + 'a'.repeat(41), 'badName');
  bad('branch new ../etc', 'badName');
  bad('branch switch roads; rm', 'badName');
  assert.equal(ok('branch switch main').args.name, 'main', 'switching back to main is fine');
});
t('save, versions, restore', () => {
  assert.equal(ok('save').args.label, undefined);
  assert.equal(ok('save before the assault').args.label, 'before the assault');
  assert.equal(ok('save "pre-attack"').args.label, 'pre-attack');
  assert.equal(ok('snapshot x').id, 'save');
  assert.deepEqual(ok('restore 120').args.ref, { rev: 120 });
  assert.deepEqual(ok('restore latest').args.ref, { latest: true });
  assert.deepEqual(ok('restore before the assault').args.ref, { label: 'before the assault' });
  assert.equal(ok('restore 5 --yes').flags.yes, true);
  assert.equal(ok('restore 5 -y').flags.yes, true);
  bad('restore', 'missing');
  bad('save ' + 'x'.repeat(100), 'tooLong');
});
t('options: only the ones a command takes, and the global ones', () => {
  bad('status --max 3', 'unknownOption');
  bad('sessions --yes', 'unknownOption');
  assert.equal(ok('status --json').flags.json, true);
  assert.equal(ok('branch list --session sess_a --client cli_b').flags.client, 'cli_b');
  bad('branch list --client "a b"');
  bad('status --nope', 'unknownOption');
  bad('status -q', 'unknownOption');
});
t('errors: empty, unknown with a suggestion, usage lines in both languages', () => {
  bad('', 'empty');
  bad('   ', 'empty');
  const e = bad('stauts', 'unknown');
  assert.equal(e.suggestion, 'status');
  assert.equal(bad('brnach list').suggestion, 'branch');
  assert.equal(bad('zzzzzz').suggestion, undefined, 'a far word gets no guess');
  const en = CMD.errorLines(bad('join'), 'en').map((l) => l.t).join(' | ');
  const fr = CMD.errorLines(bad('join'), 'fr').map((l) => l.t).join(' | ');
  assert.match(en, /Missing <code>/);
  assert.match(fr, /<code> manque/);
  assert.match(en, /Usage: join <code\|session-id>/);
});
t('the parser never throws and never returns a half result, whatever it is fed', () => {
  const seeds = ['', ' ', '"', "'", '\\', '--', '-', '---x', 'branch', 'branch merge --', 'host --max', 'x'.repeat(5000), '\u0000', 'save \ud800', 'ＢＲＡＮＣＨ', '__proto__', 'constructor', 'branch __proto__', 'save --__proto__ x', 'join toString'];
  let state = 1;
  const rnd = () => { state = (state * 1103515245 + 12345) & 0x7fffffff; return state; };
  const alpha = ['branch', 'new', 'merge', 'into', 'from', '--yes', '-y', '--max', '8', '"', "'", ' ', 'a', 'main', '--strategy=ours', 'host', 'join', 'save', 'restore', 'latest', '\\', '=', '--'];
  for (let i = 0; i < 4000; i++) {
    let s = '';
    const n = 1 + (rnd() % 7);
    for (let k = 0; k < n; k++) s += alpha[rnd() % alpha.length] + (rnd() % 3 ? ' ' : '');
    seeds.push(s);
  }
  for (const s of seeds) {
    const r = CMD.parse(s);
    assert.equal(typeof r.ok, 'boolean');
    if (r.ok) { assert.ok(CMD.byId(r.cmd.id), 'unknown id ' + r.cmd.id); assert.equal(typeof r.cmd.args, 'object'); }
    else assert.ok(r.error && typeof r.error.code === 'string');
  }
  // a prototype key is never reachable as an option or as a command
  bad('__proto__', 'unknown');
  bad('status --__proto__');
  bad('status --constructor', 'unknownOption');
  bad('status --toString=1', 'unknownOption');
  assert.equal(Object.getPrototypeOf(ok('status').flags), Object.prototype);
  assert.equal({}.polluted, undefined);
});

// ------------------------------------------------------------------ help
t('help: the whole list names every command, in both languages; a topic explains one', () => {
  for (const lang of ['en', 'fr']) {
    const all = CMD.helpLines('', lang, 'panel').map((l) => l.t).join('\n');
    for (const w of ['status', 'sessions', 'host', 'join', 'invite', 'who', 'branch list', 'branch new', 'branch switch', 'branch merge', 'branch delete', 'save', 'restore', 'undo', 'redo', 'help']) {
      assert.ok(all.includes(w), `${lang} help lacks "${w}"`);
    }
  }
  assert.notEqual(CMD.helpLines('', 'en').map((l) => l.t).join(), CMD.helpLines('', 'fr').map((l) => l.t).join());
  const one = CMD.helpLines('branch merge', 'en', 'cli').map((l) => l.t).join('\n');
  assert.match(one, /branch merge \[<from>\] \[into <branch>\]/);
  assert.match(one, /--strategy/);
  const fam = CMD.helpLines('branch', 'en', 'cli').map((l) => l.t).join('\n');
  for (const w of ['branch list', 'branch new', 'branch switch', 'branch merge', 'branch delete']) assert.ok(fam.includes(w), 'help branch lacks ' + w);
  assert.match(CMD.helpLines('zzzz', 'en')[0].t, /Unknown command/);
  assert.match(CMD.helpLines('undo', 'en', 'cli').map((l) => l.t).join('\n'), /acts on the running game/, 'a game-only command says so on a terminal');
  assert.ok(!/acts on the running game/.test(CMD.helpLines('undo', 'en', 'panel').map((l) => l.t).join('\n')), 'and not inside the game');
});

// ------------------------------------------------------------------ completion
t('completion: commands, sub-commands, branch names, versions, options', () => {
  const ctx = { branches: ['main', 'roads', 'night'], versions: [{ revision: 60, label: 'before' }, { revision: 120, label: 'after' }] };
  let c = CMD.complete('br', ctx);
  assert.deepEqual(c.items.map((i) => i.text), ['branch']);
  assert.equal(c.common, 'branch');
  assert.equal(c.start, 0);
  c = CMD.complete('branch s', ctx);
  assert.deepEqual(c.items.map((i) => i.text), ['switch']);
  assert.equal(c.start, 7);
  c = CMD.complete('branch switch ', ctx);
  assert.deepEqual(c.items.map((i) => i.text), ['main', 'roads', 'night']);
  c = CMD.complete('branch switch r', ctx);
  assert.deepEqual(c.items.map((i) => i.text), ['roads']);
  c = CMD.complete('branch new ', ctx);
  assert.ok(!c.items.some((i) => i.text === 'main'), 'a new branch cannot be called main');
  c = CMD.complete('branch merge roads ', ctx);
  assert.ok(c.items.some((i) => i.text === 'into'), 'the filler word is offered');
  assert.ok(c.items.some((i) => i.text === 'main'));
  c = CMD.complete('restore ', ctx);
  assert.deepEqual(c.items.map((i) => i.text), ['latest', '60', '120']);
  c = CMD.complete('branch merge a --st', ctx);
  assert.deepEqual(c.items.map((i) => i.text), ['--strategy']);
  c = CMD.complete('host --', ctx);
  assert.ok(c.items.some((i) => i.text === '--private') && c.items.some((i) => i.text === '--client'));
  assert.deepEqual(CMD.complete('qqqq', ctx).items, []);
  assert.equal(CMD.complete('', ctx).items.length > 10, true);
  assert.equal(CMD.quoteIfNeeded('two words'), '"two words"');
  assert.equal(CMD.quoteIfNeeded('one'), 'one');
});

// ------------------------------------------------------------------ the executor, against a fake launcher
function fakeIo(routes) {
  const log = [];
  const run = (method) => async (p, body) => {
    log.push([method, p, body]);
    for (const [k, v] of Object.entries(routes)) {
      if (k === method + ' ' + p || (k.endsWith('*') && (method + ' ' + p).startsWith(k.slice(0, -1)))) return typeof v === 'function' ? v(body, p) : v;
    }
    return { status: 404, body: { error: 'not-found' } };
  };
  return { get: run('GET'), post: run('POST'), log };
}
const parsed = (line) => ok(line);
const CLIENTS = { 'GET /api/clients': { status: 200, body: { clients: [{ clientId: 'cli_me', sessionId: 'sess_a', listening: false }] } } };
const GIT = {
  'GET /api/git*': { status: 200, body: { revision: 9, branches: [{ name: 'main', base: 0, head: 9, commits: 9 }, { name: 'roads', base: 4, head: 8, commits: 4 }], snapshots: [{ revision: 5, label: 'before', branch: 'main' }, { revision: 8, label: 'after', branch: 'roads' }], byBranch: { main: ['Alpha'], roads: ['Bravo'] }, members: [{ clientId: 'cli_me', name: 'Alpha', role: 'host', branch: 'roads' }, { clientId: 'cli_b', name: 'Bravo', role: 'editor', branch: 'main' }] } }
};
t('executor: a destructive command needs --yes on a terminal, a game command is refused with the way to do it', async () => {
  const io = fakeIo({});
  let r = await CMD.runLauncher(parsed('branch delete roads'), io, {});
  assert.equal(r.ok, false); assert.equal(r.code, 'needs-yes'); assert.equal(io.log.length, 0, 'nothing was sent');
  r = await CMD.runLauncher(parsed('restore latest'), io, {});
  assert.equal(r.code, 'needs-yes');
  r = await CMD.runLauncher(parsed('undo'), io, {});
  assert.equal(r.code, 'needs-game'); assert.equal(io.log.length, 0);
  assert.match(r.lines[0].t, /EEM panel/);
  r = await CMD.runLauncher(parsed('branch switch roads'), io, { lang: 'fr' });
  assert.match(r.lines[0].t, /--yes/); assert.match(r.lines[0].t, /destructive/);
});
t('executor: branch switch acts FOR the client at this PC; the session comes from the connected game', async () => {
  const io = fakeIo(Object.assign({}, CLIENTS, { 'POST /api/console': { status: 200, body: { ok: true, data: { branch: 'roads' } } } }));
  const r = await CMD.runLauncher(parsed('branch switch roads --yes'), io, {});
  assert.equal(r.ok, true, JSON.stringify(r));
  const post = io.log.find((l) => l[0] === 'POST');
  assert.deepEqual(post[2], { action: 'branch.switch', sessionId: 'sess_a', clientId: 'cli_me', name: 'roads' });
});
t('executor: new / merge / save / restore send the console actions the launcher maps', async () => {
  const sent = [];
  const io = fakeIo(Object.assign({}, CLIENTS, GIT, { 'POST /api/console': (b) => { sent.push(b); return { status: 200, body: { ok: true, data: { applied: 3, summary: 'no conflicts', report: [] }, revision: 11 } }; } }));
  let r = await CMD.runLauncher(parsed('branch new idea'), io, {});
  assert.equal(r.ok, true);
  assert.deepEqual(sent.pop(), { action: 'branch.create', sessionId: 'sess_a', clientId: 'cli_me', name: 'idea', from: 'roads' }, '"from" defaults to the branch you are on (roads)');
  r = await CMD.runLauncher(parsed('branch merge'), io, {});
  assert.deepEqual(sent.pop(), { action: 'branch.merge', sessionId: 'sess_a', clientId: 'cli_me', from: 'roads', into: 'main', strategy: 'fail' }, 'merge with nothing: yours into main, failing on conflicts');
  r = await CMD.runLauncher(parsed('branch merge roads into main --strategy ours'), io, {});
  assert.equal(sent.pop().strategy, 'ours');
  r = await CMD.runLauncher(parsed('save before the end'), io, {});
  assert.deepEqual(sent.pop(), { action: 'snapshot.save', sessionId: 'sess_a', clientId: 'cli_me', label: 'before the end' });
  r = await CMD.runLauncher(parsed('restore latest --yes'), io, {});
  assert.deepEqual(sent.pop(), { action: 'snapshot.restore', sessionId: 'sess_a', clientId: 'cli_me', rev: 8 }, 'latest = the newest version of MY branch (roads), not of main');
  r = await CMD.runLauncher(parsed('restore before --yes'), io, {});
  assert.equal(sent.pop().rev, 5, 'a label finds its version');
  r = await CMD.runLauncher(parsed('restore nothing --yes'), io, {});
  assert.equal(r.code, 'no-version'); assert.equal(sent.length, 0);
});
t('executor: a merge refused for conflicts says what, and how to go on', async () => {
  const io = fakeIo(Object.assign({}, CLIENTS, GIT, { 'POST /api/console': { status: 200, body: { ok: false, error: 'merge-conflict', message: '1 conflict(s): 1 entity', data: { report: ['ent_1 moved on both'] } } } }));
  const r = await CMD.runLauncher(parsed('branch merge roads'), io, {});
  assert.equal(r.ok, false);
  const txt = r.lines.map((l) => l.t).join('\n');
  assert.match(txt, /ent_1 moved on both/); assert.match(txt, /--strategy ours/);
});
t('executor: read-only commands list branches with who is on each, and who is who', async () => {
  const io = fakeIo(Object.assign({}, CLIENTS, GIT));
  let r = await CMD.runLauncher(parsed('branch list'), io, {});
  const txt = r.lines.map((l) => l.t).join('\n');
  assert.match(txt, /\* roads/); assert.match(txt, /Bravo/);
  r = await CMD.runLauncher(parsed('who'), io, {});
  assert.match(r.lines.map((l) => l.t).join('\n'), /Alpha\s+host\s+roads\s+<- you/);
  r = await CMD.runLauncher(parsed('versions'), io, {});
  assert.match(r.lines[0].t, /#8\s+after\s+roads/);
});
t('executor: host and join go through the running game, never start one; the password stays in the request body', async () => {
  const sent = [];
  const io = fakeIo({ 'POST /api/play': (b) => { sent.push(b); return { status: 200, body: { ok: true, launched: false, viaOpenEden: true, code: 'ABC234' } }; } });
  let r = await CMD.runLauncher(parsed('join K7Q2MX --password pw'), io, {});
  assert.equal(r.ok, true);
  assert.deepEqual(sent.pop(), { fromOpenEden: true, onlyIfRunning: true, autoEden: false, code: 'K7Q2MX', password: 'pw' });
  r = await CMD.runLauncher(parsed('host "Night" --private --max 6'), io, {});
  const b = sent.pop();
  assert.equal(b.role, 'host'); assert.equal(b.visibility, 'private'); assert.equal(b.maxPlayers, 6); assert.equal(b.title, 'Night'); assert.equal(b.onlyIfRunning, true);
  assert.ok(r.lines.some((l) => /ABC234/.test(l.t)), 'the join code is shown');
  const io2 = fakeIo({ 'POST /api/play': { status: 409, body: { ok: false, error: 'arma-not-running', message: 'Arma 3 is not running' } } });
  r = await CMD.runLauncher(parsed('join K7Q2MX'), io2, {});
  assert.equal(r.ok, false); assert.match(r.lines[0].t, /not running/);
});
t('executor: errors are results, not exceptions (launcher down, token missing, several games)', async () => {
  const down = { get: async () => { throw new Error('ECONNREFUSED'); }, post: async () => { throw new Error('ECONNREFUSED'); } };
  let r = await CMD.runLauncher(parsed('branch list'), down, {});
  assert.equal(r.ok, false); assert.match(r.lines[0].t, /Cannot reach/);
  r = await CMD.runLauncher(parsed('sessions'), down, {});
  assert.equal(r.ok, false);
  const noTok = fakeIo({ 'GET /api/clients': { status: 403, body: { error: 'admin-token-required' } } });
  r = await CMD.runLauncher(parsed('who'), noTok, {});
  assert.equal(r.code, 'needs-token'); assert.match(r.lines[0].t, /EEM_ADMIN_TOKEN/);
  const many = fakeIo({ 'GET /api/clients': { status: 200, body: { clients: [{ clientId: 'a', sessionId: 's1' }, { clientId: 'b', sessionId: 's2' }] } } });
  r = await CMD.runLauncher(parsed('who'), many, {});
  assert.equal(r.code, 'many-games'); assert.match(r.lines[0].t, /--client/);
  r = await CMD.runLauncher(parsed('who --client b'), many, {});
  assert.notEqual(r.code, 'many-games', 'naming the client resolves it');
  const none = fakeIo({ 'GET /api/clients': { status: 200, body: { clients: [] } } });
  r = await CMD.runLauncher(parsed('who'), none, {});
  assert.equal(r.code, 'no-session');
});
t('executor: nothing a command carries can put a token in the output', async () => {
  const io = fakeIo(Object.assign({}, CLIENTS, GIT, {
    'GET /api/config': { status: 200, body: { serverUrl: 'http://127.0.0.1:8090', adminTokenSet: true, adminToken: 'SECRET-SHOULD-NEVER-PRINT' } },
    'GET /api/health': { status: 200, body: { ok: true } }, 'GET /api/launch/state': { status: 200, body: { state: 'eden-open', message: 'Eden is open' } }
  }));
  const r = await CMD.runLauncher(parsed('status'), io, {});
  const txt = JSON.stringify(r);
  assert.ok(!txt.includes('SECRET-SHOULD-NEVER-PRINT'), 'status printed a token');
  assert.match(r.lines.map((l) => l.t).join('\n'), /token set/);
});

// ------------------------------------------------------------------ the file itself
t('commands.js is plain ES5 (the panel runs in the game\'s browser) and has no network, eval or storage', () => {
  const src = fs.readFileSync(path.join(root, 'launcher', 'src', 'ui', 'components', 'commands.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const [re, why] of [[/=>/, 'arrow function'], [/\blet\s|\bconst\s/, 'let/const'], [/`/, 'template literal'], [/\bclass\s+\w/, 'class'], [/\bimport\s|\bexport\s/, 'ES module syntax'],
    [/\bfetch\s*\(/, 'fetch'], [/XMLHttpRequest/, 'XHR'], [/\beval\s*\(/, 'eval'], [/new\s+Function/, 'new Function'], [/localStorage|sessionStorage|document\.cookie/, 'storage'], [/https?:\/\//i, 'a URL'], [/\basync\b|\bawait\b/, 'async/await']]) {
    assert.ok(!re.test(code), 'commands.js uses ' + why);
  }
});

for (const [name, fn] of pending) {
  try { await fn(); pass++; console.log('  ok   ' + name); }
  catch (e) { fail++; console.log('  FAIL ' + name + '\n       ' + e.message.split('\n').join('\n       ')); }
}
console.log('\ncommands: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
