# AGENTS.md — EEM

Working rules for anyone changing EEM, human or AI tool. Everything listed here was
learned from a real failure.

If you are an AI agent: you may write code for this project, but the person who opens
the pull request writes its text themselves and must be able to explain every change.
See "AI-assisted contributions" in [`CONTRIBUTING.md`](CONTRIBUTING.md).

## 1. The project

EEM is an Arma 3 mod for the Eden editor. It keeps several editors in sync in real
time: objects, properties, mission attributes, undo/redo, presence, and Git-style
branches. A Node server is the authority.

## 2. Four hard rules

1. **No breaking change to protocol `v:1`.** Unknown messages are ignored. Adding is
   fine; removing or renaming is not.
2. **Never trust the client for state.** The server is authoritative; a client only
   proposes an intent.
3. **No runtime dependency.** Zero npm packages in production.
4. **No secrets, no unrequested signing.** No `.pem`, no private key in the repository,
   nothing signed unless the maintainer asks.

## 3. TypeScript: types are stripped, not transpiled

Node 22.18+ runs TypeScript by removing the types. Consequences:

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

## 4. SQF: pitfalls already hit

Each of these was seen in a real run. The code compiled, loaded, and did not do what
it looked like it did.

### 4.1 `sort` does not sort in place

```sqf
// wrong: compiles, does nothing
_array = sort _array;
// right
_array = _array sort true;
```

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

In Eden and in dialogs, prefer `uiSleep` (real time) to `sleep` (simulation time) when
a scheduled thread is needed. See 4.27.

### 4.6 `set3DENMissionAttribute`: argument direction

| Operation | Argument |
|---|---|
| read an attribute | `[section, property]` |
| write an attribute | `"section"` |

Swapping them is accepted silently. The write fails with no visible error and the
attribute keeps its default.

### 4.7 Silent aborts: the most expensive pitfall

`fn_setAttrSafe.sqf` was once a silent no-op: no error, no log, no attribute written.
Every remote transform or attribute disappeared.

Rules for all SQF in this repository:

1. **Do not read a local declared on the previous line** where the form is fragile
   under the `CfgFunctions` preprocessor. Prefer one expression on one line.
2. **No `isNil` on a name bound by `params`.** Test `(count _this) < N`.
3. **No `if/else` around a critical write** when a simpler form exists. Use early
   `exitWith` blocks, each with a log line.
4. **Every exit leaves a trace.** An empty `exitWith {}` is forbidden.
5. **One invalid statement can stop the whole file from compiling.** The autotest then
   stops without a useful FAIL line; the error only shows when the mod loads.

Typical symptom: a `step NN` is missing from the log (25, then 27, no 26). That is
usually an abort, not a sync problem.

A related failure: a function that nothing calls any more. The file loads, no error is
logged, and the feature is gone. `tests/pump_contract.test.ts` pins the frame pump's
call list and fails on any function without a caller.

### 4.8 `atCheck`: the fourth argument is a string

```sqf
// wrong: a boolean is ignored as a skip reason
["AT16b.x", false, "detail", true] call EEM_fnc_atCheck;
// right
["AT16b.x", false, "detail", "skip reason"] call EEM_fnc_atCheck;
```

The check inside uses `isEqualType ""`.

### 4.9 `set3DENMissionAttribute` does not persist in an unsaved Eden session

Measured in a real run: writing a custom mission attribute returns `null` and reads
back empty. Consequences:

- `AT16b` is a SKIP with a reason, not a FAIL.
- `AT17` uses this channel through `EEM_pair_cmd`. Until the mission is saved, the
  channel may be unusable.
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

1. **`findDisplay <idd>` does not work in the display's own `onLoad`.** The display is
   not registered yet. Wire it after `createDialog` in a `spawn` that waits for
   `!isNull (findDisplay ...)`, or use the handler's argument.
2. **`createDialog` returns a boolean, not a display.** Never pass it to `isNull`.
3. **`format` with more `%N` than arguments throws.** The exception can cut the call
   chain.

A test that calls a function directly does not prove the UI is wired.

### 4.12 `RscStructuredText` markup

