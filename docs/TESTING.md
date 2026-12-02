# Testing

What each test layer checks and how to run it. The required checks before a change are listed in
`AGENTS.md` section 5.

| Layer | Command | Needs Arma |
|---|---|---|
| Protocol and server | `node tests/run.ts` | no |
| Typecheck | `cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json` | no |
| Static checks | `tools\check.bat` | no |
| Security | `node security/gate.test.mjs`, `node security/semgrep-sqf.test.mjs`, `node security/pentest.mjs` | no |
| Benchmarks | `node bench/...` | no |
| UI click tests | `node tests/e2e/ui.e2e.mjs` | no |
| Engine autotest | `tools\test_game.bat` | yes |
| Live test with a scripted peer | `tools\test_live.bat` | yes |
| Two instances on one PC | `tools\test_duo.bat` | yes |
| Pair test | `node tests/eden_pair.ts` | yes |
| Manual Eden checklist | `tests/eden_manual/EDEN_MANUAL_TESTS.md` | yes |

Only an engine run proves addon behaviour: a `DONE` line from the autotest with no script error in
the RPT. The other layers prove the server, the protocol and the static shape of the code.

## Protocol and server tests

```powershell
node tests/run.ts                       # fast tier, before every commit
node tests/run.ts --slow                # slow tier only: stress and full-size scenarios
node tests/run.ts --all                 # both
node tests/run.ts --only=sync,gitops    # name substrings; --skip=stress; --list shows the plan
node tests/run.ts --json=out.json       # machine-readable timings
```

- `run.ts` runs every `tests/*.test.ts`. A module joins the slow tier by exporting `slow: true` (a child-process file by carrying `@tier slow`).
- It starts the real server (`server/src/index.ts`) on a free port. No test hardcodes a port; a child-process file gets one in `EEM_TEST_PORT`.
- A full run writes `tests/RESULTS.md`. A filtered run does not.
- Exit codes: `0` all passed, `1` a file failed, `2` nothing ran (a filter token that matches no file, a slow file under the fast tier, or a crash).
- Per-file timeout: 120 s fast, 900 s slow (`EEM_TEST_FILE_TIMEOUT_MS`, `EEM_TEST_SLOW_TIMEOUT_MS`). A timeout reports the handles still open.
- A watchdog thread fails a file whose main thread is blocked for 20 s (`EEM_TEST_STALL_MS`).

Main files:

| File | Covers |
|---|---|
| `tests/helpers.ts` | WebSocket codec, `SimEden` client, op factories, `waitFor`, `assertConverged` |
| `sync.test.ts` | create, move, rotate, delete across 2 and 3 clients; join and leave during edits |
| `echo_loop.test.ts` | self-ack, duplicate `operationId`, no re-emitted echo |
| `reconnect.test.ts` | catch-up from `since`; `resync.required` and snapshot path |
| `conflicts.test.ts` | concurrent transforms, delete vs modify, attribute vs transform |
| `snapshot.test.ts` | snapshot plus tail equals full replay |
| `lobby.test.ts` | codes, passwords, capacity, roles, permissions, versions, mods, test flow, kick, close |
| `admin.test.ts` | admin page and JSON API, `/v1/sessions` |
| `gitops.test.ts` | diff, revert (digest-exact), branch isolation and switch, merge strategies, name and role rules |
| `branch_members.test.ts` | members on different branches: ops, presence, live ghosts, locks, merges, admin routes |
| `chaos.test.ts`, `sync_chaos.test.ts` | latency, duplication, reordering, loss, races, judged against the server |
| `scenarios.test.ts` | the four room shapes at small size |
| `stress.test.ts` | slow: room size, contention, full-size scenarios |
| `restart.test.ts` | kill and restart, JSONL recovery |
| `launcher.test.ts` | the EEM app HTTP surface |
| `waypoint_order.test.ts`, `waypoint_live_order.test.ts` | route rank, reorder, concurrent inserts |
| `crew_sync.test.ts` | `x.crew` and `x.leader` |
| `mfiles.test.ts`, `mfile_session.test.ts` | mission files: paths, merges, conflicts, branches |
| `preview_resume.test.ts` | rejoin on the same socket and with the resume token after an Eden preview |
| `digest_canon.test.ts` | canonical number format of the convergence digest |
| `tunnel.test.ts`, `tunnel_exposure.test.ts` | cloudflared pin and hash checks; admin only for really local requests |
| `pair_harness.test.ts` | the pair-test channel against a stand-in engine |
| `live_peer.test.ts` | the `live.update` relay |

