# EEM Test Results (generated)

Date (UTC): 2026-09-27T10:37:55.799Z
Server: real server/src over real WebSockets, port 65253
SQF status: UNVERIFIED — requires Arma 3 Eden runtime test (see tests/eden_manual/EDEN_MANUAL_TESTS.md)

- [PASS] sync.test.ts (164 ms): sync: create/move/rotate/attribute/delete + late-join convergence OK
- [PASS] echo_loop.test.ts (463 ms): echo-loop: self-ack skip + operationId dedupe OK
- [PASS] reconnect.test.ts (265 ms): reconnect: stale-since catch-up + sync.request OK
- [PASS] conflicts.test.ts (199 ms): conflicts: LWW + delete-wins + attr/transform merge OK
- [PASS] snapshot.test.ts (45 ms): snapshot: join state + explicit request OK
- [PASS] maintenance.test.ts (108 ms): maintenance: snapshot create/list/digest, verify ok/mismatch, presence names OK
- [PASS] lobby.test.ts (388 ms): lobby: codes, password, capacity, roles, permissions, ready, versions, mods, test flow, kick, close OK
- [PASS] restart.test.ts (7155 ms): restart recovery OK

RESULT: all protocol-level tests pass