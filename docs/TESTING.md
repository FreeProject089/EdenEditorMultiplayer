# Testing — EEM

## 1. Automated (runs here, no Arma needed)

```powershell
node tests/run.ts            # FAST tier (default): what you run before every commit, ~40 s
node tests/run.ts --slow     # SLOW tier only: stress + the four scenarios at full size, ~15 s
node tests/run.ts --all      # both
node tests/run.ts --only=sync,gitops   # name substrings; --skip=stress; --list shows the plan
node tests/run.ts --json=out.json      # machine-readable timings (CI keeps them)
```

**The file list is derived, not written down.** `run.ts` picks up every
`tests/*.test.ts`; it used to hardcode fifteen names, so a new test file
silently never ran. A module opts into the slow tier by exporting
`slow: true` (a self-contained child-process file by carrying `@tier slow`).
A filtered run (`--only`, `--skip`) does not overwrite `RESULTS.md`.

**Exit codes and hang protection** (`tests/run.ts`):

- `0` all files passed, `1` at least one failed, `2` nothing was run: an
  `--only`/`--skip` token that matches no `tests/*.test.ts` file (each token is
  checked, so `--only=sync,typo` fails), a filter that selects nothing (a slow
  file under the fast tier says "needs --slow or --all"), or a crash.
- **Per-file timeout**: 120 s (fast) / 900 s (slow), overridable with
  `EEM_TEST_FILE_TIMEOUT_MS` / `EEM_TEST_SLOW_TIMEOUT_MS`. A file that exceeds it
  is reported `FAIL ... timeout after N ms; still open: Server, Socket x2` (the
  active handles, so the leak is named) and the run continues. A child-process
  file is killed.
- **Watchdog thread**: a synchronous spin or microtask livelock blocks the main
  thread, and then no timer can fire. A worker watches a heartbeat and, after
  20 s (`EEM_TEST_STALL_MS`) without one, prints `FAIL <file>: main thread
  blocked...` and kills the process; it also enforces a whole-run budget.
- `process.exit` at the end: a leaked socket or timer in one test cannot keep the
  whole run alive.
- No test file hardcodes a port. The shared server and every relay listen on
  port 0; a child-process file gets a free port from the harness in
  `EEM_TEST_PORT`.

The bug that made `--only=sync`/`chaos`/`scenarios` "never exit" was not an open
handle: `SimEden.connect` (tests/helpers.ts) put a frame that arrived before
`session.state` (presence) back into the same inbox it was reading, so
`ws.next()` returned it again forever, a microtask livelock that starved the
event loop, including the in-process server. It is fixed by parking such frames
in a local list; the watchdog above exists so the next one of this family is a
named FAIL at 20 s instead of a killed CI job.

| File | Covers |
|---|---|
| `tests/run.ts` | minimal runner (zero deps), starts real `server/src/index.ts` on ephemeral port; tiers, filters, `--json` |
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
| `tests/scenarios.test.ts` | **fast**: the four room shapes (many-users-good, bad-link, mixed, flappy) at small size, per-client links, verdict against the server digest |
| `tests/sync_chaos.test.ts` | **fast**: out-of-order, duplicated frames, delete-vs-modify and create-vs-delete races, several seeds each, judged against the server |
| `tests/stress.test.ts` | **slow**: room size (4..56), contention levels, a relayed good-link control, and the four scenarios at full size (50 LAN clients; bad-link; mixed tiers; reconnect storms) |
| `tests/coverage_sync.test.ts` | 0.4.4: mission attribute arrays and nested lists, non-default `Cfg3DEN >> Mission` sections, waypoint create with generic (`a.`) attributes, waypoint type change and links, through the real server |
| `tests/waypoint_order.test.ts` | 0.4.5: `wpIndex` on a waypoint create, the dense rank per group returned in `sync.full` and snapshots, append when absent (the digest is untouched) |
| `tests/waypoint_live_order.test.ts` | 0.4.6: the server replaces `wpIndex` by the authoritative rank (insert, concurrent insert at the same index, reorder, delete, undo wrapper, compaction, unknown branch, log bound), `wpIndex` bounds on `entity.transform`, two clients and a late joiner through the real server |
| `tests/crew_sync.test.ts` | 0.4.6: `x.crew` shapes and bounds, fold, not in the digest, `sync.full`, late join; `x.leader`, `x.baseColor`, `x.brush` named |
| `tests/tunnel.test.ts` | 0.4.5: cloudflared pin, hash checks after the download and before every start, fixed argv, refusals (no CSRF, foreign Origin), firewall helpers. No real binary is downloaded and no real tunnel is started |
| `tests/tunnel_exposure.test.ts` | 0.4.5: with no admin token, admin is granted only to a really local request (loopback socket and Host, no proxy header); limiters key on the forwarded client IP behind a local tunnel |
| `tests/scenarios.ts`, `tests/load.ts` | engines, not tests: the scenario runner and the older single-policy load harness |