### Scenarios and fault injection

`tests/scenarios.ts` gives each simulated client its own link and judges the room against the server:

| Scenario | Room | Link |
|---|---|---|
| `many-users-good` | 50 clients (16 in the fast tier) | LAN, no relay |
| `bad-link` | 4 clients (3) | 300 ms + 100 ms jitter + 5 % loss |
| `mixed` | 12 clients (6): LAN, good, average, bad, awful | one tier per client |
| `flappy` | 6 clients (4), some cut every 250 ms for 80 ms | reconnect storms |

Each scenario asserts: every client digest equals the server digest (the replay of the server's own
log), no op lost, no op duplicated, no op refused, settled in time.

`tests/relay.ts` is a TCP-level WebSocket relay with latency, jitter, loss, duplication, reordering,
bandwidth caps, hard cuts and live policy changes. Its RNG is seeded, so a failure replays. Every
scenario asserts on the relay's own counters so a fault cannot silently not happen.

TCP never reorders, duplicates or loses frames. The relay does it on purpose to model the Eden client,
which polls through `callExtension`. Repair is played by the harness: resubmit unacknowledged ops,
`sync.request` the tail, cold rejoin on `resync.required`.

These tests prove that the server converges. They do not prove that the SQF client behaves like
`SimEden`.

## Static checks

`tools\check.bat` runs the fast tier, `tsc`, module shape, SQF and config lint, dialog wiring
(`tools/check_dialog.cjs`), idc uniqueness, generated files (`gen_panel --check`), the panel bridge
contract (`tools/panel_bridge.test.mjs`), dialog geometry (`config_geometry.py`), versions, the
security gate tests, budgets and encoding.

## Benchmarks

```powershell
node bench/scenarios.mjs --samples 5      # the four room shapes
node bench/load.mjs --samples 5           # scale and contention
node bench/bench.mjs budget               # static per-frame budgets (enforced)
node bench/bench.mjs session              # 1000 creates + 1000 moves through the real server
node bench/compare.mjs --prev <dir> --cur bench/results
```

- Results are JSON in `bench/results/` (git-ignored): median, p95, MAD, min, max and all samples of N runs after a warm-up.
- Comparison (`bench/stats.cjs`): needs at least 5 samples per side; a change counts only past the noise band (3 x MAD and a per-metric floor) and the relative threshold: +35 % warning, +100 % failure. Correctness failures fail at any speed. A previous run from another machine class is reported, not enforced.
- `bench/baseline.json` is a per-machine local reference (`--update`, `--strict`). CI compares with the previous CI run.

Engine cost appears in the RPT:

```text
[EEM-PERF] capture n=20 avgMs=41.3 maxMs=88.1 items=1012 backlog=0 debounce=0.25
[EEM-PERF] apply   n=20 avgMs=9.8  maxMs=12.4 items=14 backlog=212 debounce=0.25
```

- `capture`: one diff (snapshot, diff, send). The debounce widens to 4x the last diff, capped at 2 s.
- `apply`: one frame of `drainInbox`. Budget `EEM_drainBudgetSec` (12 ms), at least one op per frame; `backlog` is what is left.
- `EEM_perfEvery` (default 20) sets how many samples make one line.

## Capacity

