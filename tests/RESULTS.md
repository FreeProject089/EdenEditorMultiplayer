# EEM Test Results (generated)

Date (UTC): 2026-09-27T09:35:21.869Z
Server: real server/src over real WebSockets, port 65116
SQF status: UNVERIFIED — requires Arma 3 Eden runtime test (see tests/eden_manual/EDEN_MANUAL_TESTS.md)

- [PASS] sync.test.js (161 ms): sync: create/move/rotate/attribute/delete + late-join convergence OK
- [PASS] echo_loop.test.js (466 ms): echo-loop: self-ack skip + operationId dedupe OK
- [PASS] reconnect.test.js (265 ms): reconnect: stale-since catch-up + sync.request OK
- [PASS] conflicts.test.js (188 ms): conflicts: LWW + delete-wins + attr/transform merge OK
- [PASS] snapshot.test.js (46 ms): snapshot: join state + explicit request OK
- [PASS] maintenance.test.js (109 ms): maintenance: snapshot create/list/digest, verify ok/mismatch, presence names OK
- [PASS] lobby.test.js (386 ms): lobby: codes, password, capacity, roles, permissions, ready, versions, mods, test flow, kick, close OK
- [PASS] restart.test.js (7138 ms): restart recovery OK

RESULT: all protocol-level tests pass