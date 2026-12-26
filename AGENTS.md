# AGENTS.md — EEM

The working rules for anyone changing EEM, human or AI tool. Every rule below exists because something broke
without it. Most of them broke quietly, which is the expensive kind.

If you are an AI agent: you may write code for this project, but the person who opens the pull request writes its
text and must be able to explain every change in it. See "AI-assisted contributions" in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

Section numbers are stable. Other files cite them ("AGENTS.md 4.14"), so a new pitfall gets the next free number
at the end of its section and an old one keeps its number even when its text changes.

## 1. The project

EEM is an Arma 3 mod for the Eden editor. It keeps several editors in sync in real time: objects, properties,
mission attributes, undo/redo, presence, and Git-style branches. A server is the authority: the Rust server in
`server-rs/`. Releases ship three Rust programs, `EEM.exe` (the app, `app-native/`), `eem-server.exe` and
`cli\eem.exe` (both from `server-rs/`), named in one place, `tools/lib/rust_bins.cjs`. The Node server (`server/`)
and the 0.6 app (`launcher/`, `app/`) were removed in 0.7.0: the protocol suite runs against the Rust server only,
and their history stays in git.

## 2. Four hard rules

1. **No breaking change to protocol `v:1`.** Unknown messages are ignored. Adding is fine; removing or renaming is
   not.
2. **Never trust the client for state.** The server is authoritative; a client only proposes an intent.
3. **No runtime dependency.** Zero npm packages in production, and nothing a player has to install besides EEM.
   The Rust server uses the standard library only, no third-party crate. The native app is the one exception: a
   short list of crates compiled into the executable (`eframe`, `miniz_oxide`, `windows-sys`; see
   `docs/dev/app.md`), and every crate added there ships in every player's download, so it needs a real reason.
   Build-time tools are fine (TypeScript for the typecheck, MkDocs for the docs site) as long as nothing they bring
   ends up in what a player runs.
4. **No secrets, no unrequested signing.** No `.pem`, no private key in the repository, nothing signed unless the
   maintainer asks.

## 3. TypeScript: types are stripped, not transpiled

Node 22.18+ runs TypeScript by deleting the types and running what is left. Nothing else is transformed, so some
ordinary TypeScript simply does not run:

| Do not use | Why | Use instead |
|---|---|---|
| `export const x` / `export class` in a module run directly | nothing is transformed at runtime; can be a `SyntaxError` | CJS `exports.x = ...` |
| `import x = require('y')` | type stripping does not handle `import =` | `import ... from` and `import type` |
| `enum` | generates runtime code | a union type or constants |
| runtime `namespace` | generates runtime code | one file per module |

**The pattern used here: CommonJS at runtime, `import type` for types.**

```ts
import type { Session } from './types';
const server = require('node:http').createServer(/* ... */);
exports.start = function (opts) { /* ... */ };
```

`tsc --noEmit` does not catch all of these. This does:

```bash
node tools/module_shape.cjs
```

## 4. SQF and engine pitfalls already hit

Each of these was seen in a real run. The code compiled, loaded, and did something other than what it looked like
it did. Read them before writing SQF; they are cheaper here than in an RPT at midnight.

### 4.1 `sort` sorts in place and returns nothing

```sqf
// wrong: sorts _array, then overwrites it with nil
_array = _array sort true;
// right
_array sort true;
```

`sort` changes the array it is given and returns nothing. Assigning its result throws the sorted array away and
leaves `nil` behind. Measured: autotest AT216 (`AT216.sortInPlace`, RPT of 2026-12-09 16:35) sorts in place to
`[1,2,3]` and reads `nil` from the return value. An earlier version of this file had the two forms the wrong way
round; if you find `_x = _x sort ...` anywhere, it is a bug.

### 4.2 `get3DENMissionAttribute` returns `nil`, not `""`

