# Testing — EEM

## 1. Automated (runs here, no Arma needed)

```powershell
node tests/run.ts
```

| File | Covers |
|---|---|
| `tests/run.ts` | minimal runner (zero deps), starts real `server/src/index.ts` on ephemeral port |
| `tests/helpers.ts` | WS frame codec + client shim, op factories, `waitFor`, `assertConverged` |
| `tests/sync.test.ts` | 2-client create→move→rotate→delete convergence; 3-client fan-out; join-during-edit; leave-during-edit |
| `tests/echo_loop.test.ts` | self-ack not re-applied; duplicate `operationId` dropped; echo of own op never re-emitted (loop-freedom) |
| `tests/reconnect.test.ts` | catch-up `153→180` path; trimmed-history `resync.required` → snapshot path |
| `tests/conflicts.test.ts` | concurrent transform (LWW determinism); delete-vs-modify (delete wins, undo resurrects); attr-vs-transform merge |
| `tests/snapshot.test.ts` | snapshot + incremental ops == full op replay (fold equivalence) |
| `tests/lobby.test.ts` | codes, password, capacity, roles, permissions, ready, versions, mods, test flow, kick, close |
| `tests/admin.test.ts` | `/admin/` page reachable (no redirect loop), admin JSON API, `/v1/sessions`, 404 fallback |
| `tests/chaos.test.ts` | latency+jitter, frame duplication, reordering (gap buffer), loss (stall + repair) via `tests/relay.ts` |
| `tests/gitops.test.ts` | Phase 12: `diff` fields, state-diff `revert` (digest-exact), branch isolation + `switch`, clean merge, conflict report with `fail`/`ours`, name/role/delete rules |
| `tests/pair_harness.test.ts` | the AT17 pair-test channel (`EEM_pair_cmd`/`_pos`/`_result`) against a stand-in engine |
| `tests/launcher.test.ts` | launcher UI+assets served, static-route traversal blocked, create→code, health proxy, close gated by admin token, honest 400 on missing Arma |
| `tests/restart.test.ts` | standalone: kill -9 + restart, JSONL recovery, client catch-up |

### Fault injection (`tests/relay.ts`)

A TCP-level WebSocket relay sits between client and server and schedules each
direction's frames independently. Faults are provably applied — every scenario
asserts on the relay's own counters (`stats.duplicated > 0`, `stats.dropped > 0`,
genuine out-of-order arrival) so a scenario can never silently degenerate into
a no-op.

Honest framing, per Note.md Phase 13:

| Fault | Physical over TCP? | What the test actually proves |
|---|---|---|
| latency + jitter | yes | 3 clients converge at 40 ms ± 60 ms one-way; no loop-freedom regression |
| reordering | **no** (TCP is ordered) | The client's **gap buffer** really reorders a genuinely out-of-order arrival and converges |
| duplication | **no** | Idempotence: a duplicated `op.submit` does not create a 2nd revision (server `operationId` dedupe); a duplicated `op.broadcast` is not applied twice (client seen-set) |
| loss | **no** (TCP retransmits) | **Documented boundary**: the protocol has no repair/NACK path, so a lost `op.broadcast` *stalls* that client at `lastApplied` with the op stuck in `pending`. The test asserts the stall, then asserts that a `sync.request` tail-fetch repairs it. |

The loss boundary is not academic: the Eden client is **not** a TCP stream — it
polls through `callExtension` (`EEM_fnc_netPollTick`), so gaps are plausible
there. Closing that gap would need a `sync.required`/NACK on a stalled
`lastApplied`, which does not exist yet.

All tests use **real sockets** against the real server (protocol-level truth).
Simulated Eden adapters implement the exact client rules from
`addon/functions/fn_applyRemoteOp.sqf` (ordered apply, self-ack skip, gap buffer).

## 2. Eden engine autotest (Arma 3 2.22.154045, run in a real Eden session 2026-09-27)

Packed with `tools/pack_pbo.py --force-autotest` into `@EEM-TEST`. Open any Eden
scenario → the suite runs and logs `[EEM-AT]` lines to
`%LOCALAPPDATA%\Arma 3\arma3_x64_*.rpt` (+ systemChat).

Latest real run:

```text
[EEM-AT] DONE pass=23 fail=3 skip=1 failed=["AT6c.gapOrder","AT15b.redone","AT16b.missionRestore"]
```

`skip=1` is AT17, which skips when no second client is attached. **Three checks
still fail** — current diagnosis in `docs/3DEN_API_AUDIT.md` §11/§11b, which
records the seven engine defects found so far plus the most damaging one:
`EEM_fnc_setAttrSafe` threw on `if (_this select 3)` (nil when called with three
arguments), so every remote transform and attribute was silently a no-op. The
engine itself is fine — AT18 sets a position by raw `set3DENAttribute` and
passes, AT18b does the same through the wrapper and fails.