### Multi-client scenarios (`tests/scenarios.ts`)

`tests/load.ts` applied ONE relay policy to every client, so it could not say
"20 people on a LAN and 3 on bad hotel wifi", which is the shape of every real
session. The scenario engine gives **each client its own link** (its own relay,
its own tier) and judges the room, not the clients:

| Scenario | Room | Link | Repair phase |
|---|---|---|---|
| `many-users-good` | 50 clients (16 in the fast tier) | LAN, direct, no relay | no: pure protocol convergence |
| `bad-link` | 4 clients (3) | 300 ms + 100 ms jitter + 5 % loss, both ways | yes |
| `mixed` | 12 clients (6): 3 LAN, 3 good, 3 avg, 2 bad, 1 awful | one tier per client | yes |
| `flappy` | 6 clients (4), 4 of them (2) cut every ~250 ms for 80 ms | good, but reconnect storms | yes |

Link tiers (`PROFILES` in `tests/relay.ts`, one-way figures): `lan` (no relay),
`good` 5+-3 ms, `avg` 40+-20 ms with a bandwidth cap, `bad` 150+-100 ms + 5 % loss
+ 64 KiB/s up, `awful` 300+-200 ms + 8 % loss + reorder + dup + 32 KiB/s up. The
relay implements latency, jitter, random loss (`lossPct`), duplication
(`dupPct`), reordering (`reorderPct`), a bandwidth queue (`bandwidthKBps`),
hard disconnects (`cut()`), and a live `setPolicy()` ("the link recovers"). Its
RNG is seeded, so a failing scenario replays.

**What every scenario asserts** (`ScenarioResult.ok`):

1. **convergence**: every client's state digest equals the SERVER's digest, which
   is the replay of the server's own op log (two equally wrong clients would
   agree with each other and still fail this);
2. **no lost op**: every op a client sent is in the server log;
3. **no duplicate op**: each `operationId` appears once in the server log, and no
   client applied one twice;
4. **no refused op**: any `error` frame the server sent is a failure with its
   code (a rejected op is not a slow op; the previous load harness sent
   `entity.attribute` with the wrong payload key, `name` instead of `key`, and
   every such op was refused while the run still "converged");
5. **bounded time**: settled within the scenario's budget.

It reports ops/s, apply latency p50/p95/p99 (origin send to remote apply),
commit latency (origin send to origin apply), bytes in/out, dropped/duplicated/
overtaking frames, reconnects, resubmits.

**Loss and repair, honestly.** Over TCP a frame is never lost; the relay drops
frames synthetically to model the Eden client's `callExtension` poll, which can
miss things. SimEden has no poll, so in scenarios with `repair` the harness plays
the part of `EEM_fnc_netPollTick` **after the link recovers**: it resubmits ops
that were never acked (idempotent by `operationId`), asks for the tail with
`sync.request`, and cold-rejoins on `resync.required`. A scenario that needs
repair and does not get it FAILS: the old bad-link case ran 20 s, reported
`converge=false` and passed; a stall is now a failure, not a footnote. Join
happens on a clean link (loss would only test the join timeout).

**SimEden limits found while building this** (harness, not product): its warm
reconnect adopts the snapshot without resetting the per-branch gap watermark, and
a cold join onto a snapshot with no tail leaves `lastSeq` at 0, so the next op
looks like a gap. The harness reconnects cold and sets `lastSeq` from the
snapshot revision (main-branch workloads, `seq == revision`). Whether
`fn_applyRemote.sqf` has the same hole is not known: only the engine autotest can
say.

Not simulated: rendering, the Eden engine. These numbers say the SERVER
converges; they say nothing about editor responsiveness with 40 people.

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

### One command: build, launch, verdict (`tools\test_game.bat`)

```powershell
tools\test_game.bat                  # build @EEM-TEST, install, launch Arma, wait for DONE
tools\test_game.bat --no-build --timeout 600 --isolate --verbose
tools\test_game.bat --dry-run        # print what would run, launch nothing
```

