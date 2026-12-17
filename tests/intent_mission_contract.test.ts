'use strict';
// Launch intent contract (AGENTS.md 4.25), reader side. The writer is tested on its own output:
// app-native/src/core/intent.rs (the native app; the 0.6 Node app was the other writer) writes
// `mission` ("<Name>.<World>", URL-encoded) and `missionProfile`. Here the addon reader
// (fn_intentParse.sqf) must read those two names and accept every value the writers produce.
import type { WsMessage as _Unused } from './lib/types.ts';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p: string): string => fs.readFileSync(path.join(ROOT, p), 'utf8');

async function test(_port: number): Promise<string> {
  const parse = read('addon/functions/fn_intentParse.sqf');
  for (const field of ['mission', 'missionProfile']) {
    assert.ok(parse.includes(`getOrDefault ["${field}", ""]`), `addon/functions/fn_intentParse.sqf no longer reads the intent field "${field}" the app writes (AGENTS.md 4.25): rename on both sides or not at all`);
  }
  const allowed = /\[_ms, 128, _alnum \+ "([^"]*)"\]/.exec(parse);
  assert.ok(allowed, 'pattern no longer matches addon/functions/fn_intentParse.sqf: the whitelist of the mission field moved; update this test');
  const extra = allowed![1];
  const accepted = (v: string): boolean => [...v].every((c) => /[A-Za-z0-9]/.test(c) || extra.includes(c));
  // What the writer produces (intent.rs mission_fields_follow_the_addon_whitelist).
  for (const v of ['Longshot.Altis', 'Op%20Longshot.Altis', 'my_mission-2.Tanoa', 'John%20Doe', 'Op%20Night.Tanoa']) {
    assert.ok(accepted(v), `fn_intentParse drops "${v}", a value the app writes: the mission would silently not open`);
  }
  for (const v of ['..\\x.Altis', 'a/b.Altis', 'x".Altis']) assert.ok(!accepted(v), `fn_intentParse accepts "${v}": a path or quote must never reach the mission loader`);
  // EEM never overwrites the mission the user launched: the intent key is refused before the host rule.
  const owned = read('addon/functions/fn_localCopyOwned.sqf');
  const iKey = owned.indexOf('EEM_intentMissionKey');
  const iHost = owned.indexOf('EEM_mfHost');
  assert.ok(iKey > 0 && iKey < iHost, 'addon/functions/fn_localCopyOwned.sqf must refuse the intent mission (EEM_intentMissionKey) before the host rule (EEM_mfHost): otherwise a session can overwrite the mission the user opened');
  // The host seat of an import (app-native intent.rs, Seat): the app writes `creatorToken` and
  // `seat: { clientId, resumeToken }`; the addon must read the same four names, and the values the
  // app makes must pass the addon's character test (the app's token_ok and seat_client_ok).
  const app = read('app-native/src/core/intent.rs');
  for (const name of ['creatorToken', 'seat', 'clientId', 'resumeToken']) {
    assert.ok(app.includes(`"${name}"`), `app-native/src/core/intent.rs no longer writes "${name}": the seat contract moved (AGENTS.md 4.25)`);
  }
  for (const [field, dflt] of [['creatorToken', '""'], ['seat', 'createHashMap'], ['clientId', '""'], ['resumeToken', '""']]) {
    assert.ok(parse.includes(`getOrDefault ["${field}", ${dflt}]`), `addon/functions/fn_intentParse.sqf no longer reads "${field}" the app writes (AGENTS.md 4.25)`);
  }
  // The addon's test, as written in fn_intentParse: [0-9A-Za-z_-] by code point (48-57, 65-90, 97-122, 45, 95).
  const codes = /\(_x >= 48 && \{_x <= 57\}\) \|\| \{\(_x >= 65 && \{_x <= 90\}\)\} \|\| \{\(_x >= 97 && \{_x <= 122\}\)\} \|\| \{_x in \[45, 95\]\}/g;
  assert.ok((parse.match(codes) || []).length >= 2, 'fn_intentParse no longer tests tokens and seat ids by these code points; update this test with it');
  const addonChar = (c: string): boolean => { const x = c.codePointAt(0)!; return (x >= 48 && x <= 57) || (x >= 65 && x <= 90) || (x >= 97 && x <= 122) || x === 45 || x === 95; };
  const tokenOk = (t: string): boolean => t.length >= 16 && t.length <= 128 && [...t].every(addonChar);
  const seatOk = (c: string): boolean => c.length >= 1 && c.length <= 64 && !c.startsWith('imp_') && [...c].every(addonChar);
  // What the server and the app make: 64 lower-case hex tokens, ent_ + 16 hex client ids.
  const hex = (n: number): string => Array.from({ length: n }, (_, i) => '0123456789abcdef'[(i * 7 + 3) % 16]).join('');
  assert.ok(tokenOk(hex(64)) && tokenOk('A-b_' + hex(12)), 'a token the server makes must pass the addon');
  assert.ok(seatOk('ent_' + hex(16)), 'a seat id the app makes (new_seat_client) must pass the addon');
  for (const bad of ['short', hex(63) + '"', hex(20) + ' ', 'x'.repeat(129)]) assert.ok(!tokenOk(bad), `the addon must refuse the token "${bad.slice(0, 20)}..."`);
  for (const bad of ['', 'imp_' + hex(8), 'ent "x"', 'a'.repeat(65)]) assert.ok(!seatOk(bad), `the addon must refuse the seat id "${bad}"`);
  // Join orders for a named session only, on both sides.
  assert.ok(/_forJoin = \(_role == "join"\) && \{_sid != ""\}/.test(parse), 'fn_intentParse must keep the seat for join orders that name their session only');
  assert.ok(app.includes('(Role::Join, Some(st))') && app.includes('st.session_id == spec.session_id'), 'intent.rs must write the seat for the join order of its own session only');
  // Never logged by the reader: no format line prints the token or the seat values.
  for (const line of parse.split('\n').filter((l) => l.includes('diag_log text format'))) {
    const args = line.slice(line.indexOf('diag_log text format'));
    assert.ok(!/_ctk\b|_seatTok|_seatCid|_seat\b/.test(args), `fn_intentParse prints a seat value: ${line.trim()}`);
  }
  return 'intent mission contract: the addon reads mission and missionProfile, accepts what the apps write, refuses paths, never overwrites the launched mission; the import seat (creatorToken, seat.clientId, seat.resumeToken) has the same names and character rules on both sides and is never logged';
}

module.exports = { test };