```sqf
private _v = get3DENMissionAttribute _attr;
if (!isNil "_v") then { /* ... */ };
```

`nil` in an `if` is an error, not false.

### 4.3 `\"` is not an escape in SQF

```sqf
// wrong
_tip = "Sets a \"quoted\" value";
// right
_tip = "Sets a ""quoted"" value";
```

### 4.4 A flag read with `select` must be tested explicitly

```sqf
// wrong
if (_this select 3) then { _doRemove = true; };
// right
_doRemove = ((_this select 3) isEqualTo true);
```

### 4.5 `sleep` is not allowed outside a scheduled thread

```sqf
[] spawn { sleep 2; /* ... */ };
```

In Eden and in dialogs, prefer `uiSleep` (real time) to `sleep` (simulation time) when a scheduled thread is
needed. See 4.27.

### 4.6 `set3DENMissionAttribute`: argument direction

| Operation | Argument |
|---|---|
| read an attribute | `[section, property]` |
| write an attribute | `"section"` |

Swapping them is accepted silently. The write fails with no visible error and the attribute keeps its default.

### 4.7 Silent aborts: the most expensive pitfall

`fn_setAttrSafe.sqf` was once a silent no-op: no error, no log, no attribute written. Every remote transform or
attribute disappeared, and nothing anywhere said so.

Rules for all SQF in this repository:

1. **Do not read a local declared on the previous line** where the form is fragile under the `CfgFunctions`
   preprocessor. Prefer one expression on one line.
2. **No `isNil` on a name bound by `params`.** Test `(count _this) < N`.
3. **No `if/else` around a critical write** when a simpler form exists. Use early `exitWith` blocks, each with a
   log line.
4. **Every exit leaves a trace.** An empty `exitWith {}` is forbidden.
5. **One invalid statement can stop the whole file from compiling.** The autotest then stops without a useful FAIL
   line; the error only shows when the mod loads.

Typical symptom: a `step NN` is missing from the log (25, then 27, no 26). That is usually an abort, not a sync
problem.

A related failure: a function that nothing calls any more. The file loads, no error is logged, and the feature is
gone. `tests/pump_contract.test.ts` pins the frame pump's call list and fails on any function without a caller.

### 4.8 `atCheck`: the fourth argument is a string

```sqf
// wrong: a boolean is ignored as a skip reason
["AT16b.x", false, "detail", true] call EEM_fnc_atCheck;
// right
["AT16b.x", false, "detail", "skip reason"] call EEM_fnc_atCheck;
```

The check inside uses `isEqualType ""`.

### 4.9 `set3DENMissionAttribute` may not persist in an unsaved Eden session

Measured in an earlier run: writing a custom mission attribute returned `null` and read back empty. In the run of
2026-12-09 17:47, AT16b passed in an unsaved session. So it can work unsaved, but nothing guarantees it, and code
must behave as if it might not. Consequences:

- `AT16b` reports a SKIP with a reason when the engine does not persist, not a FAIL.
- `AT17` uses this channel through `EEM_pair_cmd`. Until the mission is saved, the channel may be unusable.
- A read that falls back to a default does not prove the attribute exists.

### 4.10 `config.cpp`: parser traps

The Arma config parser does not always point at the real line.

| Mistake | Symptom | Fix |
|---|---|---|
| `class RscText;` declared twice | `Member already defined` | declare it once |
| `]` instead of `}` | a nesting error far from the mistake | `node tools/config_lint.cjs` |
| `RscCombo` with a nested `class Items` | config error | avoid that form |

`tools/config_lint.cjs` checks the whole file, not one block.

### 4.11 `createDialog`, `onLoad`, handlers

1. **`findDisplay <idd>` does not work in the display's own `onLoad`.** The display is not registered yet. Wire it
   after `createDialog` in a `spawn` that waits for `!isNull (findDisplay ...)`, or use the handler's argument.
