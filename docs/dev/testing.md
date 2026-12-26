# Testing

!!! abstract "In short"
    Only an engine run proves addon behaviour: an autotest `DONE` line with no script error in the RPT. Every other
    layer proves the server, the protocol or the static shape of the code. Run `tools\check.bat` before you push.

## Which test proves what?

Pick the layer that covers your change. Only the last five need Arma.

| Layer | Command | Needs Arma |
|---|---|---|
| Protocol and server | `node tests/run.ts` | no |
| Typecheck | `cd tests && npm ci`, then `./node_modules/.bin/tsc --noEmit -p tsconfig.json` | no |
| Rust crates | `cargo test` in `server-rs`, `eem-common`, `app-native` | no |
| Static checks | `tools\check.bat` | no |
| Security | `node security/gate.test.mjs`, `node security/semgrep-sqf.test.mjs`, `node security/pentest.mjs` | no |
| Benchmarks and capacity | `node bench/capacity.mjs --quick` | no |
| Engine autotest | `tools\test_game.bat` | yes |
| Live test with a scripted peer | `tools\test_live.bat` | yes |
| Two instances on one PC | `tools\test_duo.bat` | yes |
| Pair test | `node tests/eden_pair.ts` | yes |
| Manual Eden checklist | `tests/eden_manual/EDEN_MANUAL_TESTS.md` | yes |

<a id="protocol-and-server-tests"></a>

## How do I run the protocol and server tests?

Run `node tests/run.ts` before every commit. It runs the fast tier against the Rust server.

```powershell
node tests/run.ts                       # fast tier, before every commit
node tests/run.ts --slow                # slow tier only: stress and full-size scenarios
node tests/run.ts --all                 # both tiers
node tests/run.ts --only=sync,gitops    # name substrings; --skip=stress; --list prints the plan
node tests/run.ts --jobs=1              # one file at a time (default: up to 4 in parallel)
node tests/run.ts --verbose             # stream every file's output (default: shown only on failure)
node tests/run.ts --json=out.json       # timings for scripts; --results=file.md writes the report elsewhere
```

Each output line shows PASS, SKIP or FAIL, the time and the file. A failure prints the end of that file's output.

The summary lists the ten slowest files, the files that ran nothing (a message starting `SKIP`), and the files that
left temp files behind.

### How does the runner keep files apart?

Each `tests/*.test.ts` runs in its own process, with its own server on a free port and its own temp folder. A file
that hangs or leaks cannot poison the next one.

| A file is | How it runs |
|---|---|
| a module (`module.exports = { test }`) | it is handed that server's port |
| a script with no `module.exports` | judged by its exit code, with a free port in `EEM_TEST_PORT` |

| Marker in the file | Effect |
|---|---|
| `slow: true` in `module.exports`, or `@tier slow` | puts it in the slow tier |
| `@serial` | runs it alone after the parallel pool, for timing-sensitive files |

### Which server, exit codes and timeouts does it use?

The Rust server, `server-rs/target/release/eem-server.exe`. The runner builds it with `cargo build --release` when it
is missing, and copies it to its temp folder so a running suite never locks the file cargo writes.

| Setting | Value |
|---|---|
| Server | the Rust server; the Node server it replaced was retired in 0.7.0, and `--node` with it |
| No server binary | exit 2 with a clear message when cargo cannot build it |
| `tests/RESULTS.md` | rewritten by a full, unfiltered run on the default binary only; not by a filtered run or `EEM_SERVER_BIN` |
| Exit codes | 0 all passed, 1 a file failed, 2 nothing ran (a filter that matches no file, a bad argument, or a crash) |
| Per-file timeout | 120 s fast, 900 s slow (`EEM_TEST_FILE_TIMEOUT_MS`, `EEM_TEST_SLOW_TIMEOUT_MS`) |
| Stall watchdog | fails a file whose main thread is blocked for 20 s (`EEM_TEST_STALL_MS`): a synchronous spin, a catastrophic regex, a microtask livelock |

<a id="another-server-binary"></a>

### How do I run the suite against another server binary?

Set `EEM_SERVER_BIN` to that executable (`tests/server_target.ts`). `EEM_SERVER_ARGS` adds leading arguments, and
`EEM_SERVER_OPTS` passes test knobs that have no flag, as JSON.

```powershell
$env:EEM_SERVER_BIN = "C:\path\to\copy\eem-server.exe"
node tests/run.ts
```