`bench/capacity.mjs` runs the server in its own process and drives real WebSocket clients from 8 worker
threads. Per simulated user: presence at 2 Hz, about 3 ops/s plus a burst of 10 ops every 15-25 s, and
a 1.5 s drag at 10 Hz about every 6 s. A step fails when broadcast p95 exceeds 250 ms, event-loop lag
p99 exceeds 100 ms, or any error occurs.

The server runs on one thread: core speed matters, core count does not. Reference results on a
desktop CPU (i7-13700F), fan-out p95:

| Shape | Size | p95 | Server CPU (one core) |
|---|---|---|---|
| A: one session | 128 editors | 16 ms | 40 % |
| A: one session | 192 editors | 60 ms | 69 % |
| A: one session | 256 editors | 25-436 ms depending on the run | about 62 % |
| B: sessions of 6 | 384 users, 64 sessions | 13 ms | 33 % |
| C: sessions of 32, 1 in 8 edits | 256 users | 14 ms | 25 % |

- The default member cap per session is 128, the ceiling 256 (`maxPlayersPerSession`, `--max-players`, `EEM_MAX_PLAYERS`). Raise it only after a run on the target machine.
- On a small single-core VPS, divide by 2 to 4 and measure there.
- Memory: about 90 MB idle, about 0.3 MB more per user.
- One session costs O(n^2) in outgoing frames. Frames to one socket are batched per event-loop turn (`EEM_WRITE_BATCH=0` turns batching off for comparisons). Presence deltas (`presence-delta`) and dropping ephemeral frames for sockets past 256 KiB of queue keep presence cheap.
- These are server-only numbers with simulated clients; network and Eden apply time come on top.

```bash
node bench/capacity.mjs --quick            # about 2 min, steps up to 192
node bench/capacity.mjs --full             # about 12 min, steps up to 1024
node bench/capacity.mjs --shape B,C --steps 128,256,384 --window 10
node bench/capacity.mjs --full --prof DIR  # CPU profile of the server
```

The server is started with raised `EEM_MAX_CONN`, `EEM_MAX_CONN_IP` and `EEM_MAX_SESSIONS`, a
temporary data folder and `warn` logging. Output: a table per shape and
`bench/results/capacity.json` (`--out` to change it).

## UI click tests

```bash
node tests/e2e/ui.e2e.mjs                 # app and panel, 4 parallel processes
node tests/e2e/ui.e2e.mjs --launcher      # or --panel, or --panel --shard=0/3
node tests/e2e/ui.e2e.mjs --serial
node tests/e2e/ui.e2e.mjs --only=regex --verbose --json=out.json --shots=dir
```

- Headless Edge or Chrome through `tests/e2e/cdp.mjs` (no dependency). `EEM_E2E_BROWSER=<exe>` picks the browser; `EEM_E2E_ALLOW_NO_BROWSER=1` skips with exit 0 when none is installed.
- A real server and the real EEM app start on free ports, with a throw-away Arma folder and recorders for spawned processes, opened URLs and folders.
- Every visible control of every screen is clicked from a fresh page and must have an observable effect. Named flows assert the server changed (host, Play, mods, console, docs).
- The HTML panel (`addon/ui/panel.html`) is driven with a fake `A3API`; `tests/e2e/sqf_shim.mjs` plays the SQF side against the real server.
- A dead control, a 5xx, a page exception or a failed flow fails the run (exit 1). A hung run is killed after `EEM_E2E_TIMEOUT_MS` (default 20 min, exit 3).
- CI: `.github/workflows/e2e.yml`.

The in-Eden panel is native controls, checked by `tools/check_dialog.cjs`; this suite does not cover it.

## Engine autotest

```powershell
python tools/pack_pbo.py --force-autotest   # builds @EEM-TEST
tools\test_game.bat                          # build, install, launch Arma, wait for DONE
tools\test_game.bat --no-build --timeout 600 --isolate --verbose
tools\test_game.bat --dry-run
```