2. **`createDialog` returns a boolean, not a display.** Never pass it to `isNull`.
3. **`format` with more `%N` than arguments throws.** The exception can cut the call chain.

A test that calls a function directly does not prove the UI is wired.

### 4.12 `RscStructuredText` markup

The engine rejects markup that looks ordinary. `<br/>` is the only reliable tag here. Colour and size go through
the control's properties, not through markup in the string.

### 4.13 Extracting config blocks: do not search for `};` with `index()`

Every array line ends in `};` (`colorText[] = { ... };`). Taking the first `};` cuts the class too early. Count
braces, ignoring comments and strings.

### 4.14 A checker must tell "shown" from "wired"

A control that exists in the config is not necessarily wired. A `displayCtrl` in a loop only counts as wiring if
the loop attaches a handler. Every checker needs a positive and a negative test: it must fire on the broken case
and stay quiet on the fixed one.

### 4.15 SQF preprocessor: forms refused at compile time

Some forms read fine and are refused when the file loads. The reliable workaround: compute on one line, use on the
next.

```sqf
// fragile or refused, depending on context
private _t = format ["%1", _n];
private _i = lbAdd _lbB _t;
if (_at >= 0) then { lbSetCurSel _lbB _at; };

// robust
_t = format ["%1", _n];
_lbB lbAdd _t;
if (_at >= 0) then { _lbB lbSetCurSel _at; };
```

In practice:

- Avoid complex literals as the direct argument of a `private` assignment in fragile forms.
- A two-operand command is not assigned like a one-operand command.
- A `private` written after a block can be fragile; declare variables in the right scope.
- `sqf_lint`, `tsc` and the autotest do not cover everything. After a build, the RPT is the source of truth.

### 4.16 `forEach`: `_x` is the current element

```sqf
{ private _cid = _x getOrDefault ["clientId", ""]; } forEach _cache;
```

Do not name a local `_x`. Use `for "_i" from ... to ...` when you need an index.

### 4.17 A test that shares a queue cannot judge one operation

`EEM_applyQueue` is a FIFO. In the autotest, a block can consume an earlier op. If a test depends on a shared
queue, its verdict may be impossible to isolate. Then report a measured SKIP: not an invented FAIL, not a hopeful
PASS.

A test must not leave entities or state behind that corrupt the next case.

### 4.18 `allowedHTMLLoadURIs`: each entry is a regex

A single backslash can raise `regex_error`. Double the backslashes or use `/`. The RPT does not always name the
entry at fault.

### 4.19 One extra `};` in `config.cpp` can invalidate the whole addon

Engine symptom: `Config : some input after EndOfFile`. The linter checks the whole file.

### 4.20 `all3DENEntities`: objects are at index 0

Measured in the RPT: objects are at index 0, not 6. An index read from the engine is measured before it is
hardcoded.

### 4.21 `connect()` must not answer `ok` before the real state

An `ok` that means "request received" is not an `ok` that means "done". If the socket does not exist, the action
fails visibly. Never show success on an acknowledgement.

### 4.22 `preInit` only runs when a world starts

A watcher started from `preInit` does not live on the main menu. The main-menu hook goes through `preStart`.

### 4.23 Web panel: one request in flight per view

Under a burst of refreshes, dropping every "stale" answer can leave the UI on `Loading` forever. One request in
flight per view; a refresh that arrives meanwhile is replayed afterwards.

- An action is done only when the server confirms it.
- `appendChild` takes one node. Test the real behaviour, not the absence of an exception.

### 4.24 Two Arma instances on one PC: limited

Measured: a second instance is fragile, `-client` has no UI, a window without focus stalls while loading, a fresh
profile shows a Welcome screen. Real multiplayer tests need two PCs. One PC proves at best the server, one real
Arma and a scripted peer.

### 4.25 Launch intent: a contract between tools