!!! warning "Copy the binary first"
    Copy it out of `server-rs/target` before pointing the suite at it. On Windows a running copy locks the file,
    and the next `cargo build` fails in a way that looks like a toolchain problem.

Every run tests the binary only through the wire, HTTP and its command line. `SimEden` folds ops with the reference
model in `tests/lib/model.ts`, and the Rust unit tests cover what the wire cannot reach (each ported test names them in
a comment).

<a id="main-files"></a>

### Which test file covers what?

`tests/helpers.ts` holds the shared parts; each other file covers one area.

??? info "Main test files"
    | File | Covers |
    |---|---|
    | `tests/helpers.ts` | WebSocket codec, the `SimEden` client, op factories, `waitFor`, `assertConverged` |
    | `sync.test.ts` | create, move, rotate, delete across 2 and 3 clients; join and leave during edits |
    | `echo_loop.test.ts` | self-ack, duplicate `operationId`, no echo re-sent |
    | `reconnect.test.ts` | catch-up from `since`, `resync.required` and the snapshot path |
    | `conflicts.test.ts` | concurrent transforms, delete against modify, attribute against transform |
    | `snapshot.test.ts` | a snapshot plus the tail equals a full replay |
    | `lobby.test.ts` | codes, passwords, capacity, roles, versions, mods, kick, close |
    | `gitops.test.ts` | diff, revert, branch isolation and switch, merge strategies |
    | `branch_members.test.ts` | members on different branches: ops, presence, locks, merges |
    | `data_loss_guards.test.ts` | calm automatic snapshots, restore that removes most entities, bulk merge choices |
    | `trigger_sync.test.ts` | trigger and marker rotation sent as three values over the wire |
    | `chaos.test.ts`, `sync_chaos.test.ts` | latency, duplication, reordering, loss, judged against the server |
    | `scenarios.test.ts`, `stress.test.ts` | the four room shapes, small (fast) and full size (slow) |
    | `restart.test.ts` | kill and restart, JSONL recovery |
    | `mfiles.test.ts`, `mfile_session.test.ts` | mission files: paths, merges, conflicts, branches |
    | `preview_resume.test.ts` | rejoin after an Eden preview, on the same socket and with the resume token |
    | `tunnel_exposure.test.ts` | admin only for really local requests behind a tunnel |
    | `seat_proof.test.ts` | a member back through another address: relay, tunnel address, project copy (`seat.prove`) |
    | `pump_contract.test.ts` | every SQF function of the frame pump has a caller |
    | `admin_auth.test.ts` | every admin route: the token opens it, no credential, a wrong token or a join code never gets a 2xx |
    | `protocol_compat.test.ts` | protocol v:1 is additive: an unknown kind keeps the connection, unknown fields are ignored |
    | `pair_harness.test.ts` | runs `tests/eden_pair.ts` against a stand-in for AT17: passes on a good verdict, fails on a bad one |

<a id="what-a-test-here-is"></a>

### What makes a test worth adding?

It fails for a regression someone could really make, and you have seen it fail. Break the behaviour once, in a copy,
and watch it go red.

- It goes through a real interface: the wire, HTTP, a function call with real inputs, a generated file.
- A string search in a source file is not a test, unless it pins a contract between two languages or a failure listed in AGENTS.md. Then its message names the file and what to do.
- Not here: a constant has its value, a fixture is what it is, a file mentions a word, a key exists when a generator already fails without it, a snapshot anyone would just update.
- No fixed path, port or sleep: use `tmpDir()` and `until()` from `tests/helpers.ts`, a free port, and await the frame. No dependence on another file or on order. Random data is seeded.
- A failure shows what was expected and what came. A long file names the step that failed.
- A test that cannot run says so with a message starting `SKIP`, never a silent pass.

<a id="scenarios-and-fault-injection"></a>

### How do the scenarios test bad networks?

`tests/scenarios.ts` gives each simulated client its own link and judges the room against the server.

| Scenario | Room | Link |
|---|---|---|
| `many-users-good` | 50 clients (16 in the fast tier) | LAN |
| `bad-link` | 4 clients (3) | 300 ms, 100 ms jitter, 5 % loss |
| `mixed` | 12 clients (6) | one link quality per client |
| `flappy` | 6 clients (4), some cut every 250 ms for 80 ms | reconnect storms |

Each scenario asserts that every client digest equals the server digest, and that no op is lost, duplicated or
refused. `tests/relay.ts` is a seeded TCP relay with latency, jitter, loss, duplication, reordering, bandwidth caps
and cuts, so a failure replays exactly.

