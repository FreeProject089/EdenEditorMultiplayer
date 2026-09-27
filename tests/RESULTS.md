# EEM Test Results (generated)

Date (UTC): 2026-09-27T23:11:05.502Z
Server: real server/src over real WebSockets, port 52844
SQF status: UNVERIFIED — requires Arma 3 Eden runtime test (see tests/eden_manual/EDEN_MANUAL_TESTS.md)

- [PASS] sync.test.ts (171 ms): sync: create/move/rotate/attribute/delete + late-join convergence OK
- [PASS] echo_loop.test.ts (451 ms): echo-loop: self-ack skip + operationId dedupe OK
- [PASS] reconnect.test.ts (279 ms): reconnect: stale-since catch-up + sync.request OK
- [PASS] conflicts.test.ts (185 ms): conflicts: LWW + delete-wins + attr/transform merge OK
- [PASS] snapshot.test.ts (46 ms): snapshot: join state + explicit request OK
- [PASS] maintenance.test.ts (108 ms): maintenance: snapshot create/list/digest, verify ok/mismatch, presence names OK
- [PASS] lobby.test.ts (387 ms): lobby: codes, password, capacity, roles, permissions, ready, versions, mods, test flow, kick, close OK
- [PASS] admin.test.ts (12 ms): admin: /admin/ page served (no redirect loop), API 200, /v1/sessions lists session, 404 fallback OK
- [PASS] launcher.test.ts (35 ms): launcher: UI+assets served, traversal blocked, create->code, health proxy, close gated by admin token, launch honest on missing Arma OK
- [PASS] install.test.ts (12 ms): installer: detect, install, outdated detection, re-install, uninstall, failure paths, data dir, versionStr==EEM_VERSION OK
- [PASS] armamods.test.ts (6 ms): armamods: content-based preset id, parse 4 mods + ids + local/steam, lossless export round-trip, -mod= hardening (no @EEM-TEST, no shell metachars), local folder scan
- [PASS] pair_harness.test.ts (112 ms): pair harness: EEM_pair_cmd/pos/result channel round-trips, peer assertions hold against a stand-in engine
- [PASS] chaos.test.ts (3724 ms): chaos: latency+jitter, duplication (dedupe), reordering (gap buffer), loss (stall + repair) OK
- [PASS] gitops.test.ts (4459 ms): git: diff fields, state-diff revert, branch isolation+switch, clean merge, conflict report + fail/ours, name/role/delete rules OK
- [PASS] restart.test.ts (7171 ms): restart recovery OK

RESULT: all protocol-level tests pass