The engine rejects markup that looks ordinary. `<br/>` is the only reliable tag here.
Colour and size go through the control's properties, not through markup in the string.

### 4.13 Extracting config blocks: do not search for `};` with `index()`

Every array line ends in `};` (`colorText[] = { ... };`). Taking the first `};` cuts
the class too early. Count braces, ignoring comments and strings.

### 4.14 A checker must tell "shown" from "wired"

A control that exists in the config is not necessarily wired. A `displayCtrl` in a loop
only counts as wiring if the loop attaches a handler. Every checker needs a positive
and a negative test.

### 4.15 SQF preprocessor: forms refused at compile time

Some forms read fine and are refused when the file loads. The reliable workaround:
compute on one line, use on the next.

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

- Avoid complex literals as the direct argument of a `private` assignment in fragile
  forms.
- A two-operand command is not assigned like a one-operand command.
- A `private` written after a block can be fragile; declare variables in the right
  scope.
- `sqf_lint`, `tsc` and the autotest do not cover everything. After a build, the RPT is
  the source of truth.

### 4.16 `forEach`: `_x` is the current element

```sqf
{ private _cid = _x getOrDefault ["clientId", ""]; } forEach _cache;
```

Do not name a local `_x`. Use `for "_i" from ... to ...` when you need an index.

### 4.17 A test that shares a queue cannot judge one operation

`EEM_applyQueue` is a FIFO. In the autotest, a block can consume an earlier op. If a
test depends on a shared queue, its verdict may be impossible to isolate. Then report a
measured SKIP: not an invented FAIL, not a hopeful PASS.

A test must not leave entities or state behind that corrupt the next case.

### 4.18 `allowedHTMLLoadURIs`: each entry is a regex

A single backslash can raise `regex_error`. Double the backslashes or use `/`. The RPT
does not always name the entry at fault.

### 4.19 One extra `};` in `config.cpp` can invalidate the whole addon

Engine symptom: `Config : some input after EndOfFile`. The linter checks the whole
file.

### 4.20 `all3DENEntities`: objects are at index 0

Measured in the RPT: objects are at index 0, not 6. An index read from the engine is
measured before it is hardcoded.

### 4.21 `connect()` must not answer `ok` before the real state

An `ok` that means "request received" is not an `ok` that means "done". If the socket
does not exist, the action fails visibly. Never show success on an acknowledgement.

### 4.22 `preInit` only runs when a world starts

A watcher started from `preInit` does not live on the main menu. The main-menu hook
goes through `preStart`.

### 4.23 Web panel: one request in flight per view

Under a burst of refreshes, dropping every "stale" answer can leave the UI on
`Loading` forever. One request in flight per view; a refresh that arrives meanwhile is
replayed afterwards.

- An action is done only when the server confirms it.
- `appendChild` takes one node. Test the real behaviour, not the absence of an
  exception.

### 4.24 Two Arma instances on one PC: limited

Measured: a second instance is fragile, `-client` has no UI, a window without focus
stalls while loading, a fresh profile shows a Welcome screen. Real multiplayer tests
need two PCs. One PC proves at best the server, one real Arma and a scripted peer.

### 4.25 Launch intent: a contract between tools

File: `%LOCALAPPDATA%\EEM\intents\<profile>.json` (`default.json` by default). Expected
fields: `role`, `serverUrl`. A field written by one tool and read by another is a
contract; test it on both sides.

### 4.26 Eden preview ("Play") replaces the mission namespace

Coming back from a preview, mission state may be new or replaced, and `init3DEN` does
not necessarily run again.

- Anything that must survive a preview goes in `uiNamespace`.
- Never store a `CONTROL` or `DISPLAY` in `missionNamespace`.
- Do not call `connect` on return if the transport is still up; reuse the socket and
  resend the join.
- Handlers that can exist twice go through `EEM_fnc_ehOnce`.

### 4.27 `sleep` can stand still in Eden while frames keep running

Scheduled loops were seen frozen while the UI kept rendering.

- In Eden and in dialogs, wait with `uiSleep`, not `sleep`.
- Anything that must not depend on a scheduled thread runs from the frame pump.
- The launch watchdog sends its request through one path (`fn_intentRequest`) so it
  cannot go out twice.