File: `%LOCALAPPDATA%\EEM\intents\<profile>.json` (`default.json` by default). Expected fields: `role`,
`serverUrl`. A field written by one tool and read by another is a contract; test it on both sides.

### 4.26 Eden preview ("Play") replaces the mission namespace

Coming back from a preview, mission state may be new or replaced, and `init3DEN` does not necessarily run again.

- Anything that must survive a preview goes in `uiNamespace`.
- Never store a `CONTROL` or `DISPLAY` in `missionNamespace`.
- Do not call `connect` on return if the transport is still up; reuse the socket and resend the join.
- Handlers that can exist twice go through `EEM_fnc_ehOnce`.

### 4.27 `sleep` can stand still in Eden while frames keep running

Scheduled loops were seen frozen while the UI kept rendering.

- In Eden and in dialogs, wait with `uiSleep`, not `sleep`.
- Anything that must not depend on a scheduled thread runs from the frame pump.
- The launch watchdog sends its request through one path (`fn_intentRequest`) so it cannot go out twice.

### 4.28 EachFrame and Draw3D handlers get no `_this`

A mission event handler for `EachFrame` or `Draw3D` is called with nothing in `_this`. A wrapper written as
`{ _this call _body }` therefore calls `_body` with `nil`, and a body that starts with `params` or reads
`_this select 0` does nothing at all. No error is logged.

This is how the frame pump ran from its 10 Hz fallback for weeks while everyone believed it ran every frame. Pass
what the body needs explicitly, or close over it, and have a test that counts real frame calls (AT132 does).

### 4.29 `set3DENAttribute ["itemClass", ...]` is refused on waypoints

Changing an item's class through `set3DENAttribute` is refused on waypoints, exactly as on markers and objects. The
call returns and nothing changes. To change a waypoint's type, recreate the waypoint with the new type (and its
attributes, position and links), as the apply code does for markers and objects.

### 4.30 A mod's XEH preInit functions are not there yet when Eden opens

CBA runs its preInit about 6 s after `init3DEN` in Eden. Until then, functions a mod registers through Extended
Event Handlers do not exist, and calling one is calling `nil`. Code that talks to another mod at Eden start waits
for the function to exist (from the frame pump, with a time limit and a log line), never assumes it is there.

### 4.31 CBA recreates its event namespace at every mission start

CBA builds a fresh event namespace each time a mission starts, Eden included. Handlers registered with CBA before
that moment are gone afterwards, silently. Register CBA handlers after CBA's own init has run, and register them
again after a preview (4.26) rather than assuming they survived.

### 4.32 A refresh that shows controls and then hides them flickers

A dock refresh that first makes a set of controls visible and then hides the ones it does not want flickers: a
scheduled script can be paused between the two steps, and the engine draws the frame in between. Compute one
visibility table first, apply it once, and run the refresh unscheduled (`call` from the frame pump or an event
handler, not from a `spawn`).

### 4.33 `diag_tickTime` loses precision as the game runs

`diag_tickTime` is a float32 counting seconds since the game started. Its step grows with uptime: about 0.24 ms
after an hour, more after that. Short durations measured with it (frame costs, sub-millisecond timings) become
noise on a long session. Measure such costs over many frames, or report them with the uptime they were measured at.

### 4.34 Create operations carry at most 100 keys

A create op holds at most 100 attribute keys. An entity with more (a unit with a full loadout and mod attributes
can) is sent as the create plus separate attribute ops for the rest. Undo and redo must treat those attribute ops
as part of the create: undoing the create undoes all of them, redoing it brings all of them back. Code that groups
ops for history has to know this, or a redo brings back half a unit.

### 4.35 An unscheduled `while` stops after 10000 rounds

In unscheduled code (`isNil {}`, event handlers, `onLoad`) the engine ends a `while` loop after 10000 iterations
with no error. The code after the loop runs on a cut result. `fn_jsonParse` runs inside `isNil`, and `fn_jpString`
read one character per round, so every JSON string over 10000 characters came back cut and the message was
dropped. In the two-PC session of 2026-12-14 every Deformer chunk (18000 characters) failed that way, and one
undecodable broadcast then froze both clients on a revision gap.