- The autotest starts when Eden opens with the `@EEM-TEST` build. `EEM_test_run` does not exist.
- Results go to the RPT (`%LOCALAPPDATA%\Arma 3\arma3_x64_*.rpt`) as `[EEM-AT]` lines, ending with `[EEM-AT] DONE pass=N fail=N skip=N failed=[...]`.
- `test_game.bat` runs `tools\build.bat --test` (which compares built and installed bytes), launches `arma3_x64.exe -mod=@EEM-TEST -noSplash -skipIntro -world=empty -editor -noPause -noPauseAudio -window -showScriptErrors`, and `tools/rpt_wait.cjs` tails the RPT until `DONE`. Exit 0 means `fail=0` and no engine script error. `--isolate` uses a private `-profiles` folder.
- Run it with no EEM server listening: the synthetic-op cases must stay hermetic.
- Cases live in `fn_autotest.sqf` and the `fn_at*.sqf` files called by `fn_atCoverage`. The production `@EEM` carries the same code inert.
- `tools/rpt_wait.test.mjs` checks every exit code of the watcher without Arma.

## Live test with a scripted peer

```bat
tools\test_live.bat --dry-run    REM SimEden stands in for Arma
tools\test_live.bat              REM server + FakePeer + Arma with @EEM and -editor
```

Without `--dry-run` or `--no-arma` this launches Arma with the production `@EEM` (it does not build:
run `tools\build.bat` first). `tools/test_live.cjs` starts a server on port 8090 (`--port N`; 8181 is
refused) and `tests/e2e/fake_peer.ts`. FakePeer joins the session the real Eden hosts (or
`--session ID`), creates, moves, rotates and deletes objects, streams a drag as `live.update`, sends
presence, and prints what it receives.

What to check in Eden: a peer named FakePeer, its camera and selection, objects that appear, move and
disappear, a ghost in FakePeer's colour during its drag. In the other direction, the peer log prints
`<- presence` and `<- live` lines for what you do in Eden.

## Two instances on one PC

```bat
tools\test_duo.bat --dry-run   :: two SimEden stand-ins
tools\test_duo.bat             :: server + 2 x arma3_x64.exe, -name=EEMDUO_A / EEMDUO_B, -world=VR -editor -window
tools\test_duo.bat --manual    :: server and intents only; you start both games
```

- Each instance has its own profile folder (`%LOCALAPPDATA%\EEM\duo-profiles\a|b`), so its own `profileNamespace` and RPT. On the first run click CONTINUE on the Welcome screen once per window.
- Intents: `%LOCALAPPDATA%\EEM\intents\EEMDUO_A|B.json` with `{ v: 1, action, url, sessionId, title, visibility, world, name, color, openEden, scenario: "duo-a" | "duo-b", createdAt, ttlSec, nonce }`. The addon enforces `createdAt + ttlSec`, deletes the file after reading and echoes `nonce` in its `joined` line.
- Scenario lines: `[EEM-DUO] <a|b>.<event> k=v` (`joined`, `saw-presence`, `create`, `saw-create`, `move`, `saw-move`, `moveback`, `saw-moveback`, `delete`, `saw-delete`, `selected`, then `DONE ok=1|0`, or `FAIL step=` after a 60 s step timeout).
- Exit 0 pass, 1 fail, 4 environment. The full contract is at the top of `tools/test_duo.cjs`.

A second instance on one PC is fragile (`AGENTS.md` 4.24). Real two-player tests need two PCs.

## Pair test

AT17 checks that a real client, over a real socket, changes the mission in a real Eden. It uses the
mission-attribute channel both ways.