These tests prove that the server converges. They do not prove that the SQF client behaves like `SimEden`.

<a id="rust-crates"></a>

## How do I test the Rust code?

Run `cargo test` in `server-rs`, `eem-common` and `app-native` whenever you touch Rust. No CI job runs these tests.

| Crate | What its tests cover |
|---|---|
| `server-rs` | protocol and admin routes |
| `eem-common` | the report builder and its scrub cases |
| `app-native` | the tunnel pin, hashing and paths |

CI only builds `eem-server` and runs `cargo check` on `eem-common` (from `tools\check.bat`). The cross-language check
of the server is the `EEM_SERVER_BIN` run [above](#another-server-binary).

<a id="static-checks"></a>

## What does `tools\check.bat` run?

Every fast check, in one command: run it before you push. `--slow` adds the slow tier, `--pentest` the active
protocol pentest (`security/pentest.mjs`).

??? info "Every check in `tools\check.bat`"
    | Area | Checks |
    |---|---|
    | Protocol | the fast tier of `tests/run.ts` |
    | Types and shape | `tsc`, `tools/module_shape.cjs`, `cargo check` of `eem-common` (skipped when cargo is not on PATH) |
    | SQF and config | `tools/sqf_lint.cjs`, `tools/config_lint.cjs` |
    | Dialogs | protocol kinds (`tools/check_protocol_kinds.cjs`), `tools/check_dialog.cjs` and its `--selftest`, idc uniqueness (`tools/check_idc.cjs`) |
    | Theme and text | `tools/theme.test.mjs`, `tools/i18n.test.mjs`, `node tools/gen_i18n.cjs --check` |
    | Installer env | `tools/bi_env.test.cjs` (the BetterInstaller rebuild environment) |
    | Mod addons | `tools/compat_lint.cjs`, `node tools/gen_compat.cjs --check` |
    | Generated and copied files | `tools/dock_geometry.cjs`, `node tools/sync_assets.cjs --check` |
    | Extension DLL | `node tools/prebuilt_dll.cjs` and its `--selftest` |
    | Markdown and versions | `tools/markdown.test.mjs`, `tools/version.test.mjs`, `tools/version.selftest.cjs` |
    | Security | `security/gate.test.mjs`, `security/semgrep-sqf.test.mjs`, `security/deps.test.mjs`, `security/deps.mjs` |
    | Autotest watcher | `tools/rpt_wait.test.mjs` |
    | Budgets and encoding | `node bench/bench.mjs budget`, `tools/check_encoding.cjs` |

<a id="benchmarks-and-capacity"></a>

## How do I measure performance?

Run the benches, then compare with the previous results. Results are JSON in `bench/results/`.

```powershell
node bench/scenarios.mjs --samples 5      # the four room shapes
node bench/load.mjs --samples 5           # scale and contention
node bench/bench.mjs budget               # static per-frame budgets
node bench/compare.mjs --prev <dir> --cur bench/results
```

A change counts only once it clears the noise band (3 times the MAD, with a per-metric floor) and the relative
threshold: +35 % warns, +100 % fails.

### How do I find how many users a server holds?

Run `bench/capacity.mjs`. It starts the server in its own process and drives real WebSocket clients from 8 worker
threads, then ramps up until a step fails.

```powershell
node bench/capacity.mjs --quick            # about 2 min, up to 192 users
node bench/capacity.mjs --full             # about 12 min, up to 1024 users
node bench/capacity.mjs --shape B,C --steps 128,256,384 --window 10
node bench/capacity.mjs --full --prof DIR  # CPU profile of the server
```

| Simulated user | Load |
|---|---|
| Presence | 2 Hz |
| Ops | about 3 per second, with bursts |
| Drag | 10 Hz, every 6 s |

A step fails when broadcast p95 passes 250 ms or any error occurs. The bench runs the Rust binary (`EEM_SERVER_BIN`, else
the release build) and reads its CPU and memory from the system; the server has no event loop, so the lag column reads 0.

<a id="capacity"></a>
<a id="reference-results"></a>

### What capacity has been measured?

On the retired Node server, on an i7-13700F. It ran on one thread, so core speed mattered and core count did not. No
full run exists yet for the Rust server ([Server](server.md#capacity)): the figures below are the floor to beat.

| Shape | Size | Fan-out p95 | Server CPU (one core) |
|---|---|---|---|
| A: one session | 128 editors | 16 ms | 40 % |
| A: one session | 192 editors | 60 ms | 69 % |
| B: sessions of 6 | 384 users, 64 sessions | 13 ms | 33 % |
| C: sessions of 32, 1 in 8 edits | 256 users | 14 ms | 25 % |

- Memory: about 90 MB idle, about 0.3 MB more per user.
- None of this includes the network or Eden's apply time.
- The member cap per session is 128 by default, 256 at most (`--max-players`, `EEM_MAX_PLAYERS`). Raise it only after a run on the target machine.
- On a small VPS, divide by 2 to 4, and measure there anyway.

### Where does the engine cost show up?

In the RPT, two ways:

- `[EEM-PERF] capture` and `[EEM-PERF] apply` lines. `EEM_perfEvery` (default 20) sets how many samples make one line.
- The frame pump's minute summaries, `[EEM] perf pump ...`, described in [Diagnostics](diagnostics.md#performance).

<a id="ui-click-tests"></a>
<a id="how-do-i-click-test-the-app-screens"></a>

## Are the app screens click-tested?

Not in a browser any more. The click tests drove the 0.6 launcher's web UI, and went with it in 0.7.0. The native
app's screens are covered by `cargo test` in `app-native` (layout and snapshot tests).

The in-Eden panel is native controls. `tools/check_dialog.cjs` and `tools/dock_geometry.cjs` cover it statically.

<a id="engine-autotest"></a>

## How do I run the engine autotest?

Run `tools\test_game.bat`. It builds and installs `@EEM-TEST`, starts Arma, and waits for the `DONE` line.

```powershell
python tools/pack_pbo.py --force-autotest   # builds @EEM-TEST
tools\test_game.bat                          # build, install, launch Arma, wait for DONE
tools\test_game.bat --no-build --timeout 600 --isolate --verbose
tools\test_game.bat --dry-run
```

1. Close Arma first. A second instance ignores `-mod`, and you would read another run's verdict.
2. Stop any EEM server, so the synthetic cases stay hermetic.
3. Run `tools\test_game.bat`. The autotest starts by itself when Eden opens with `@EEM-TEST`. `EEM_test_run` does not exist.
4. Read the verdict: `[EEM-AT]` lines in the RPT (`%LOCALAPPDATA%\Arma 3\arma3_x64_*.rpt`), ending with `[EEM-AT] DONE pass=N fail=N skip=N failed=[...]`.

??? info "What `test_game.bat` does, and its options"
    It runs `tools\build.bat --test`, then starts
    `arma3_x64.exe -mod=@EEM-TEST -noSplash -skipIntro -world=empty -editor -noPause -noPauseAudio -window -showScriptErrors`,
    and `tools/rpt_wait.cjs` follows the RPT until `DONE`.

    | Option | Effect |
    |---|---|
    | `--no-build` | test what is already installed |
    | `--timeout` | seconds to wait, default 900 |
    | `--isolate` | a private profile folder and RPT |
    | `--keep-open` | leave Arma running afterwards |
    | `--verbose` | echo `[EEM-AT]` lines while waiting |
    | `--dry-run` | print what would run, launch nothing |

    `node tools/rpt_wait.cjs --mod <folder>` follows a run started with another mod folder (default `@EEM-TEST`).

### What do its exit codes mean?

| Exit | Meaning |
|---|---|
| 0 | `DONE` with `fail=0` and no script error in the RPT |
| 1 | `DONE` with failures, or with engine script errors |
| 2 | timeout, no `DONE` (the world never opened, or the autotest did not arm) |
| 3 | Arma exited before `DONE` (a crash, or a compile error killed the file) |
| 4 | usage or environment error |

Engine errors fail the run even when `DONE` says `fail=0`: a stale PBO once passed exactly that way.

<a id="writing-a-case"></a>

### Writing a case: which file and which number?

Put the case in its area's file under `addon/functions/at/`, with the next number of that file's range.
`fn_autotest.sqf` runs the `fn_at*.sqf` files through `addon/functions/at/fn_atCoverage.sqf`.

??? info "Case number ranges per file"
    | File | Cases |
    |---|---|
    | `fn_autotest.sqf` | 1-66, 77, 89, 999 |
    | `fn_atSync.sqf` | 70-76 |
    | `fn_atAction.sqf` | 77-88 |
    | `fn_atSaves.sqf` | 90-92 |
    | `fn_atCoverage.sqf` | 95-101 |
    | `fn_atMfile.sqf` | 102-104 |
    | `fn_atPreview.sqf` | 106-110 |
    | `fn_atLaunch.sqf` | 112-116, 370-374 |
    | `fn_atAddons.sqf` | 375-384 |
    | `fn_atConsole.sqf` | 385-394 |
    | `fn_atInput.sqf` | 395-404 |
    | `fn_atAccess.sqf` | 405-419 |
    | `fn_atReview.sqf` | 117-122 |
    | `fn_atDigest.sqf` | 123-127, 360-364 |
    | `fn_atMission.sqf` | 128-134 |
    | `fn_atMove.sqf` | 430-439 |
    | `fn_atRestore.sqf` | 440-449 |
    | `fn_atSafety.sqf` | 450-459 |
    | `fn_atLocalCopy.sqf` | 135-136 |
    | `fn_atHostGone.sqf` | 137-140 |
    | `fn_atUi.sqf` | 142-158, 170, 190-199 |
    | `fn_atCompat.sqf` | 201-234 |
    | `fn_atSaveModel.sqf` | 240-245 |
    | `fn_atUnsynced.sqf` | 260-269 |
    | `fn_atLogging.sqf` | 280-289 |
    | `fn_atLayers.sqf` | 290-291 |
    | `fn_atDetach.sqf` | 295-296 |
    | `fn_atTwoPc.sqf` | 300-311 |
    | `fn_atSyncGaps.sqf` | 315-319, 324-327 |
    | `fn_atPrivate.sqf` | 330-336 |
    | `fn_atSecurity.sqf` | 320-323, 470-479 |
    | `fn_atSessFile.sqf` | 340-346, 365-369 |
    | `fn_atShare.sqf` | 350-359 |

    `fn_atCheck.sqf`, `fn_atPos.sqf`, `fn_atState.sqf` and `fn_atStep.sqf` are helpers and hold no cases.

`EEM_fnc_atCheck` gives the verdict:

| Condition | Verdict |
|---|---|
| true | PASS |
| false, with a non-empty skip reason | SKIP |
| false, no skip reason | FAIL |
| not a boolean (nil included) | FAIL that names its value |

The skip reason is the fourth argument, a string (AGENTS.md 4.8). Give one only when the case's precondition is
missing in this run, never to soften a wrong result. A case that depends on a skipped case skips with the same
reason.

A case creates what it needs and deletes it. AT999a fails when an entity was left behind, or one of the scene was
deleted, before the final restore can hide it.

### A step number is missing from the log: what happened?

An SQF abort, usually, not a sync problem (AGENTS.md 4.7). Each `step` line has exactly one verdict line, so steps
equal pass + fail + skip. When they do not (25, then 27), look for the abort first.

<a id="not-covered-in-engine"></a>

### What does the autotest not cover?

Flows that need a server, a second client, a saved mission or a human. Check them by hand
(`tests/eden_manual/EDEN_MANUAL_TESTS.md`) or with the [pair test](#pair-test):

- an export writes its file (needs a server and the extension; the refusal outside a session is AT92a);
- Save to disk opens Eden's Save As window (needs a human to close it);
- a preview restores the session's saved version (needs a live session with a saved version);
- the mission folder path of a saved mission (the autotest runs unsaved; the path is logged as `[EEM-AT] measure mission path`);
- convergence with a real second client (AT17 runs only under the pair test; solo it skips).

<a id="live-test-with-a-scripted-peer"></a>

## How do I test against a scripted peer?

Run `tools\test_live.bat`, then watch Eden repeat what the peer does.

```bat
tools\test_live.bat --dry-run    REM SimEden stands in for Arma
tools\test_live.bat              REM server, FakePeer and Arma with @EEM
```

- Without `--dry-run` or `--no-arma`, it starts Arma with the production `@EEM`: build that first.
- `tools/test_live.cjs` starts a server on port 8090 (`--port N`) and `tests/e2e/fake_peer.ts`.
- FakePeer joins the session the real Eden hosts (or `--session ID`).
- It creates, moves, rotates and deletes objects, streams a drag as `live.update`, and prints what it receives.

<a id="two-instances-on-one-pc"></a>

## Can I test with two instances on one PC?

Yes, as a smoke test, not as proof. A second instance on one PC is fragile (AGENTS.md 4.24); real two-player tests
need two PCs.

```bat
tools\test_duo.bat --dry-run   :: two SimEden stand-ins
tools\test_duo.bat             :: server and two arma3_x64.exe
tools\test_duo.bat --manual    :: server and intents only, you start both games
```

- Each instance gets its own profile folder under `%LOCALAPPDATA%\EEM\duo-profiles`.
- Scenario lines are `[EEM-DUO] <a|b>.<event>`, ending with `DONE ok=1` or a `FAIL step=` line.
- Exit 0 pass, 1 fail, 4 environment. The contract is at the top of `tools/test_duo.cjs`.

<a id="pair-test"></a>

## Pair test: how do I prove a real client changes Eden?

Run AT17 under `tests/eden_pair.ts`. A real client, over a real socket, changes the mission in a real Eden, through
the mission-attribute channel both ways.

1. Build the test mod: `python tools/pack_pbo.py --force-autotest`.
2. Start a server: `eem-server --port 8090`.
3. Start the waiter: `node tests/eden_pair.ts --port 8090 --session sess_pair --wait 90`.
4. Open Eden with the test build and set the scenario attribute `EEM_session` to `sess_pair`.

If Eden opens before the waiter, AT17 logs `SKIP AT17.pair`.

| Exit | Meaning |
|---|---|
| 0 | converged |
| 1 | a check failed, or the engine never answered |
| 2 | server unreachable, or no second client |

The channel lives in three files that change together: `fn_autotest.sqf`, `tests/eden_pair.ts` and
`tests/pair_harness.test.ts` (which runs the script against a stand-in engine). Change one, change all three.

A custom mission attribute may not persist until the mission is saved (AGENTS.md 4.9), so AT17 can end as a measured
skip. In the 2026-12-09 run, AT16b read its attribute back unsaved and passed; nothing guarantees it.

<a id="manual-checks-in-eden"></a>

## Which checks do I run by hand in Eden?

The snippets in `tests/eden_manual/EDEN_MANUAL_TESTS.md`. Each prints PASS or FAIL. They cover round trips, no echo,
drag coalescing, undo labels, reconnect, connections and mission attributes.

RPT lines to search for:

| Flow | Lines |
|---|---|
| Eden preview and return | `[EEM] preview: start`, `[EEM] preview: back in Eden`, `[EEM] preview: resumed and drained` |
| Rejoin | `[EEM] rejoin (connect): session=... token=true` |
| Launch from the app | `[EEM] intentRequest (apply): role=...` |
| Mission files | `[EEM] mfileBind raw: ...`, and `MFILE` lines in `%TEMP%\EEM_traffic.log` |
| Desync repair | `[EEM] verify ok rev=...`, or `heal: N entities repaired` |

<a id="what-has-been-measured"></a>

## What has been measured in Arma?

Two full autotest runs on 2026-12-09, one PC, `@EEM-TEST`, solo, no server listening (AGENTS.md section 6):

| Run | Result | Failed |
|---|---|---|
| 16:35 | `DONE pass=334 fail=3 skip=11` | AT14b, AT15a, AT15c (undo and redo), all passing at 17:47 |
| 17:47 | `DONE pass=342 fail=3 skip=2` | AT97b (waypoint type on a live waypoint), AT132 (frame pump handler generation), AT86 (ACE arsenal hook) |

- The 17:47 run loaded EEM, CBA 3.20, 3den Enhanced 8.8.4, MP Object Scaler and Deformer.
- Its skips: AT17 (no second client) and AT81c (the cursor was not over terrain).
- Its three failures were fixed after it, in commit `36be370`: waypoint recreated with its new type, EachFrame and Draw3D handlers that never ran their body, CBA hook re-registered. No run has included those fixes yet.
- Two real PCs, the live ghost between two real Arma clients, and cases added since: no run yet.

Static checks pass with no Arma run at all. Report an engine result only with its `DONE` line.

<a id="where-the-checks-run"></a>

## Where do the checks run in CI?

| Where | What runs | When |
|---|---|---|
| Windows (`tools\check.bat`) | everything in `check.bat` except the slow tier and the pentest | every pull request and push to `main` |
| Linux | the fast tier, plus `tsc`, module shape and the static budgets | every pull request and push to `main` |
| Slow tier and benchmarks | `node tests/run.ts --slow`, the scenario and load benches, compared with the previous run | `main`, nightly, or on request |
| Live-test loop | `tools\test_live.bat --dry-run` on Windows (server, scripted peer, stand-in game) | every pull request and push to `main` |
| Pentest | `security/pentest.mjs` | pull requests, `main`, weekly, or on request |

Rust tests run in no CI job. Security CI is in [Security](security.md).