Covers: AT1 create · AT2 getAttr+unwrap · AT3 setAttr · AT4/AT4b snapshot+shape ·
AT5 delete · AT6a–e ordered remote apply incl. gap buffering, idempotency,
no-echo · AT7 mission attrs · AT8 selection filters · AT9 Sync add/remove ·
AT10 `OnHistoryChange` · AT11 JSON codec · AT14/AT15 collaborative undo/redo ·
AT16 snapshot restore · AT12/AT13 menu + dialog · AT17 pair test.

To drive it unattended: `tools/wincap.ps1` (capture the accelerated window via
`PrintWindow`+`PW_RENDERFULLCONTENT`) and `tools/winclick.ps1` (click the
"ÉDITEUR" main-menu tile). Run with no EEM server listening — a live server
perturbs the synthetic-op suite, which must stay hermetic.

Production `@EEM` ships the same file inert (runs only when the mission
attribute `EEM_autotest == 1`).

### AT17 — pair test (real second client)

The autotest above is **single-client**: it feeds remote ops in synthetically.
AT17 is the one step that needs a real peer — one Eden instance plus
`node tests/eden_pair.ts`. It waits for a peer to publish `EEM_pair_cmd`, then
checks that the engine applied that peer's `entity.create`, that the position
round-tripped, and that the op was not echoed back. It reports `SKIP` (never
`FAIL`) on a solo run, so a plain autotest still ends at `pass=16 fail=0`.

Full procedure, channel contract and the verified/unverified split:
`docs/PAIR_TEST.md`.

## 3. Manual Eden runtime (requires Arma 3)

Checklist + snippets: `tests/eden_manual/EDEN_MANUAL_TESTS.md`.
T1 create/move/rotate/delete round-trip · T2 echo-loop (remote apply emits no
local op) · T3 drag coalescing · T4 undo labeling · T5 reconnect · T6
connections · T7 mission attributes. Each snippet prints PASS/FAIL; results
must be pasted into the PR — never claimed without running.

These still require a human driving **two** Eden GUIs (drag, Ctrl+Z, network
disconnect). AT17 automates the part that can be automated; T1–T7 remain
manual by nature.

## 4. Typecheck (no Arma, no sockets)

```powershell
cd server
npm run typecheck   # tsc --noEmit, strict; covers server/src + tests + launcher/src
```

Runtime stays dependency-free: TypeScript runs via Node >= 22.18 native
type-stripping (erasable syntax only — no enums, no parameter properties,
CommonJS `require` kept). `typescript` + `@types/node` are devDependencies.

## 5. Security suites (no Arma, no sockets, no network)

```powershell
node security/gate.test.mjs        # 23 tests
node security/semgrep-sqf.test.mjs # 24 tests
```

`gate.test.mjs` proves the security gate itself is correct before the gate is
trusted: LOW/INFO never block, thresholds are honoured per tool, secrets block
regardless of severity, and a **missing or unparseable report is a failure**,
not a pass.

`semgrep-sqf.test.mjs` covers the SQF ruleset, and it is the less obvious of
the two. Semgrep has no SQF language, so `security/semgrep-sqf.yml` is
`generic` + `pattern-regex`: **text** rules. A text rule that reports nothing is
indistinguishable from a broken text rule, so the tests assert both directions
— it must fire on the defect that actually shipped, and stay silent on the
corrected form.

Adding an SQF rule means adding its two tests. A rule without a test is
unverified, and a false positive teaches people to ignore the tool. Two real
mistakes were already caught this way: a test-side YAML reader that did not
strip single quotes (so **no** rule matched), and an inverted rule that flagged
the 9 correct `set3DENMissionAttribute` calls in the tree.

## 6. What is verified in this environment vs not

- VERIFIED HERE: revision ordering, broadcast, dedupe, snapshot fold
  equivalence, reconnect catch-up, conflict ordering rules, echo-loop freedom,
  lobby (codes/roles/permissions/mods/test flow/kick/close), restart recovery,
  fault injection (latency/dup/reorder/loss), launcher HTTP surface, and the
  Phase 12 git layer (diff/revert/branches/merge) at protocol level
  (see `tests/RESULTS.md`, generated by `run.ts`).
- UNVERIFIED — requires Arma 3 Eden runtime test: SQF syntax execution,
  handler firing sets, rotation/attribute encoding fidelity,
  drag-coalescing tuning, perf with 1000+ entities, and the engine checks still
  failing above (four at the last real run). The `callExtension` transport is no
  longer in this list: it was observed working in a real session
  (`docs/3DEN_API_AUDIT.md` §11).
