# Diagnostics: logs, performance, problem reports

Simple version: [Problem reports and logs](../user/debugging.md).

!!! abstract "In short"
    EEM writes one line grammar everywhere: `[EEM] <level> <component> <message> key=value`. The game, the extension
    and the server count errors and time their work. A problem report is one masked zip, `eem-report/2`, read with
    `tools/report_read.cjs`.

## Where are the logs on a player's PC?

| Log | Path | Written by |
|---|---|---|
| Arma RPT | `%LOCALAPPDATA%\Arma 3\*.rpt` | the engine, plus every `[EEM]` line of the addon |
| Extension traffic | `%TEMP%\EEM_traffic.log`, rotated to `.1` | `EEM_x64.dll` ([Extension](#the-extension)) |
| Local server | `eem-server.log` in the server's data folder | the Rust server ([Server metrics](#server-metrics)) |
| App | `eem-app.log` (and `.1`) and `launch-intents.log` in `%USERPROFILE%\EEM\data`, unless `EEM_DATA` moves it | the EEM app (**Help** > **Open the data folder**) |
| Reports | `%LOCALAPPDATA%\EEM\reports`, the 10 newest | the game or the app |

The code behind each part is listed in [Reference](#reference).

<a id="log-lines"></a>

## Log lines: how do I write one?

Call `EEM_fnc_log`. It is the one SQF log path: levels, rate limit and error ring.

```sqf
["error", "apply", "create failed", ["kind", _kind, "class", _class]] call EEM_fnc_log;
```

It writes:

```text
[EEM] <level> <component> <message> key=value key="value with spaces" ...
```

| Part | Rule |
|---|---|
| level | `error`, `warn`, `info`, `debug` or `perf`, always lower case, so `tools/rpt_wait.cjs` never takes it for an engine error |
| component | one word: `apply`, `transport`, `server`, `groups`, `inbox`, `restore`, `report`, `diag`, `pump`, ... |
| message | one or a few words, fixed for that event |
| `key=value` | everything that changes. A value with a space is quoted; a quote inside becomes `'` |
| masked keys | `password`, `token`, `code`, `ticket`, `name`, `secret`, `invite`, `idToken`, `pass` and `link` are written `<omitted>`, whatever you pass; so is any value holding a server key (`eemp_`, `eemid_`, `eema_`, `eemi_`, `eeml_`) or `#pass=`, whatever its key |

Never put a count in the message. The rate limit and the reader group lines by component and message, so a count
makes every line its own group.

<a id="rate-limit"></a>

### Why did my line stop appearing?

The rate limit held it back: at most 5 lines per minute per component and message (`EEM_logBurst`). The rest are
counted and reported as one line, with the key's next line or with the next minute summary:

```text
[EEM] info log repeated key="<component>/<message>" n=<count>
```

Errors and warnings are never lost. Each one reaches the counters and the error ring, even when its RPT line is held
back, so read the ring when the RPT looks calm. The rate table holds 400 keys; past that it is cleared and logs
`[EEM] warn log rate-table-reset keys=400`.

<a id="debug"></a>

### How do I turn debug lines on?

Run `log debug on` (`["log", "debug", "on"]` through `EEM_fnc_diagCmd`). It switches the SQF debug lines and the
extension's traffic log to `debug`. Debug is off by default.

On a hot path, test `uiNamespace getVariable ["EEM_logDebug", false]` before you build the arguments. Otherwise every
frame pays the `format` for a line nobody writes. The older `EEM_debug` flag and its `[EEM-DBG]` lines are unchanged.

<a id="lines-that-keep-their-old-form"></a>

### Which lines must keep their old form?

The ones a tool parses:

| Line | Read by |
|---|---|
| `[EEM-AT] PASS/FAIL/SKIP ...`, `DONE pass=` | `tools/rpt_wait.cjs` |
| `[EEM-PERF] <kind> n= avgMs= maxMs= ...` | `bench/bench.mjs` (through the `perfNote` calls of `fn_drainInbox` and `fn_captureTick`) |

<a id="migration-status"></a>

### Which code still writes raw `diag_log`?

Most of it. 38 files in `addon/functions` write through `EEM_fnc_log`, about 170 calls. About 900 `[EEM]` lines in
about 280 files are still plain `diag_log` (outside `fn_log` and the autotest folder `at/`).

Already on `EEM_fnc_log`: the apply, capture and transport paths, `fn_dispatchMsg`, the panel's refusals, groups,
restore, compat refusals, counters and the report. Group adoption and creation were the worst RPT spam in a real
report, about 1200 lines in one session; the rate limit keeps that readable.

Some lines stay raw on purpose, for example `[EEM] applyCreate creating`: the rate limit would drop the sixth create
of a paste. Both lists, file by file, are in [Reference](#reference).

<a id="counters"></a>
<a id="counters-and-the-error-ring"></a>

## Counters and the error ring: what do they hold?

The ring holds each distinct error, the counters hold how often things happened. Both live in `uiNamespace`, so they
survive an Eden preview (AGENTS.md 4.26).

- `EEM_errRing`: one row per component and message, 40 rows at most, oldest out first. A row has the level,
  component, message, first and last time (`HH:MM:SS`), count and last context.
- `EEM_logCounts`: lines per level.
- `EEM_diagCounts`: `<group>.<reason>` keys from `EEM_fnc_diagCount` (table below).

| Key | Meaning |
|---|---|
| `op.in`, `op.out` | ops applied here, ops sent |
| `op.fail.<reason>` | an op not applied: `bad-class`, `bad-position`, `missing-class`, `create-failed`, `waypoint-failed`, `unknown-type`, `group-materialize`, `compat-policy` |
| `compat.skip.undefined` | a sheet named a function not defined (yet). Debug level: a mod whose functions come from its CBA preInit has none for the first seconds of an Eden start |
| `refuse.<code>` | server refusals by error code |
| `transport.<state>` | socket changes: `up`, `down`, `stopped` |
| `ext.fail.<fn>` | an extension call that answered nothing (extension missing, any function through `EEM_fnc_extCall`, and `poll`), or a `send` it did not accept |
| `queue.overflow.<queue>` | a bounded queue cleared (`inbox`) |

The extension counts its own drops (inbox, outbox, stale, mission-file queue) in [`stats`](#the-extension).

<a id="performance"></a>

## Performance: what does the frame pump measure?

The time of each pump step, every frame. `fn_pump` takes one `diag_tickTime` per step boundary and hands the list to
`EEM_fnc_perfFrame` after its last step.

The steps, in order: `capture`, `mission`, `bridge`, `poll`, `drain`, `terrain`, `watch`, `presence`, `live`, `follow`,
`liveSweep`, `activity`, `groups`, `missing`, `unsynced`, `preview`, `launch`, `hosting`.

- Every frame adds its total to the minute window.
- A frame over 4, 8 or 16 ms is counted in `over4`, `over8`, `over16`.
- Per-step sums are updated only for a frame of 1 ms or more, or during a capture. A quiet frame costs a handful of
  additions.

!!! warning "Blind spots"
    The Draw3D handlers (presence, ghosts, pings) and the `MouseMoving` drain run outside the pump, so none of this
    measures them. If a user reports stutter and the pump lines look clean, look there next.

### How do I read the minute lines?

Once a minute the pump writes three lines:

```text
[EEM] perf pump window dur=60 frames=3540 avgMs=0.31 maxMs=41.5 worst=drain worstMs=39.8 over4=12 over8=3 over16=2 fps=58 fpsMin=21 qIn=0 qApply=0 entities=812 opsIn=140 opsOut=12 selfMs=0.5 res=0.244
[EEM] perf pump steps capture=0.8/12.4/37 drain=2.1/39.8/20 ...
[EEM] perf spans capture=20/37.6/87 apply=14/18.2/211 state=1/4.1/4.1
```

| Field | Meaning |
|---|---|
| `worst` | the step that took longest in the worst frame |
| `steps` | `avgMs/maxMs/frames` per step, over the frames of 1 ms or more |
| `spans` | from `EEM_fnc_perfNote`, as `n/avgMs/maxMs`: `capture` (one whole capture diff), `apply` (one drain batch), `state` (queuing a join, resync or restore state), `restore` (a whole restore rebuild) |
| `qIn`, `qApply` | the inbox, the apply queue |
| `entities`, `opsIn`, `opsOut` | tracked entities, ops of the minute |
| `selfMs` | the measure's own time over the minute, same clock: a lower bound |
| `res` | the step of `diag_tickTime` at that uptime, in ms |

`res` matters on long sessions. SQF numbers are 32-bit floats, so the clock gets coarse: about 0.24 ms after one
hour, 1 ms after four (AGENTS.md 4.33). A step shorter than `res` reads as 0. Frame totals and the 4/8/16 ms counts
stay meaningful.

The extension's `stats` are read with `reset=1` at the same moment, so its maxima are per minute too.

<a id="capture"></a>

### How do I capture second by second?

Run `perf start [seconds]` (5 to 60, default 30). It writes one row per second:

```text
[EEM] perf capture t=4 frames=58 avgMs=0.4 maxMs=12.1 fps=57 fpsMin=31 inbox=0 queue=3 opsIn=12 opsOut=0 worst=drain
```

The last capture also goes into the report, as `capture.rows` in `eem/perf.json`.

<a id="commands"></a>

## Commands: which words does `EEM_fnc_diagCmd` take?

The words after the command name; it returns the reply text.

| Words | Effect |
|---|---|
| `perf start [seconds]` | starts a capture |
| `perf stop`, `perf status` | stops it, or says how far along it is |
| `log debug on`, `log debug off` | SQF debug lines and the extension's traffic log level |
| `log status` | debug on or off, rows in the error ring |

The dock's command line (`fn_dockCmd`) passes the words through and shows the reply, for example
`[["perf", "start", "45"]] call EEM_fnc_diagCmd`.

<a id="extension"></a>
<a id="the-extension"></a>

## Extension: what do its traffic log and `stats` show?

The traffic log is `%TEMP%\EEM_traffic.log`, one line per event as `HH:MM:SS.mmm KIND message`. It rotates once, to
`.1`, at 10 MB. `log.level` sets the level:

| Level | Writes |
|---|---|
| `error`, `warn` | only those |
| `info` (default) | connections, drops (`DROP`), server refusals with their code, hosting and reports |
| `debug` | adds one `SEND` or `RECV` line per frame, with its kind and size |
| `trace` | the only level with whole frames, masked and cut at 2000 characters |

The connect line never holds the player's name, at any level.

The inbox holds 2000 frames and 32 MB at most. A frame past that is dropped, counted in `drops.inbox` and logged as
`DROP`.

`stats [reset]` returns one JSON object. `reset=1` zeroes the maxima and the call table after reading.

| Key | Content |
|---|---|
| `ext`, `uptimeS`, `logLevel`, `ws` | version, seconds since load, log level, socket `up`/`down`/`stopped` |
| `net` | `sendN`, `sendB`, `recvN`, `recvB`: frames and bytes each way |
| `queues` | `inbox`, `inboxB`, `outbox` now |
| `drops` | `inbox`, `outbox`, `stale`, `mfile` |
| `conn` | `connects`, `fails`, `disconnects`, `refusals` |
| `sendWait` | time frames waited in the outbox: `n`, `avgUs`, `maxUs` |
| `hash` | SHA-256 calls: `n`, `us`, `bytes`, `maxUs` |
| `log` | lines written, lines below the level |
| `calls.<fn>` | each command's time on the game thread: `n`, `avgUs`, `maxUs` |

<a id="bundle"></a>
<a id="the-problem-report"></a>
<a id="layout"></a>

## Bundle: what is in a problem report?

One zip, `EEM-report-<local time>.zip`, in `%LOCALAPPDATA%\EEM\reports` (the 10 newest are kept). The game builds it
through the extension (`report.bundle`); the app builds the same layout with `eem-common/src/report.rs`. Only
`builtBy` tells them apart.

| Part | Holds |
|---|---|
| `manifest.json`, `README.txt`, `REDACTION.txt`, `SKIPPED.txt` | what is in, how to read it, what was masked, what was left out |
| `eem/*.json` | the game's state, error ring, counters, perf, unsynced reasons, mods, extension `stats` |
| `logs/` | trimmed RPTs, traffic log, server log, app and installer logs |
| `hosting/`, `crash/` | hosting fields, the unclean-exit marker, the list of crash dumps |
| `dumps/`, `mission/` | opt-in: the crash dumps, the mission folder's text files |

Every path is in [Reference](#reference).

<a id="rpt-trim"></a>

### How is an RPT trimmed?

The first 200 lines (engine header and mod list) stay. After them, only these survive:

- every `[EEM` line, extension and BattlEye lines;
- an engine error block in EEM's code (`\eem\` or `EEM_fnc_`), whole;
- an engine error block in other code: its type, file and line, with the expression replaced by
  `<omitted: not EEM code>`. Another mod's code is not ours to ship around.

Each cut run becomes `[EEM report: N lines omitted]`.

<a id="size"></a>

### How big can a report get?

| Cap | Value |
|---|---|
| All text files together | 48 MB |
| One text file | its last 8 MB |
| Crash dumps | 256 MB of their own |
| Mission folder | 16 MB |

The text cap fills in priority order: hosting, crash marker, newest RPT (always taken), extension log, server log,
app logs, older RPTs, rotated logs. Whatever does not fit is listed in `SKIPPED.txt` and in the manifest.

<a id="masking"></a>

### What gets masked?

Secrets, join codes, user names, Steam ids, addresses and tunnel names, in every text file, by the same rules in the
same order. Each rule and what it replaces is in [Reference](#reference).

Session ids stay on purpose: without them you cannot match a report with the server's log. The cases are in
`tests/fixtures/report_scrub_v2.json`; the v1 cases of `tests/report_redaction.fixtures.json` give the same output.

<a id="manifest"></a>

### What does `manifest.json` hold?

What is in the zip, who built it, and what was masked:

```json
{ "schema": "eem-report/2", "createdUtc": "2026-12-09T15:45:01Z", "tz": "+01:00", "builtBy": "eden",
  "eem": { "extension": "1.6.0", "addon": "0.7.0" }, "game": { "version": "218", "build": "152405" },
  "os": { "name": "Windows", "version": "10.0", "build": "26300", "arch": "x64" }, "language": "English",
  "options": { "dumps": false, "mission": false, "perfCapture": true }, "eden": true, "textCapBytes": 50331648,
  "files": [ { "path": "logs/rpt/x.rpt", "bytes": 81234, "note": "trimmed, 2210 lines omitted" } ],
  "skipped": [ { "path": "logs/rpt/y.rpt", "bytes": 9000000, "note": "left out: over the 48 MB text cap" } ],
  "redaction": { "ip": 4, "user-name": 12 } }
```

`builtBy` is `eden` or `app`. `eden` is true when the game's `eem/*.json` parts are in.

<a id="extension-commands"></a>

### Which extension commands build it?

`report.plan(options)`, `report.put(name, piece)`, `report.reset`,
`report.bundle(dumps, settings, armaBuild, mods, versions, options)`, `report.status`, `report.open`, `report.dir`,
`report.redact(text[, user])`. Arguments and answers are in [Reference](#reference).

<a id="reading-a-report"></a>

## Reading a report: how do I triage a zip?

Run `tools/report_read.cjs` on it:

```bash
node tools/report_read.cjs <zip>
node tools/report_read.cjs --json <zip>
node tools/report_read.cjs --redact <zip> --planted tests/fixtures/report_tree.json
```

The first command prints the triage, in this order:

1. versions and session;
2. top errors and warnings (ring counts plus held-back counts), engine errors by file and line;
3. worst frames with their step, slowest steps, queue peaks;
4. server refusals, transport events, drops, unsynced reasons, what was left out;
5. a last note: did the frames over 16 ms come from EEM's pump or from elsewhere?

That last note answers "is EEM making my Eden slow?" before you open a file. The reader also reads 0.6 reports
(`summary.txt`, `[EEM-PERF]` lines).

### How do I check a zip for leaks?

Run it with `--redact`. It looks for anything masking should have removed and exits 1 on a leak: user folders,
addresses, Steam ids, secrets after their keys, long hex, tunnel names, join codes, bearer tokens, and the `planted`
values of a tree file.

`dumps/` is not scanned: dumps are raw by choice, and the user was told so before ticking the box.

<a id="reading-an-rpt"></a>

## How do I read a raw RPT?

Bottom up, with three searches:

1. `[EEM] error` and `[EEM] warn`: EEM's own complaints, one line per event, context in `key=value`.
2. `Error in expression`: an engine script error. The `File` line says whose code it was; `\eem\` is ours.
3. `[EEM] perf pump window`: one per minute. A `maxMs` far above `avgMs`, with `worst=` naming a step, is a stutter
   EEM caused. A high `over16` with a quiet `worst` is someone else's frame.

### What does a real problem look like in one?

This excerpt is made up, but every line has the shape the code writes:

```text
21:40:02 [EEM] warn server refused err=op-denied detail="role viewer lacks edit"
21:41:00 [EEM] perf pump window dur=60 frames=3480 avgMs=0.4 maxMs=38.0 worst=drain worstMs=36.1 over4=9 over8=4 over16=2 fps=57 fpsMin=19 qIn=0 qApply=0 entities=640 opsIn=210 opsOut=0 selfMs=0.6 res=0.244
21:41:07 Error in expression <_pos select 2>
21:41:07   Error position: <select 2>
21:41:07   Error Zero divisor
21:41:07 File \eem\functions\fn_applyCreate.sqf [EEM_fnc_applyCreate]..., line 42
```

1. The player is a viewer and tried to edit. Their edits never left; the **Not shared** list told them so.
2. Eight tries in a minute would show five such lines, then one `log repeated` line with `n=3`.
3. `drain` took 36 ms in the worst frame: 210 incoming ops applied, normal after someone else's paste.
4. The real bug: a create arrived with a two-element position and `fn_applyCreate` read a third. Fix that block.
   `eem/errors.json` says whether it happened once or forty times.

### Which RPT lines do users meet before any report exists?

| Line in the RPT | Meaning |
|---|---|
| `Call extension 'EEM' could not be loaded` | `EEM_x64.dll` was not loaded: BattlEye on, the DLL missing from `@EEM`, or an old copy in the Arma root shadowing it. No report can be built; the dock says so (`dock.rep.noExt`) |
| `[EEM] warn server join-refused err=<code>` | a join refused, code in [Join refusals](#join-refusals) |
| `[EEM] warn server join refused for the terrain why=...` | a `world-mismatch`, with the terrain and the mod it needs |

<a id="join-refusals"></a>

## Join refusals: what does each code mean?

The server refused `session.join` or `session.create` with an `error` frame. The game logs and counts it
(`refuse.<code>`). Eden shows it as `tap.refused`, "Refused by the server: <code> <detail>". The app turns a password
code into `app.join.password.wrong`, an unknown session or code into `app.join.unknown`, and shows any other code
as is in `app.err.failed` (`app-native/src/ui/jobs.rs`).

The user page lists the sentences; the codes are here. The message shape is in
[Protocol](protocol.md#join-codes-and-passwords) and [Identity and resume token](protocol.md#identity-and-resume-token).

| Code | Cause | What the user does |
|---|---|---|
| `wrong-password` | the session has a password, and the join's was wrong or missing | asks the host |
| `bad-code`, `unknown-session` | no session has that code or id; the session closed | asks for a fresh invite |
| `session-full` | member limit reached (`detail: "max N players"`); a rejoining `clientId` takes no new slot | the host raises it, or someone leaves |
| `world-mismatch` | Eden is on another terrain; the refusal carries the terrain and, for a modded one, the mod and its Workshop id | opens Eden on that terrain |
| `missing-mods` | the session requires mods the join did not list | loads them, restarts, joins again |
| `version-mismatch` | the envelope's `v` is not 1 | updates the mod or the server |
| `incompatible-eem` | the client's EEM major version differs from the server's (the detail names both) | updates the mod or the server |
| `clientid-in-use` | this `clientId` is already connected (a second game, or a socket not yet timed out) | leaves from the other game, waits, then **Rejoin the last session** |
| `resume-token-required`, `bad-resume-token` | the slot holds a token, or a host or admin role, and the join did not prove it | same as above; a fresh join under a new id works |
| `rate-limited` | too many failed joins in a row ("too many failed joins, wait a minute") | waits a moment |

??? info "Rarer refusals of a join or a create"
    | Code | Cause |
    |---|---|
    | `password-required` | a `session.create` with no password, on a server started with `--require-password`. The host sees it, not a joiner: set a password when hosting |
    | `server-full` | a create when the server already holds its maximum number of sessions |
    | `session-exists` | a `session.create` for a session that already has other members ("use session.join") |
    | `project-mismatch` | the join names a `projectId` that is not the session's project; the detail is the session's project id |
    | `clientid-reserved` | the `clientId` belongs to an author imported from an archive, who never connected |
    | `join-missing-ids` | the join has neither `sessionId` nor `code` |

<a id="things-the-app-reads-that-users-ask-about"></a>

## Why is a mod missing from the app's list?

Usually because Steam forgot a library: the app cannot see it. The mod scan reads, in `app-native/src/core/game.rs`:

- the game folder's `@` folders and `!Workshop`;
- `steamapps/workshop/content/107410` of every Steam library named in `steamapps\libraryfolders.vdf` (32 at most);
- the Arma 3 Launcher's own list.

A mod without an `addons` folder is skipped.

## How can a player test a server address?

Open `/v1/health` on it in a browser. Every server answers `GET /v1/health`. A body starting with `{"ok":true` means
the network is fine: the problem is the invite or the password. See [The server](server.md#health-and-info).

<a id="ui-contract"></a>
<a id="dock"></a>

## How does the dock build a report?

Through `EEM_fnc_report`, for everything. It is the one door between the report page (and the command line) and the
backend.

| Call | Answer |
|---|---|
| `["caps"]` | `["dumps", "mission", "perf"]` |
| `["plan", opts]` | `[[path, sourceBytes, note, taken], ...]` before anything is written; `[]` without the extension |
| `["create", opts]` | `true` when started, `false` when one is already running |
| `["state"]` | `[state, path, message]`; state is `""`, `"busy"`, `"done"` or `"error"`; message is ready to show |
| `["open"]` | shows the reports folder |

`opts` is a HashMap of option to boolean (`uiNamespace EEM_reportOpts`). With `perf`, "busy" lasts the 30 s of the
capture, then the build. The messages are the existing `dock.rep.*` strings. The commands are those of
[`EEM_fnc_diagCmd`](#commands).

<a id="app"></a>

## How does the app build a report?

In two calls:

1. `eem_common::report::plan(&Options)` returns `(taken, skipped)` items (`path`, `bytes`, `note`), for a summary before anything is
   written.
2. `eem_common::report::build(&Options, Option<&Deflate>)` writes the zip and returns its path, size, files and skipped items. Pass a
   deflate function to compress; without one the entries are stored.

After writing, show `REDACTION.txt` and the skipped list with the zip's path, so the user sees what they are about to
send.

??? info "Fields of `Options`"
    | Field | Holds |
    |---|---|
    | `out_dir`, `local_app_data`, `rpt_dir`, `temp_dir`, `data_dir`, `mission_dir` | the folders |
    | `include_dumps`, `include_mission`, `perf_capture` | the opt-ins |
    | `built_by` | `built_by = "app"` |
    | time, time zone | for the file name and `createdUtc`/`tz` |
    | `user_name`, `secrets`, `names` | the Windows account, literal secrets, people's names to mask |
    | `versions`, `game`, `os`, `language` | the manifest's fields |

<a id="server-metrics"></a>

## Server metrics: what does the server log each minute?

The same kind of numbers as the game, in the same line grammar, so `tools/report_read.cjs` reads them like the RPT.
The code is `server-rs/src/metrics.rs`. Lines go to `eem-server.log` in the data folder and to the console, unless
`EEM_LOG_LEVEL` is above `info`.

```text
[EEM] perf server window dur=60 sessions=2 clients=5 opsIn=840 opsOut=3360 framesIn=1210 framesOut=4100 bytesIn=412000 bytesOut=1650000 maxOpMs=3.1 avgOpMs=0.2 snapshotMs=4.5 mergeMs=0 hashMs=1.2 queueMax=0 refusals=2
[EEM] perf server refusals rate_limited=1 op_denied=1
[EEM] perf server session sid=sess_ab12 clients=3 revision=912 opsPerSec=9.5 slowOpMs=3.1 slowOp=entity.transform snapshotMs=4.5 mergeMs=0
[EEM] perf server client cid=cli_7f3a sid=sess_ab12 queue=18000 dropped=0 pongMs=41.2
```

| Line | When |
|---|---|
| `window` | always. `queueMax` is the deepest send queue seen (bytes), sampled once a second |
| `refusals` | only when something was refused: one key per `error` code, `-` written `_` |
| `session` | busy sessions only (ops, a snapshot or a merge in the window), ten at most |
| `client` | only a client with a queue or dropped frames, ten at most |

Ids only: a session id and a client id, never a player name, an address or a join code.

### How do I read them over HTTP?

`GET /admin/api/metrics`, with the admin token (a join code is refused). It answers JSON:

| Field | Holds |
|---|---|
| `current` | the window so far |
| `last` | the last whole window |
| `refusalsTotal` | refusals since start |
| `sessionsDetail`, `clientsDetail` | every session, every client |
| `capture` | the capture, with its `capture.rows` |

`POST /admin/api/metrics/capture` with `{"seconds":30}` (5 to 60, default 30) starts a capture: one row a second,
written as `[EEM] perf server capture t=...` lines. `{"stop":true}` ends it. Another method answers 405
`method-not-allowed`.

The test knob `metricsWindowMs` (200 or more, default 60000) shortens the window. Field list: `server-rs/README.md`,
"Metrics".

<a id="status"></a>

## What has been measured?

- The static checks, `tests/report_bundle.test.ts`, the Rust tests of `eem-common` and
  `python extension/ext_selftest.py` pass.
- Autotest cases AT280 to AT289 passed in one real Eden run on 2026-12-09: log line, rate limit, debug gate, ring
  cap, counters, frame measure, capture, JSON, report parts, report plan. The `[EEM] perf pump` lines came out as
  described here.
- That run was the autotest, with no entities. The pump's own cost (`selfMs`) was 2 to 23 ms per window.

No run yet with real work in the scene: the measure's cost with a few hundred entities, the `diag_fps` it reports
there, and the real size of report parts are still unknown.

<a id="reference"></a>

## Reference

??? info "Where the code lives"
    | File | Role |
    |---|---|
    | `addon/functions/fn_log.sqf` | the one SQF log path: levels, rate limit, error ring |
    | `addon/functions/fn_diagCount.sqf` | counters by group and reason |
    | `addon/functions/fn_perfFrame.sqf` | frame pump measure, minute summary, capture rows |
    | `addon/functions/fn_perfCapture.sqf` | the `perf start` capture |
    | `addon/functions/fn_diagState.sqf`, `addon/functions/fn_diagJson.sqf` | the game's parts of a report, as JSON |
    | `addon/functions/fn_diagCmd.sqf` | the `perf` and `log` commands |
    | `addon/functions/fn_report.sqf` | the one door between the report view and the backend |
    | `extension/eem_extension.cpp` | traffic log levels, `stats`, the bundle builder (`report.*`) |
    | `eem-common/src/report.rs` | the same bundle for the app, std only |
    | `server-rs/src/metrics.rs` | the server's minute lines and `/admin/api/metrics` |
    | `tools/report_read.cjs` | the maintainer's reader and leak check |
    | `tests/fixtures/report_scrub_v2.json`, `tests/fixtures/report_tree.json` | scrub cases and a planted source tree, shared by every builder |

??? info "Code already on `EEM_fnc_log`"
    - the apply path: every `fn_apply*` file except `fn_applyOrdered`;
    - the capture path: `fn_captureConns`, `fn_captureDiff`, `fn_captureMission`, `fn_captureNow`, `fn_captureTick`;
    - the transport and the extension: `fn_netConnect`, `fn_netPollTick`, `fn_extCall`, `fn_extState`, `fn_extWrite`, `fn_extWsState`;
    - `fn_dispatchMsg`: server and join refusals, inbox overflow, bulk state timing, a failed merge, and the rest of its lines but two;
    - the panel: `fn_panelAct`, `fn_actErr`, and the refusals of `fn_dockAct`;
    - groups (`fn_groupAdopt`, `fn_groupMaterialize`), a refused restore (`fn_restoreSnapshot`), a mod sheet refused by the session's policy (`fn_compatCall`), the counters (`fn_diagCount`) and the report (`fn_report`).

??? info "Lines kept as raw `diag_log` on purpose"
    | Line | Where | Why |
    |---|---|---|
    | `[EEM] applyCreate creating uuid= kind= class=` | `fn_applyCreate` | written for every create; the rate limit would drop the sixth create of a paste |
    | `[EEM] verify ok rev=` | `fn_dispatchMsg` | quoted in [Testing](testing.md) as the sign that a desync was repaired |
    | `[EEM] compatDiag ...` | `fn_applyMissionAttr`, `fn_captureMission`, `fn_genCapture`, `fn_genWrite`, `fn_compatDiag`, `fn_compatRefresh` | the opt-in trace quoted in [Mod compatibility](mod-compat.md), one line per attribute, so a limit would cut it |
    | `[EEM] branch.mergeFailed ...` | `fn_dispatchMsg` | the old line, kept next to the new one |
    | `[EEM] launch: ...`, `[EEM-PERF]`, `[EEM-AT]` | `fn_intent*`, `fn_perfNote`, the autotest | read by tools |
    | debug read-backs (`applyCreate ok`, `applyTransform`, `extWrite`) | `fn_applyCreate`, `fn_applyTransform`, `fn_extWrite` | behind the older `EEM_debug` flag, which is unchanged |

??? info "Code still on plain `diag_log`"
    About 900 lines in about 280 files, counted as `diag_log` lines that start with `[EEM]`, outside `fn_log` and
    `at/`. The biggest groups:

    - the dock functions (`fn_dock*`, about 110 lines, among them the click trace of `fn_dockAct`);
    - the launch intent (`fn_intent*`, 80);
    - the compat functions (`fn_compat*`, 50, among them the other `fn_compatCall` refusals);
    - the main screen, the local copy, the unsynced report, the missing-content and setup functions, `fn_heal*`, the
      preview, the hosting and the `fn_mfile*` functions;
    - `fn_applyOrdered`: one raw `[EEM] apply rev=` line per applied op;
    - the start-up lines of `fn_preStart`, `fn_preInit` and `addon/scripts/init3DEN.sqf`.

??? info "Every path in the zip"
    | Path | Content |
    |---|---|
    | `manifest.json` | what is in the zip |
    | `README.txt`, `REDACTION.txt` | how to read it; what was masked, with counts |
    | `SKIPPED.txt` | files left out (size cap, unreadable, not a text file), when there are any |
    | `eem/state.json` | the game's state: versions, connected, joined, in a session (yes or no), role, branch, revision, entities, queues, settings |
    | `eem/errors.json` | the error ring, newest first |
    | `eem/counters.json` | counters, flat (`refuse.op-denied`, `log.error`, ...) |
    | `eem/perf.json` | `windows` (the last 30 minute summaries), `steps` (per step, whole session), `capture` |
    | `eem/unsynced.json` | changes not shared, by reason (counts only) |
    | `eem/mods.json` | loaded mods: name, folder, official, hash, Workshop id, `eemAddon` (an EEM sheet targets it) |
    | `eem/extension.json` | the extension's `stats` |
    | `logs/rpt/*.rpt` | the 3 newest RPTs of the last 7 days, trimmed |
    | `logs/extension.log` | the traffic log (and `.1`) |
    | `logs/server.log` | the last 5000 lines of the local server's log |
    | `logs/app.log`, `logs/eem/*.log`, `logs/install.log`, `logs/launch-intents.log` | the app and the installer |
    | `hosting/hosting.json`, `hosting/intents/*.json` | selected fields only: no token, password, code or name; URLs masked |
    | `crash/crash-marker.txt`, `crash/dumps.txt` | the unclean-exit marker; crash dumps of the last 24 h, by name |
    | `dumps/*` | opt-in: the crash dumps themselves, not masked |
    | `mission/*` | opt-in: the mission folder's text files, masked like the logs |

??? info "Masking rules, in order"
    | Rule | Replaced |
    |---|---|
    | `secret-key` | the value after `token`, `password`, `passwd`, `passphrase`, `secret`, `ticket`, `authorization`; the token files' contents |
    | `join-code` | the value after `code`, `joinCode`, `inviteCode` when it looks like a code (4 to 12 letters or digits with a capital or a digit), not an error code like `bad-resume-token` |
    | `bearer`, `url-userinfo` | `Bearer <x>`, `user:password@` in URLs |
    | `long-hex` | 32 hex digits or more |
    | `user-name` | the Windows account name, in `Users\<name>` paths and as a whole word; the names the game hands over (profile, Steam, display name, the session's members; 4 characters or more), as whole words in any case, as `<name>` |
    | `steam-id` | 17-digit Steam ids, as `steam:<8 hex>`, salted per report (same id, same tag, inside one report only) |
    | `ip` | IPv4 and IPv6 addresses, as their class: `<lan-ip>`, `<public-ip>`, `<lan-ip6>`, `<ip6>`. Loopback stays. Four-part mod versions (`.pbo - 1.2.3.4`, lines with "version") are not addresses |
    | `tunnel-host` | the random name of a `trycloudflare.com` tunnel |
    | `omitted` | the expression of an engine error outside EEM's code |

??? info "Report commands of the extension: arguments and answers"
    - `options` (of `plan` and `bundle`): `dumps=1;mission=1;perf=1;missionDir=<path>`, with `missionDir` last. The mission folder is read only when it sits in a `missions` or `mpmissions` folder and holds `mission.sqm`; otherwise `mission/` is listed as left out
    - `report.put`: appends to `eem/<name>.json` (`state`, `errors`, `counters`, `perf`, `unsynced`, `mods`, `extension`; 4 MB each). Answers `ok|<bytes>`, or `error:bad-name`, `error:busy`, `error:too-big`
    - `report.put` with `names`: one person's name per line (4 to 128 characters, 200 names at most), masked everywhere as a whole word in any case, and never written
    - `report.plan`: `[[path, sourceBytes, note, taken], ...]` (JSON, and valid `parseSimpleArray` input), cut to 8000 characters with a last row `(N more files)`
    - `report.status`: `running`, `done|<zip>|<bytes>|<paths>`, or `error:<reason>`