It runs `tools\build.bat --test` (which installs and compares built vs
installed bytes: a stale install would test yesterday's code), launches
`arma3_x64.exe -mod=@EEM-TEST -noSplash -skipIntro -world=empty -editor -noPause
-noPauseAudio -window -showScriptErrors`, then `tools/rpt_wait.cjs` tails the
newest RPT until `DONE pass=N fail=N skip=N` and kills the game. Exit code 0
means `fail=0` **and** no engine script error in the RPT (AGENTS.md: a DONE line
without an error is the only valid "works"); 1 covers a failing check, engine
errors, a timeout (Eden never opened / `@EEM-TEST` not armed), Arma exiting
before DONE, and a build failure. `-editor` + `-world=empty` skip the main menu,
island selector and world composition screen, so there is nothing to click and
no focus to lose; `-noLogs` is deliberately NOT passed (the RPT is the verdict
channel). `--isolate` uses a private `-profiles` dir so the run does not touch
your own profile or RPT. It does not start the EEM server (the autotest must
stay hermetic, and AT17 SKIPs). `tools/rpt_wait.test.mjs` proves the watcher can
produce every exit code without launching anything (`check.bat` runs it).
**This script has not been run against a real Arma here** (no display, and it
was not launched).

### What the next Arma run must settle (0.4.6, none of it has run)

`tools\test_game.bat`, then in the RPT:

| Check | Lines to look for |
|---|---|
| the order of a route and the rank read from `[group, index]` | `AT98a` to `AT98g`; `[EEM] wpRouteIndex: raw waypoint shape ...` (first use), `[EEM] wpRouteIndex: rank=N of M` |
| a mid-route insert is rebuilt | `[EEM] wpEnsureRank uuid=... want=... from=... rebuilt=N/M links=L ok=true` ; `ok=false` is followed by `READ-BACK MISMATCH` and the rebuild is off |
| a user reorder is seen | `[EEM] wpOrderOps: group ... reordered locally` |
| crew read / write | `AT99a` to `AT99f`; `[EEM] crewRead: raw fullCrew entry=...`; `[EEM] crewApply unit=... want=... now=... ok=...` ; a SKIP on `AT99d` says the engine does not seat an editor unit |
| undo inverses | `AT101a` to `AT101d` (pure state, should pass) |

Manual two-player steps: see the 0.4.6 notes (`docs/releases/v0.4.6.md`) and the final checklist of the change.

### Mission files (0.4.8): what the next Arma run, and the first two-PC run, must settle

Out of engine, already green: `node tests/run.ts --only=mfile` (server: `mfiles.test.ts`,
`mfile_session.test.ts`) and `python extension/mfile_selftest.py` (the DLL against the real server and
a scripted host: binding rules, 76 path vectors, upload, atomic write, backup, echo suppression, remote
delete, conflict markers and resolve, junction refused, a re-created session that knows no file, a
`Op%20T.Altis` folder).

One PC, `tools\test_game.bat`, in the RPT:

| Check | Lines to look for |
|---|---|
| the extension is the 0.4.8 one | `AT102.mfilePathRules` PASS, `AT103a.mfileStatusContract` PASS (cases in `fn_atMfile.sqf`, called by `fn_atCoverage`) |
| what Eden really returns (unmeasured) | `[EEM-AT] AT105 measured: getMissionPath=<...> missionName=<...>` and every `[EEM] mfileBind raw: getMissionPath=<...> missionName=<...>` |
| the save hook | `[EEM] init3DEN: OnMissionSave handler id=N` (N >= 0), then `[EEM] OnMissionSave - mission files: bind the saved folder` after Ctrl+S; if it never appears, the watcher line `[EEM] mission files: mission path changed (...)` must |
| the binding verdict | `%TEMP%\EEM_traffic.log`: `MFILE bind candidate <folder> -> BOUND` (or `missing` / `no mission.sqm` / `folder name is not <mission>.<world>`) |

Two PCs (A hosts, B joins), both on the same saved mission name `<name>.<world>`:

1. A: save the mission, host. A's log: `MFILE announce mission <name>.<world>`, then `SEND mfile.put ...` for
   each file of the folder (never `mission.sqm`). The dock line of A: `Mission files: N synced`.
2. B: join before saving: dock line `Mission files: save as <name>.<world> (N files)`. Save As that name:
   B's log `MFILE bind candidate ... -> BOUND`, then `RECV mfile.data ...` and `MFILE written <path> by A`.
3. A edits `init.sqf` and saves it in a text editor: within ~4 s B's log has `MFILE written init.sqf by A`;
   A's log has no `put` for the file B just received (echo suppression).
4. Both edit the same line, both save within 2 s: one side gets `conflict`, the file holds
   `<<<<<<< A` / `=======` / `>>>>>>> B` on both PCs, the dock says CONFLICT and, for a `.sqf`, an error
   toast. EEM > Mission files > Conflict: keep both: the markers disappear on both PCs.
5. B deletes a file A never touched: A's copy moves to `.eem-backup\<time>\`.
6. Turn `allowInit` off (host): `.sqf` changes stop travelling (`mfile-code-off` in the log), `.paa` / `.xml`
   still travel; the dock line ends with `, code needs allowInit`.
7. B: EEM > Mission files > Sync mission files on / off: off, edits of B are no longer sent and nothing is
   written into B's folder.

### Eden preview round trip (0.4.9): what the next Arma run must settle

Out of engine, already green: `node tests/run.ts --only=preview_resume` (a member silent during the
preview gets the ops made meanwhile from a second `session.join` on the same socket; a new socket with
the resume token re-enters the slot without the password; no token, a wrong token, another clientId or
a kicked member still need it). In-engine, the autotest covers what can be checked without leaving
Eden: `AT106` (map control not in the mission namespace), `AT107` (mirror), `AT108a/b` (restore keeps
a matching identity, drops a mismatched one), `AT109` (decision inert in a normal Eden), `AT110`
(Rejoin finds the session, never a left one), `AT111` (extension socket state). Cases in
`fn_atPreview.sqf`, called by `fn_atCoverage`.

A real Play and return cannot be autotested (the test runs inside the Eden it would close). Manual run,
two players in one session (or one player and `tools\test_live.bat`'s scripted peer), then in the RPT:

| Step | Lines to look for |
|---|---|
| Eden start | no `Variable 'eem_mapctrl' does not support serialization`; `[EEM] init3DEN: OnMissionPreview handler id=N, OnMissionPreviewEnd handler id=M` (N, M >= 0: the event names exist) |
| Play | `[EEM] preview: start (scriptStart|configStart) session=... joined=true ...`; then the preview's `[EEM] preview: preInit inside the preview mission, EEM stays passive` |
| the peer edits during the preview | nothing applied in the preview (no `apply rev=` between `Starting mission` and the return) |
| back in Eden | `[EEM] preview: back in Eden (configEnd|scriptEnd|dockLoad|dock), ...`; then either `the EEM runtime is gone ... running init3DEN in resume mode` (namespace replaced) or `the Eden state survived` (namespace kept): this line settles which one Eden does |
| identity | `[EEM] preview: restore: identities kept=K dropped: gone=G mismatched=X (of which no baseline record=U)` (X > 0 means Eden renumbered entities or an id had no baseline record; the heal repairs them) |
| transport | `[EEM] transport kept: the extension socket is up, no connect` (no `connect argv` in `EEM_traffic.log` at that time) |
| catch-up | `session.state ... lastApplied=<rev before the preview>`, then `apply rev=` for the peer's edits, then `[EEM] preview: resumed and drained at rev R, verify sent`; a `mismatch` is followed by `heal: N entities repaired` |
| Rejoin | Disconnect, then the dock button reads `Rejoin`; one click: `[EEM] rejoin (connect): session=... token=true` and the session again, no password prompt |

### Launch watchdog, main-menu screen, credits (0.5.0): what the next Arma run must settle

Autotest `AT112` to `AT116` (`fn_atLaunch.sqf`, called by `fn_atCoverage`): `intentRequest` and
`launchWatch` do nothing when no intent is pending, the main-menu screen refuses an empty or missing
terrain and leaves no intent, `RscDisplayEEMMain` (idd 313834) and `RscDisplayEEMAbout` (idd 313833)
exist, and the credits version has a source in `CfgPatches`. None of it has run in Arma.

Manual runs, then the RPT (AGENTS.md §4.27):

| Run | Lines to look for |
|---|---|
| Launcher Host / Join | `[EEM] intentRequest (apply): role=...` a few seconds after Eden opens; or `[EEM] stall: launch intent still pending ...` then `[EEM] intentRequest (watchdog): ...` |
| Main menu > EEM | `[EEM] mainOpen: EEM screen opened=true`; the status line goes from offline to connected; sessions listed with their terrain |
| Main menu > Host / Join / Open in Eden | `[EEM] main screen: ...`, then the same `intentEden` / `intentApply` lines as a launcher start |
| Help > About / Credits | the version line reads `Version <versionStr> - Early Access` (`[EEM] dockAboutLoad: ...`) |

### Addon review fixes: what the next Arma run must settle

Autotest `AT117` to `AT122` (`fn_atReview.sqf`, called by `fn_atCoverage`): `djb2hex` gives the
server's `djb2` values (it now works on 16-bit limbs, since SQF numbers are 32-bit floats), kind index
1 is `Group` (the restore deletes groups last), a parked waypoint follows a `waypointType` change,
`prefs.set` answers `mapMembers` and `pingSound`, a terrain refusal decided by the client keeps the
session id and credentials for "Stay here", and a "keep mine / theirs" merge with nothing pending
stops before sending. None of it has run in Arma.

Before the hash fix any digest line longer than three characters hashed differently from the server.
A matching hash is not yet a matching digest: `fn_milliStr` and `fn_valToJson` format numbers with
`str` (6 significant digits), so a coordinate of 1000 m or more is written `1.23457e+006` by the client
while the server writes `1234567`. Expect `[EEM] verify ok rev=...` only on a mission kept near the
origin until that is settled.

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
node security/pentest.mjs          # active protocol abuse test, see 5c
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

## 5b. Benchmarks and the comparison with the previous run

```powershell
node bench/scenarios.mjs --samples 5      # the four room shapes, real server, simulated links
node bench/load.mjs --samples 5           # scale + contention (also: node bench/bench.mjs load)
node bench/bench.mjs budget               # static per-frame budgets (enforced)
node bench/compare.mjs --prev <dir> --cur bench/results     # diff two measurements
```

Every result is written as JSON (`bench/results/*.json`, git-ignored, schema 2):
per scenario and metric the **median, p95, MAD, min, max and all samples** of N
repeated runs, after a discarded warm-up run. A single-shot sample on a shared
box is the same order as timer and GC noise: the old bench compared one sample
with one stored sample under a fixed +35 %, and on the machine that produced the
baseline 6 of 7 scenarios came out as "regressions" minutes later.

**The comparison rule** (`bench/stats.cjs`, `bench/compare.mjs`):

- needs N >= 5 samples on both sides, otherwise "insufficient", not a verdict;
- a change counts only if it exceeds the **noise band** (3 x MAD of either side,
  and a per-metric floor, e.g. 50 ms for convergence) **and** the relative
  threshold: **+35 %** = warning/regression, **+100 %** (2x) = failure;
- correctness is not compared, it is asserted: a scenario that failed its
  verdict, lost an op or applied one twice is a failure at any speed;
- a previous run from a different machine class (platform or CPU count) is
  reported but not enforced; no previous run at all is reported and the current
  run becomes the reference.

`bench/baseline.json` is a committed **per-machine** reference for local use
(`node bench/load.mjs` compares with it, `--update` rewrites it, `--strict`
fails on a 2x regression on the same machine class). CI does not use it: CI
compares with the **previous CI run** (see `docs/ci-cd.md` section 14).

Measured on the development machine (24 cpu, node 24), medians of 5:
`many-users-good` 50 clients 392 ms end to end (apply p95 79 ms, p99 81 ms, 765
ops/s, bounded by the think time of the simulated users); `bad-link` 4 clients
1.66 s (apply p95 1.5 s: the 300 ms links plus repair after the link heals);
`mixed` 12 clients 1.73 s (p95 1.3 s); `flappy` 6 clients 945 ms (p95 360 ms);
load scale 56 clients ~600 ms. These are facts about
that machine on that day; the comparison, not the number, is what CI enforces.

## 5b2. Performance on big missions

Two layers, and they measure different things.

**Protocol level (no Arma).** `node bench/bench.mjs session` replays 1000 creates
plus 1000 moves through the real server with two SimEden clients, paced like a
well-behaved client (the server drops messages past 200 msg/s sustained, burst
1500, `server.ts` MSG_PER_SEC / MSG_BURST: an unpaced replay lost 229 of 2000
ops). It prints ops/s and submit-to-peer latency and compares them with
`bench/perf-budget.json`. A 600-op version runs in the fast tier
(`tests/perf_session.test.ts`, loose floor). It says nothing about Eden itself.

**Engine level (RPT).** Eden's cost is only visible in the engine. Three
mechanisms write it down, all in the RPT:

```
[EEM-PERF] capture n=20 avgMs=41.3 maxMs=88.1 items=1012 backlog=0 debounce=0.25
[EEM-PERF] apply   n=20 avgMs=9.8  maxMs=12.4 items=14 backlog=212 debounce=0.25
```

- `capture`: one `captureDiff` (snapshotLocal + diff + send), `items` = baseline
  size. The debounce widens to 4x the last diff (cap 2 s), so the scan never takes
  more than about a fifth of the time.
- `apply`: one `drainInbox` frame. The budget is `EEM_drainBudgetSec` (12 ms) and
  at least one op always runs; `backlog` is what is left for the next frame. A burst
  of 500 remote ops should show `maxMs` near the budget and a shrinking backlog,
  never one 500-op frame.
- `EEM_perfEvery` (default 20) sets how many notes make one line.

Static budgets (`node bench/bench.mjs budget`) check that these hooks stay in
place. NOT done: true incremental capture (needs a change in snapshotLocal /
captureDiff, which diff only entities touched since the last tick).

## 5c. Active pentest (`security/pentest.mjs`)

```powershell
node security/pentest.mjs                    # 31 probes against a server it starts itself
node security/pentest.mjs --only=P11,P12
node security/pentest.mjs --strict           # known-open failures also exit 1
node security/pentest.mjs --server=<path>\server\src\index.ts   # negative control
```

ZAP and Nuclei can only GET; the protocol is a WebSocket, invisible to both.
The pentest starts a real server on 127.0.0.1 (temp data dir, admin token) and
asserts it stays up and **refuses**: oversized frames and headers claiming a
terabyte, malformed JSON, binary/reserved-bit/continuation frames, a JSON bomb,
hostile kinds, pollution-shaped ops and `Object.prototype` entity ids, identity
forgery (`op.clientId`, reusing a live member's `clientId`, adopting one without
joining then kicking/reconfiguring), password sessions (no/wrong password,
non-member ops, non-member `sync.request`/`snapshot.request`/`GET /v1/poll`),
huge identifiers, two `sessionId`s sharing one log file, `ui.query` authorisation
(contract C1), admin token gating, cross-origin `POST`, path traversal, 40 MiB
HTTP bodies, ping/op floods, 400 idle sockets, slowloris.

Statuses: `PASS`, `FAIL` (exit 1), `KNOWN-OPEN` (listed in
`security/pentest.known-open.json`: reported every run, exit 0, fix pending),
`ADVISORY` (a hardening suggestion, e.g. the admin token accepted in the URL),
`FIXED?` (listed as known-open but passes: delete the entry). A probe is never
weakened to pass; closing a gap means fixing the server and deleting the entry.

**It can fail**: run against `git archive HEAD server` (the server as committed
before the hardening work) it reports 18 FAIL of 31; against the hardened working
tree (2026-11-11) 30 pass, 0 known-open (`P10`, `toString`/`hasOwnProperty` accepted as
entity ids, was fixed in `validateOp`) and 1 advisory. A pentest that never failed would prove nothing. A
pass means these inputs were handled, not that other flaws do not exist.

## 5e. Click tests and the live test with the real game

### UI click tests (`tests/e2e/ui.e2e.mjs`)

```bash
node tests/e2e/ui.e2e.mjs                 # launcher + panel, 4 parallel child processes (~5-8 min)
node tests/e2e/ui.e2e.mjs --launcher      # or --panel, or --panel --shard=0/3
node tests/e2e/ui.e2e.mjs --serial        # one process, one browser (~30 min: slower than the CI cap)
node tests/e2e/ui.e2e.mjs --only=regex --verbose --json=out.json --shots=dir
```

No dependencies: headless Edge or Chrome (`EEM_E2E_BROWSER=<exe>` to override;
`EEM_E2E_ALLOW_NO_BROWSER=1` skips with exit 0 on a box without one, otherwise
no browser is exit 2) driven through `tests/e2e/cdp.mjs`, a DevTools client over
Node's built-in WebSocket. A real EEM server and the real launcher start on free
ports (never 8181), the launcher pointed at a throw-away "Arma 3" folder with
recorders for spawn / open-url / open-folder, so Play and "Open folder" are
observable and nothing real is touched.

* **Launcher**: every visible control of every screen (chrome, play, sessions,
  console, mods, setup, logs, docs, about) is clicked in a FRESH page load and
  must produce an observable effect: a request (a 5xx is a finding of its own),
  a DOM change beyond idle churn, a dialog, a navigation (link targets are
  fetched), a clipboard/storage write, a state change, or a page reload (the
  language button). Controls that appear as a result (dialogs) are clicked too.
  Named flows then assert the SERVER changed (host form -> a session with that
  title/visibility/maxPlayers exists; Play -> a `-mod=@EEM` line is recorded; mods
  enable/disable reaches the launch line; the console shows the server's branches
  and snapshot; every docs entry opens a document). The docs list (~60 similar
  entries) is sampled in the sweep and fully covered by that flow.
* **Panel** (`addon/ui/panel.html`): a fake `A3API` records every `CALL name {args}`;
  `tests/e2e/sqf_shim.mjs` plays the SQF side (K5 calls -> the same frames the
  addon sends) against the real server. Three states are swept: offline,
  connected without a room, inside a room. A control that declares
  `data-act="call:NAME"` must produce that CALL.
* A DEAD control (renders, does nothing), a BROKEN one (request 5xx / page
  exception) or a failed flow fails the run (exit 1); a hard cap
  (`EEM_E2E_TIMEOUT_MS`, default 20 min) kills a hung page (exit 3). Progress is
  printed per scope and every 10 controls; one control gets `EEM_E2E_STEP_MS`
  (30 s) and one retry from a fresh page when the renderer stops answering, and
  every CDP call has a 12 s timeout. Browser, servers and temp dirs are removed
  on every exit path (pass, fail, timeout, SIGINT/SIGTERM, a crashed child).

(The in-Eden interface has been the native dock since 0.4.1, wired and checked by `tools/check_dialog.cjs`; this suite drives the launcher UI and the HTML panel.)

What it does NOT prove: that CT_WEBBROWSER in Arma renders the panel, or that the
real SQF answers the way the shim does. The shim is a stand-in written from the
K5 contract; a divergence there is invisible to this suite.

CI: `.github/workflows/e2e.yml` (windows-latest, Edge preinstalled).

Three harness bugs that produced false findings, fixed (so a DEAD is now a real one):

* the shim advertised `caps: ['frag']` on join/create, so the server answered
  `session.state` in fragments the shim never reassembled: every "join a room"
  flow looked dead, and the git/snapshot flows after it failed for lack of a room;
* `__eemPick` never removed the `data-e2e=target` marker from the parent controls
  clicked during replay, so the effect of a typed field was read from the wrong
  element ("no value typed" on five perfectly working fields);
* replay now waits 900 ms after a parent click (Retry connects, the view redraws).

`scenarios.test.ts` "flappy did not converge": not reproducible on the current
tree (5 consecutive runs, then 3 concurrent runs under browser load, all green);
no server defect was demonstrated, so the test was not weakened.

### Live test with the real game (`tools\test_live.bat`)

```bat
tools\test_live.bat --dry-run        REM nothing of Arma launched; a SimEden stands in for the game
tools\test_live.bat                  REM the real thing: server + FakePeer + Arma with @EEM and -editor
```

**Without `--dry-run` (or `--no-arma`) this LAUNCHES ARMA.** `tools/test_live.cjs`
starts the EEM server (scratch data dir, port 8090 by default because that is
what the Eden panel offers; `--port N`, 8181 refused), starts
`tests/e2e/fake_peer.ts`, then launches Arma with `-mod=@EEM` (the production
mod, never `@EEM-TEST`; it refuses if `@EEM` is not installed or Arma already
runs) and the same `-editor -world=empty ...` flags as `test_game.bat`. It does
not build: run `tools\build.bat` first. Everything it started is stopped on exit.

FakePeer joins the session the real Eden hosts (it waits for a public lobby, or
`--session ID`), then loops: creates a crate and a soldier, moves the crate three
times, rotates it, moves the soldier, deletes both; meanwhile it sends presence
(orbiting camera, selection, editing marker, name FakePeer, orange) at under 4 Hz
and prints every op and presence change it receives from the real Eden.
Since K7 it also selects the crate (presence selection), then streams a 3 s
drag as `live.update` phase `drag` at 10 Hz along a path, `end`, and the committed
`entity.transform`; it prints `<- live <name> drag|end ...` for every `live.state`
it receives. **The human checks**: in Eden, Tools > EEM, host a lobby: a peer named
FakePeer, its camera, its selection halo, a crate that appears, moves and disappears,
and a ghost in FakePeer's colour gliding during the drag. The other direction: select
and drag something in Eden; the peer log prints `<- presence Eden ... selection`
and `<- live Eden drag` lines. `test_live.bat` prints these instructions in French.
`tests/live_peer.test.ts` covers the K7 relay: relay to other members only, no
revision and no op, sanitising, 32-item cap, per-client rate limit, non-member refused.

`--dry-run` runs the very same server and peer processes with a `SimEden` in place
of Arma and asserts both directions (also `tests/live_peer.test.ts`, in the fast
tier). It proves the harness works, so silence in the real Eden points at Eden;
it proves nothing about Eden itself.

### Two real instances on one PC (`tools\test_duo.bat`)

```bat
tools\test_duo.bat --dry-run   :: no Arma: two SimEden stand-ins play A and B (proves server leg + verdict code)
tools\test_duo.bat             :: server + 2 x arma3_x64.exe, @EEM, -name=EEMDUO_A / EEMDUO_B, -world=VR -editor -window
tools\test_duo.bat --manual    :: server + intents only; you start both Arma (commands printed)
```

Each instance gets its own `-profiles=<scratch>\prof_a|prof_b` (own profile AND own RPT), so the two
cannot share `profileNamespace` (clientId / resume token / name / colour). The script tails both RPTs
and the server log and exits 0 / 1 (4 = environment). It checks: both joined the SAME session with
different clientIds, the server saw 2 players at once, the create / move / move-back / delete cross both
ways with the same uuid, presence seen both ways, no "could not be loaded", no script error, no XML error.

The two instances use persistent profile dirs `%LOCALAPPDATA%\EEM\duo-profiles\a|b` (not scratch dirs), so Arma's first-run Welcome screen appears at most once: on the very first real run click CONTINUE once in each window. Each intent is `%LOCALAPPDATA%\EEM\intents\EEMDUO_A|B.json`, found by the extension through `profileName`; only RPTs newer than the run start are read.

Contract with the addon (the exact text lives at the top of `tools/test_duo.cjs`):

* Launch intent: one file per profile, `%LOCALAPPDATA%\EEM\intents\<profileName>.json`
  (`--intent-dir` overrides): `{v:1, action:"host"|"join", url, sessionId, title, visibility, world, name,
  color, openEden:true, scenario:"duo-a"|"duo-b", createdAt, ttlSec, nonce}`. The addon reader must enforce createdAt+ttlSec, delete the file after reading, sanitise profileName (no separators or `..`) and echo `nonce=` in `joined`; the verdict checks it. Profiles are `EEMDUO_A`/`EEMDUO_B`. The script
  deletes both at start and exit. B's `sessionId` is the real id found in `/v1/sessions` after A hosts.
* Scenario (only when `scenario` is `duo-a`/`duo-b`), log lines `[EEM-DUO] <a|b>.<event> k=v`:
  `joined sid= me=`, `saw-presence name=`, A `create uuid=`, B `saw-create`, `move`, A `saw-move`,
  B `moveback`, A `saw-moveback`, A `delete`, B `saw-delete`, both `selected uuid=`, then `DONE ok=1|0`
  (`FAIL step=` on a 60 s step timeout). A creates only after it has seen B in presence.
* Without the addon side the script still runs as a manual test; the verdict then says no `[EEM-DUO]` lines.

Not verified from here: the real Arma run, the second instance actually starting alongside the first,
and `-posX/-posY/-resX/-resY` tiling (Arma ignores flags it does not know).

## 5d. Every command, what it proves and what it does not

| Command | Time | Proves | Does NOT prove |
|---|---|---|---|
| `tools\check.bat` | ~1.5 min | the whole structural gate: fast tier, `tsc`, module shape, SQF/config lint, dialog wiring (+ its self-test), idc uniqueness, theme/i18n/generated files (`gen_panel --check`), the panel bridge contract (`panel_bridge.test.mjs`), dialog geometry (`config_geometry.py`, needs python), versions, security gate tests, budgets, encoding | that the addon works in Arma. Four times out of five a green check meant "the structural checks pass" |
| `node tests/run.ts` | ~45 s | protocol and server behaviour over real WebSockets against the real server: ordering, dedupe, conflicts, snapshot/replay equivalence, lobby, admin, hardened HTTP surface, restart recovery, launcher HTTP surface, fast scenarios (server digest is the oracle) | SQF, Eden, the panel in a real CT_WEBBROWSER, `callExtension` framing |
| `node tests/run.ts --slow` | ~15 s | the four room shapes at full size (50 LAN clients, bad link, mixed tiers, reconnect storms) and room-size/contention sweeps converge within loose measured budgets | a fixed capacity number: budgets are measured on one machine and deliberately loose |
| `node tests/run.ts --only=x` | seconds | one file, self-terminating; exit 2 if `x` matches nothing | the interaction with other files (they share one server) |
| `node bench/bench.mjs budget` | <1 s | static counts that were real regressions: one table build, poll throttle, EachFrame handlers, table size, panel size | any timing |
| `node bench/scenarios.mjs --samples 5`, `node bench/load.mjs --samples 5` | ~1-3 min | median/p95 of N runs per scenario, compared with the previous run with a noise band; correctness (converged, no lost or duplicate op) asserted at any speed | absolute performance of the mod: it measures the SERVER with simulated clients, on whatever machine ran it |
| `node security/pentest.mjs` | ~1 min | a locally started server refuses protocol abuse (see 5c) | that other flaws do not exist; only inputs listed were tried |
| `node security/gate.test.mjs`, `semgrep-sqf.test.mjs` | seconds | the security gate and the SQF text rules decide correctly, in both directions | that the code is secure: they test the gate, not the code |
| `tools\test_game.bat` | 3-15 min | a real Eden loads `@EEM-TEST`, runs the autotest to its `DONE pass=N fail=N skip=N` line and the RPT holds no engine script error; exit 0/1 | that the dialog or panel RENDERS (only a screenshot says that); AT17 (pair) is SKIP without a second client; the server is not started |

**The relay scenarios prove server convergence, not Eden client behaviour.**
`tests/scenarios.ts`, `tests/sync_chaos.test.ts`, `tests/chaos.test.ts` and
`bench/scenarios.mjs` drive `SimEden`, a Node stand-in that mirrors the gap
buffer and dedupe of `fn_applyRemote.sqf`, through `tests/relay.ts`, whose loss,
reordering and duplication are synthetic (TCP does neither). "Repair" is a
stand-in for `EEM_fnc_netPollTick`. So a green scenario says: the server's log
and digest converge under those faults and no operation is lost or applied
twice. It says nothing about whether the real SQF client does the same; that is
the autotest's and the manual Eden tests' job.

**Where each runs.** The Windows job (`tools\check.bat`) runs everything above
except the slow tier, bench and pentest. The Linux job runs the fast tier
without `install`, `launcher` and `armamods` (they build fake Windows Arma trees
and are Windows behaviour), plus `tsc`, module shape, the RPT-watcher self-test
and the static budgets. It has not been run on Linux by the author (the
repository is developed on Windows): a red first run there is a portability
finding. Slow tier, bench and pentest run on `main`, nightly or on request.

## 6. What is verified in this environment vs not

- VERIFIED HERE: revision ordering, broadcast, dedupe, snapshot fold
  equivalence, reconnect catch-up, conflict ordering rules, echo-loop freedom,
  lobby (codes/roles/permissions/mods/test flow/kick/close), restart recovery,
  fault injection (latency/dup/reorder/loss), launcher HTTP surface, and the
  Phase 12 git layer (diff/revert/branches/merge) at protocol level
  (see `tests/RESULTS.md`, generated by `run.ts`).
- NOT RUN IN ARMA since 0.4.1: the autotest cases `AT95a` to `AT97b` (0.4.4 and 0.4.5: mission attribute coverage, waypoint type, client code gate `AT95c`) pass the structural linters only. The Windows Firewall dialog and a real cloudflared tunnel were not exercised either (`tests/tunnel.test.ts` uses fakes).
- UNVERIFIED — requires Arma 3 Eden runtime test: SQF syntax execution,
  handler firing sets, rotation/attribute encoding fidelity,
  drag-coalescing tuning, perf with 1000+ entities, and the engine checks still
  failing above (four at the last real run). The `callExtension` transport is no
  longer in this list: it was observed working in a real session
  (`docs/3DEN_API_AUDIT.md` §11).