1. `tests/eden_pair.ts` joins as a normal client and waits for a second client (Eden).
2. It publishes `EEM_pair_cmd` (the UUID it will use) and `EEM_pair_pos` (`"x,y,z"`), then submits an `entity.create`.
3. AT17 polls `EEM_pair_cmd` for 25 s and resolves the UUID (`EEM_fnc_edenOfUuid`).
4. AT17 writes `apply=<bool>,pos=<bool>,noEcho=<bool>|rev=<n>` to `EEM_pair_result`: the entity was created, its position matches, and nothing was echoed (`EEM_outbox` empty, `EEM_applyDepth` 0).
5. The peer checks the verdict and its own folded state.

```powershell
python tools/pack_pbo.py --force-autotest
# copy build/@EEM-TEST next to the game as @EEM, or point Arma at it
node server/src/index.ts --port 8090
node tests/eden_pair.ts --port 8090 --session sess_pair --wait 90   # start this first
# launch Arma with -mod=@EEM, open Eden, set the scenario attribute EEM_session = "sess_pair"
```

Start the waiter before opening Eden: if Eden opens first, AT17 logs `SKIP AT17.pair`. Exit codes:
`0` converged, `1` a check failed or the engine never answered (see `[EEM-AT] AT17` in the RPT), `2`
server unreachable or no second client.

The channel is defined in three places that change together: `fn_autotest.sqf` (AT17),
`tests/eden_pair.ts` and `tests/pair_harness.test.ts`.

## Manual checks in Eden

`tests/eden_manual/EDEN_MANUAL_TESTS.md`: create, move, rotate, delete round trip; no echo; drag
coalescing; undo labels; reconnect; connections; mission attributes. Each snippet prints PASS or FAIL.

RPT lines for flows that the autotest cannot drive:

| Flow | Lines |
|---|---|
| Eden preview and return | `[EEM] preview: start ...`, `[EEM] preview: back in Eden ...`, `[EEM] transport kept: the extension socket is up, no connect`, `[EEM] preview: resumed and drained at rev R, verify sent` |
| Rejoin | `[EEM] rejoin (connect): session=... token=true` |
| Launch from the app | `[EEM] intentRequest (apply): role=...`, or `[EEM] stall: launch intent still pending ...` then `[EEM] intentRequest (watchdog): ...` |
| Main-menu screen | `[EEM] mainOpen: EEM screen opened=true`, `[EEM] main screen: ...` |
| Mission files | `[EEM] mfileBind raw: ...`; in `%TEMP%\EEM_traffic.log`: `MFILE bind candidate <folder> -> BOUND`, `MFILE announce mission`, `SEND mfile.put`, `MFILE written <path> by <name>` |
| Waypoint order | `[EEM] wpRouteIndex: rank=N of M`, `[EEM] wpEnsureRank ... ok=true` |
| Vehicle seats | `[EEM] crewApply unit=... ok=...` |
| Desync heal | `[EEM] verify ok rev=...`, or `heal: N entities repaired` |

Mission files across two PCs (A hosts, B joins, same saved name `<name>.<world>`):

1. A saves and hosts: the panel line says `Mission files: N synced`.
2. B joins before saving: `Mission files: save as <name>.<world> (N files)`. B saves under that name: the files arrive.
3. A edits `init.sqf` in a text editor: B receives it within a few seconds; A does not re-send it.
4. Both edit the same line: both get git markers and a CONFLICT line; Conflict: keep both clears them.
5. B deletes a file: A's copy moves to `.eem-backup\<time>\`.
6. The host turns code off (`allowInit`): `.sqf` stops travelling, `.paa` and `.xml` still travel.
7. B turns "Sync mission files" off: nothing of B's is sent or written.

## Where the checks run

- Windows CI (`tools\check.bat`): everything above except the slow tier, benchmarks and pentest.
- Linux CI: the fast tier without `install`, `launcher` and `armamods` (Windows behaviour), plus `tsc`, module shape, the RPT watcher self-test and the static budgets.
- The slow tier, benchmarks and pentest run on `main`, nightly or on request.
- Security tooling and CI gates: [SECURITY.md](SECURITY.md).