`for` and `forEach` have no such limit; use them, or let the engine do the work (`find`, `select [a, n]`).
Measured: AT319 (RPT of 2026-12-15 07:46) reads 12000 characters in 2 ms and 160000 in 404 ms, whole.

### 4.36 Eden keeps no empty group, and a position is relative to the ground

`create3DENEntity ["Group", ...]` returns a group that has no usable Eden id, and Eden drops it. In the session of
2026-12-18 every attempt failed (over 1300, none succeeded). A group exists here only through its units: keep a remote
one aside and give its identity to the group of the first unit linked to it (`fn_groupAdopt`).

Eden's `position` is a height above the ground. After `setTerrainHeight`, an object can stand under the new ground
while its attribute still reads right, and a mod that calls `setPosWorld` makes the attribute wrong instead. Whatever
changes the ground calls `EEM_fnc_reground` first, so that the shared positions are written again and nothing captured
in between is sent.

## 5. Check before you conclude

Run what covers your change. Everything here runs without Arma unless it says otherwise. `tools\dev.bat check` (or
`node tools/dev.cjs check`) runs the static ones below in one go and lists the failures at the end; `--all` adds the
MkDocs build. It does not replace the list: run the protocol tests, the Rust tests and the PBO build yourself.

```bash
# protocol and server tests (all suites, in parallel, against the Rust server, built if missing;
# a full run writes tests/RESULTS.md).
node tests/run.ts

# typecheck of the test suite (dev dependencies: cd tests && npm ci)
cd tests && ./node_modules/.bin/tsc --noEmit -p tsconfig.json

# Rust: server, app, shared crate
cd server-rs && cargo test
cd app-native && cargo test
cd eem-common && cargo test

# security
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
# rule 3: server-rs and eem-common lock no crate but themselves, the app only its allowed crates
node security/deps.test.mjs
node security/deps.mjs

# module shape
node tools/module_shape.cjs

# SQF and config lint
node tools/sqf_lint.cjs
node tools/config_lint.cjs

# the game's code-name cases match the fixture the server reads (tests/fixtures/code_keys.json)
node tools/gen_codekeys.cjs --check

# the Eden panel: generated blocks up to date, geometry, dialogs
node tools/gen_dock.cjs --check
node tools/dock_geometry.cjs
node tools/check_dialog.cjs

# compatibility addons (addons/)
node tools/gen_compat.cjs --check
node tools/compat_lint.cjs

# server console page up to date
node tools/gen_console.cjs --check

# the tools folder itself: every tool documented in tools/README.md, both READMEs up to date
node tools/dev.test.cjs

# translations and theme
node tools/gen_i18n.cjs --check
node tools/i18n.test.mjs
node tools/theme.test.mjs

# brand files: every copy matches assets/
node tools/sync_assets.cjs --check

# the DLL in git (prebuilt/) is not older than extension/'s source
node tools/prebuilt_dll.cjs

# docs: both languages, links, labels, files, version stamp, and the site builds with zero warnings
node tools/docs_check.cjs
python -m mkdocs build --strict      # pip install -r requirements-docs.txt first

# PBO
python tools/pack_pbo.py

# autotest build
python tools/pack_pbo.py --force-autotest
```

The autotest runs in Arma:

- **`EEM_test_run` does not exist.** The autotest starts when Eden opens with the `@EEM-TEST` build.
- `tools\test_game.bat` builds it, starts Arma and follows the RPT with `tools/rpt_wait.cjs` until `DONE`.
  `node tools/rpt_wait.cjs --mod <folder>` follows a run started with another mod folder (default `@EEM-TEST`).