## 5. Check before you conclude

```bash
# protocol and server tests
node tests/run.ts

# server typecheck
cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json

# security
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs

# module shape
node tools/module_shape.cjs

# SQF and config lint
node tools/sqf_lint.cjs
node tools/config_lint.cjs

# PBO
python tools/pack_pbo.py

# autotest build
python tools/pack_pbo.py --force-autotest
```

- **`EEM_test_run` does not exist.** The autotest starts when Eden opens with the
  `@EEM-TEST` build.
- Do not conclude that an SQF fix works because it looks right.
- A `DONE` line from Arma with no RPT error is the minimum proof on the engine side.
  Without it, you have only shown that the addon loads or that the static checks pass.
- Relayed or simulated scenarios prove that the server converges, not that Eden
  behaves.

## 6. What has been measured, and what has not

The last recorded real run predates the native dock (2026-10-06):

```text
DONE pass=67 fail=0 skip=3 failed=[]
  AT16b missionRestore SKIP  (the engine does not persist)
  AT17  pair           SKIP  (no peer attached)
  AT39c localEntityUntouched SKIP  (no Eden object in the scene)
```

That result proves nothing about later versions. Structural checks can be green with
no recent Arma run.

Not verified until a dedicated real run exists:

- the live ghost (drag and selection, `live.update`, 10 Hz) between two real Arma
  clients;
- the main menu to Eden steps, and opening on the intent's terrain;
- request-id correlation;
- anything with two real players (two PCs);
- autotest cases added after the last recorded run.

## 7. Files not edited by hand

| File or folder | Why |
|---|---|
| `build/` | generated |
| `security/reports/*` | written by the workflows, except `.gitkeep` |
| `server/node_modules/` | dev dependencies |
| `tests/RESULTS.md` | written by `node tests/run.ts` |
| `*.pbo` | binary |

The generated source files and their generators are listed in
`docs/CONTRIBUTING_GUIDE.md`.

## 8. Commits and changes

- One subject, one change.
- Imperative message, no trailing period.
- The body explains why, not what.
- No commit, push or merge unless asked.
- No secret in the repository.
- Nothing signed unless asked.

Version bump: write `docs/releases/vX.Y.Z.md` and `vX.Y.Z.fr.md` from the real history.
`node tools/new_release_notes.cjs X.Y.Z` creates the skeleton.

## 9. Where to look

| Question | File |
|---|---|
| First session, for a user | `docs/GETTING_STARTED.md` (`.fr.md`) |
| Every user feature | `docs/GUIDE.md` (`.fr.md`) |
| Hosting and server settings | `docs/HOSTING.md` (`.fr.md`) |
| Troubleshooting | `docs/TROUBLESHOOTING.md` (`.fr.md`) |
| FAQ | `docs/FAQ.md` (`.fr.md`) |
| Build, PBO, extension, installers | `docs/BUILD.md` |
| Architecture and data flow | `docs/ARCHITECTURE.md` |
| Protocol and compatibility | `docs/PROTOCOL.md` |
| Sync coverage | `docs/SYNC.md` |
| Conflicts and undo | `docs/CONFLICTS.md` |
| Branches and merges | `docs/BRANCHES.md` |
| The EEM app | `docs/LAUNCHER.md` |
| Tests, capacity, pair test | `docs/TESTING.md` |
| CI and security | `docs/SECURITY.md` |
| Workshop and release checklist | `docs/WORKSHOP.md` |
| Contributing | `CONTRIBUTING.md`, `docs/CONTRIBUTING_GUIDE.md` |

## 10. The security gate tests itself

```bash
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
```

`security/gate.mjs` decides whether the gate passes. Scanners provide signals; the
decision is code, versioned and tested.

The SQF rules are a special case. Semgrep has no SQF language, so
`security/semgrep-sqf.yml` uses `generic` with `pattern-regex`. These are text rules,
with known false positives and blind spots. `semgrep-sqf.test.mjs` proves both
directions: the rule fires on the faulty case and stays quiet on the fixed form. Any
new SQF rule comes with its tests.