- The cases live in `addon/functions/at/`, one file per area. Each file owns a range of case numbers; the table is
  in `docs/dev/testing.md` ("Writing a case"). A new case takes the next number in its file's range.

And before you say it works:

- Do not conclude that an SQF fix works because it looks right.
- A `DONE` line from Arma with no RPT error is the minimum proof on the engine side. Without it, you have only shown
  that the addon loads or that the static checks pass.
- Relayed or simulated scenarios prove that the server converges, not that Eden behaves.

## 6. What has been measured, and what has not

The last recorded real run, on 2026-12-22, one PC, `@EEM-TEST`, with EEM, CBA, 3den Enhanced, MP Object Scaler
and Deformer loaded:

```text
11:03 log  DONE pass=523 fail=0 skip=2
           skipped: AT17.pair (no peer attached), AT81c.pasteAtCursorEmits
```

No script error in the RPT. New in it: the one server address and the session switch (AT430 to AT438), restores,
groups, links and a real Deformer import with an object on the ground it moves (AT440 to AT449), the first join that
asks for a secret (AT394), tokens that go back only to their server (AT470, AT471), the reload asked again (AT472), a seat proven at a new
address from answers of the case, not a second server (AT473 to AT477), the Deformer undo steps an import keeps
(AT448b), the safety copy with its groups (AT450 to AT452) and the attribute sweep with no time left (AT327).
Two runs earlier that day failed AT82 or AT83: the sweep skipped an entity when its time was up. That was a real
fault, not the window's focus.

The run of 2026-12-17 (pass=490 fail=0 skip=2) had already covered the JSON parser past 10000 characters (AT66, AT319), a full-size bridge
chunk through the frame path (AT324), the gap skip (AT325), the server-address order (AT115, AT116) and the
Public/Private choice (AT195 to AT199), and the create that leaves default values out (AT233: one soldier, 100 keys
plus 2 tail ops before, 39 keys and no tail after; AT234, script sharing on: 100 keys plus 77 ops before, 41 keys and
no op after), and the editor preferences a script can really write (AT355: 15 read and written; waypoint snapping
cannot be switched and was left out), and the addons window, the licence notice, the mission-replace question and
the right-click ping (AT375 to AT384, AT89d), and the console pass, the identity secret and the people marks
from fixtures (AT385 to AT393), and the code-name rule on every row of the shared fixture, the cleaner for
text from the network and the server's limit answers (AT395 to AT404), and the lock, the allow list and the
invites from fixtures (AT405 to AT415), the lock marks in the session lists and the server's join refusals said
in their own words (AT416, AT417). In that run the clipboard could not be read back, so AT192e judged its
footers only; an earlier run that day (12:30, pass=487 fail=1) lost the first link of AT192e, written in the same
frame as the test's own marker. A run on 2026-12-15 stood still for 20 minutes because
the Arma window had lost focus (4.24), then failed AT12 on a crash-report question left over from an older
session: an autotest run wants a focused window and no pending crash marker.

The two-PC session of 2026-12-14 (two real players, reports kept by the maintainer) is what found the 10000-round
limit (4.35). It was not an autotest run and nothing from it counts as a pass.

That result says nothing about later changes. Structural checks can be green with no recent Arma run.

Not verified until a dedicated real run exists:

- anything with two real players on two PCs;
- the live ghost (drag and selection, `live.update`, 10 Hz) between two real Arma clients;
- the first-start screen, and the main menu to Eden steps (opening on the intent's terrain);
- request-id correlation;
- autotest cases added after the last recorded run.

## 7. Files not edited by hand

| File or folder | Why |
|---|---|
| `build/` | generated, not in git: `python tools/pack_pbo.py` and the tools beside it rebuild it |
| `prebuilt/EEM_x64.dll` and its `.json` stamp | the one DLL in git: `extension\build.bat`, then `node tools/prebuilt_dll.cjs --update` |
| `site/docs/` | the docs site, built by `python -m mkdocs build` |
| `security/reports/*` | written by the workflows, except `.gitkeep` |
| `tests/node_modules/` | dev dependencies of the typecheck |
| `tests/RESULTS.md` | written by `node tests/run.ts` |
| `*.pbo` | binary |
| `site/img/eem-mark.svg`, `site/img/og-eem.png` | copies of `assets/`, written by `node tools/sync_assets.cjs`; edit the file under `assets/` |

The other generated source files and their generators are listed in `docs/dev/contributing.md` ("Files you do not
edit by hand").

## 8. Commits and changes

- One subject, one change.
- Imperative message, no trailing period.
- The body explains why, not what.
- No commit, push or merge unless asked.
- No secret in the repository.
- Nothing signed unless asked.

Version bump: write `docs/releases/vX.Y.Z.md` and `vX.Y.Z.fr.md` from the real history.
`node tools/new_release_notes.cjs X.Y.Z` creates the skeleton. Notes written ahead of a release carry
`status=draft` in their `eem-release` marker; the version stamps change only at release.

## 9. Where to look

The docs are a MkDocs site built from `docs/` (`mkdocs.yml`), published at
<https://edeneditor-multiplayer.netlify.app/docs/>. The paths below are the sources.

| Question | File |
|---|---|
| Install and first session, for a user | `docs/user/install.md`, `docs/user/first-session.md` |
| Every user feature | `docs/user/panel.md`, `versions.md`, `branches.md`, `mission-files.md`, `mods.md`, `app.md` |
| Hosting and joining | `docs/user/hosting.md` |
| Troubleshooting, FAQ | `docs/user/troubleshooting.md`, `docs/user/faq.md` |
| Build, PBO, extension, installers | `docs/dev/build.md`, `docs/dev/extension.md` |
| Architecture and data flow | `docs/dev/architecture.md` |
| Protocol and compatibility | `docs/dev/protocol.md` |
| Sync coverage, conflicts, undo, branches | `docs/dev/sync.md` |
| Git-like projects (Rust server spec) | `docs/PROJECTS.md` |
| Server settings, dedicated and Linux hosting | `docs/dev/server.md`, `server-rs/README.md` |
| The EEM app, internals | `docs/dev/app.md` |
| Mod compatibility sheets and addons | `docs/dev/mod-compat.md` |
| Tests, autotest, capacity, pair test | `docs/dev/testing.md` |
| Logs, problem reports, diagnostics | `docs/dev/diagnostics.md` |
| Translations | `docs/dev/translating.md` |
| CI and security | `docs/dev/security.md` |
| Release, Workshop, docs check | `docs/dev/release.md` |
| Brand files: which logo, font or icon is which | `assets/README.md` |
| The docs site itself | `mkdocs.yml`, `tools/mkdocs/`, `site/README.md` |
| Contributing | `CONTRIBUTING.md`, `docs/dev/contributing.md` |
| Which tool does what, and its arguments | `tools/README.md` (`tools\dev.bat help`) |

## 10. The security gate tests itself

```bash
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
```

`security/gate.mjs` decides whether the gate passes. Scanners provide signals; the decision is code, versioned and
tested.

The SQF rules are a special case. Semgrep has no SQF language, so `security/semgrep-sqf.yml` uses `generic` with
`pattern-regex`. These are text rules, with known false positives and blind spots. `semgrep-sqf.test.mjs` proves
both directions: the rule fires on the faulty case and stays quiet on the fixed form. Any new SQF rule comes with its
tests.

Rule 3 is checked the same way. `security/deps.mjs` reads the Cargo manifests and lock files: `server-rs` and
`eem-common` may lock nothing but themselves, and `app-native` may depend only on the crates rule 3 names, read from
this file. A breach always blocks the gate, whatever the thresholds. `deps.test.mjs` proves both directions, and
a crate added to the app needs its name added to rule 3 first, with the real reason.
