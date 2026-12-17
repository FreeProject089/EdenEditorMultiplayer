# Tools and the local API

Simple version: [Make your mod sync](../user/modding.md).

!!! abstract "In short"
    An official addon is a folder under `addons/` that builds into one small PBO. A tool on the same PC reads a
    running session through `/v1/local/*`, and writes if the server allows it. `eem` drives a server from a terminal.

## What is in an official addon folder?

One folder per mod. The build turns it into one PBO that loads only next to that mod.

```text
addons/<id>/
  addon.json        who wrote it, for which mod, what was read, which functions were reviewed
  sheet.hpp         one class: the sheet (docs/dev/mod-compat.md, "The sheet format")
  functions/        optional: fn_<name>.sqf, only when a bridge or a refresh needs code of its own
  manifest.json     what the mod defines, written by node tools/compat_manifest.cjs <id>
```

The smallest real one is `addons/mp_object_scaler`: two rules, three refresh calls and one function, `fn_scale.sqf`.
That function sets the scale while the mod's own functions do not exist yet: they appear about 6 s after Eden opens
(AGENTS.md 4.30).

The sheet format itself is in [Mod compatibility](mod-compat.md).

### Which fields of `addon.json` matter?

`addon.json` owns the sheet's identity. The build writes `id`, `version`, `name`, `target`, `workshopId`, `url` and
`role` into the class, so `sheet.hpp` must not set them.

| Field | What it says |
|---|---|
| `read` | what was read to write the sheet: which PBO, which files, which version of the mod |
| `reviewed` | every function the sheet calls that a maintainer has read |

The union of every `reviewed` list becomes `addon/functions/fn_compatReviewed.sqf`: the list the default mod-code
policy (`reviewed`) runs. Every field, the required ones, and the link rules (https, steamcommunity.com or
github.com only) are in [`addons/README.md`](../../addons/README.md).

<a id="from-folder-to-pbo"></a>

## How does a folder become a PBO?

`tools/gen_compat.cjs --stage` writes a `config.cpp` per addon, and `tools/pack_pbo.py` packs it.

```mermaid
flowchart LR
  A[addons/&lt;id&gt;/addon.json + sheet.hpp] --> L[tools/compat_lint.cjs]
  A --> G[tools/gen_compat.cjs]
  G --> R[fn_compatReviewed.sqf]
  G --> I[site/data/addons.json + build/*-index.json]
  G -- "--stage" --> S[eem_addon_&lt;id&gt;/ config.cpp]
  S --> P[tools/pack_pbo.py]
  P --> PBO["@EEM/addons/eem_addon_&lt;id&gt;.pbo"]
```

| Command | What it does |
|---|---|
| `node tools/compat_lint.cjs` | checks every official addon. Give it a `config.cpp`, an `addon.json` or a folder to check one. It also checks a mod author's own `CfgEEMCompat`. Exit 1 on any error |
| `node tools/gen_compat.cjs` | writes the reviewed list and the index |
| `node tools/gen_compat.cjs --check` | writes nothing; fails when an addon has an error or a committed output is stale |
| `node tools/gen_compat.cjs --stage <dir>` | writes the folders `tools/pack_pbo.py` packs. The PBO build runs it on every build |

The PBO's `CfgPatches` class is `EEM_addon_<id>`, with `requiredAddons[] = {"EEM", "<target>"}` and
`skipWhenMissingDependencies = 1`. Without the mod, the game skips the addon instead of refusing to load.

<a id="how-a-renamed-attribute-gets-noticed"></a>

## What happens when a mod update renames an attribute?

Two guards catch it: a test before release, and a check at load. Without them the old sheet entry would do nothing,
silently.

```mermaid
sequenceDiagram
  participant Mod as Mod update
  participant Man as compat_manifest.cjs
  participant Test as compat_manifest.test.ts
  participant Eden as EEM at load
  Mod->>Man: node tools/compat_manifest.cjs --check
  Man-->>Mod: fails: installed mod no longer matches manifest.json
  Mod->>Man: node tools/compat_manifest.cjs <id>
  Man->>Test: new manifest.json (attributes, functions, CfgPatches)
  Test-->>Test: fails if sheet.hpp names something the manifest lacks
  Eden->>Eden: name not in Cfg3DEN -> problem "... is not an Eden attribute of this game ..."
```

After a mod update:

1. Run `node tools/compat_manifest.cjs --check`. It fails when the installed mod no longer matches `manifest.json`.
2. Run `node tools/compat_manifest.cjs <id>` to refresh the manifest.
3. Run `tests/compat_manifest.test.ts`. It names each sheet entry that points at something the mod no longer has.

The test needs no mod installed: it compares each sheet with its stored manifest. The manifest tool reads the Steam
Workshop copy of the mod by default; `--mod <folder>` or `EEM_WORKSHOP` points elsewhere.

At load, every name a sheet uses is checked against the game's `Cfg3DEN`. A missing one adds a problem to that sheet,
shown in the dock and the RPT. The rest of the sheet still works.

### What does `manifest.json` record?

What the installed mod's PBOs define. It is read from the PBOs; nothing in them runs.

- the mod version, and the hash of each PBO's config;
- the `CfgPatches` classes;
- every Eden attribute, per kind;
- every function name: `CfgFunctions`, and the `TAG_fnc_name` globals a CBA XEH init assigns;
- `assigns`: the locals the mod's scripts assign.

`assigns` is what isolates a mod function's locals from EEM's (mod-compat.md, "The sheet format").

<a id="the-local-developer-api"></a>

## How can a tool read or change a running session?

Through `/v1/local/*` on the server, from the same machine only. Reads are open once the caller passes the gates
below; writes also need the server started with `--local-api-write`.

Typical uses: a mission generator that places a hundred crates, or a dashboard that shows who is on which copy.

<a id="who-may-call-it"></a>

### Who may call the local API?

A caller on the same machine that passes five gates, in this order. Each failure is a 403 with its own code.

| Gate | Code when it fails |
|---|---|
| The server is bound to loopback (a server started with `--bind 0.0.0.0` never serves it) | `local-api-off` |
| The caller is a loopback peer, with a `Host` of `localhost`, `127.0.0.1` or `::1`, and no proxy header | `local-only` |
| An `Origin`, if sent, is `localhost`, `127.0.0.1` or `[::1]` (a web page elsewhere cannot use it) | `origin-denied` |
| The server has an admin token | `token-required` |
| The caller sends that token in `x-eem-admin` | `admin-denied` |

Writes then answer 403 `read-only` unless the server was started with `--local-api-write`.

### Does the admin token show code in a code-off session?

No. In a code-off session (init and code fields not synced) this API gives the member view, token or not. Code
attributes and mission values are left out of entities, versions and the event stream.

<a id="routes"></a>

### Which routes are there?

Reads, an event stream, and three write routes. `<sid>` is a session id: letters, digits, `_` and `-`, 64
characters at most (else 400 `bad-session-id`).

| Route | Answer |
|---|---|
| `GET /v1/local/sessions` | the loaded sessions: id, title, visibility, terrain, revision, members, connected, branches, codeOff, project |
| `GET /v1/local/sessions/<sid>/members` | clientId, name, role, connected, branch, detached |
| `GET .../branches`, `GET .../versions` | the same `branch.list` and `snapshot.list` answers a member gets |
| `GET .../commits?branch=&all=1&limit=&before=` | the commit log; projects only, else 409 `not-a-project` |
| `GET .../entities?branch=main&offset=0&limit=200` | live entities sorted by id, with `total` and `next` (null on the last page); `limit` 1 to 1000 |
| `GET /v1/local/events[?sessionId=<sid>]` | a `text/event-stream`: `hello`, then one event per frame members receive, and a comment after each 10 s of silence |
| `POST .../ops` `{tool, op}` or `{tool, ops: [...], branch}` | write route: each op goes through the normal `op.submit` checks as the member `tool_<tool>`; `branch` defaults to `main` |
| `POST .../versions` `{label}` | write route: a version taken as the host |
| `POST .../merge-preview` `{from, into}` | write route: a trial merge into `into` (default `main`); nothing is applied |

### What limits does a tool hit?

| Limit | Value |
|---|---|
| Event streams open at once | 16 (503 `too-many-streams` past that) |
| Events a stream may fall behind | 1024, then the stream is cut |
| Tool name | 1 to 32 characters among letters, digits, `_` and `-` (400 `bad-tool`) |
| Ops per write | 1 to 100 (400 `bad-op`) |
| Entities per page | 200 by default, 1 to 1000 |
| Version label | 80 characters; `local api` when empty |

### Who does a tool's op belong to?

To a member named `<tool> (tool)`. It is made on first use, as an editor that never connects. Its ops are validated
like any member's: a refused op comes back in a 409 with an `error` per op.

A member's undo never touches a tool's op: undo only reverts your own ops.

### Why can a tool not merge?

The merge route is a preview on purpose. A real merge stays with members in Eden and with the admin console, where a
person sees the conflicts.

<a id="a-worked-example"></a>

### What does a call look like?

Read the token, list sessions, page through entities, follow events, then place a crate.

```sh
H="x-eem-admin: $(cat ~/.config/eem/admin.token)"   # Windows: %LOCALAPPDATA%\EEM\admin.token
curl -s -H "$H" http://127.0.0.1:8090/v1/local/sessions
curl -s -H "$H" "http://127.0.0.1:8090/v1/local/sessions/S/entities?limit=50&offset=50"
curl -sN -H "$H" "http://127.0.0.1:8090/v1/local/events?sessionId=S"
# needs a server started with --local-api-write
curl -s -H "$H" -H 'content-type: application/json' \
  -d '{"tool":"gen","op":{"type":"entity.create","entityId":"gen_1","payload":{"class":"Land_CamoBox","position":[0,0,0]}}}' \
  http://127.0.0.1:8090/v1/local/sessions/S/ops
```

The crate appears in every member's Eden, created by "gen (tool)".

<a id="the-eem-command"></a>

## How do I drive a server from a terminal?

With `eem`, the server's command line. It is built next to `eem-server` (`eem-server <word>` runs the same code) and
does what the admin console does, over the admin API.

```sh
eem health || echo "server down"
eem save "before the assault" --session S && eem branch merge feat --dry-run --session S
```

### Where does `eem` get the token?

From `EEM_ADMIN_TOKEN`. For a server on the same machine, it falls back to the `admin.token` file the server made, in
`EEM_HOME`, `%LOCALAPPDATA%\EEM` or `~/.config/eem`. The token is never an argument and never printed.

### Why plain http only?

The server uses the standard library only, which has no TLS. Run `eem` on the server's machine, or through an SSH
tunnel. The admin token and its file are covered in [The server](server.md).

### What do the exit codes mean?

| Code | Meaning |
|---|---|
| 0 | done |
| 1 | refused or failed |
| 2 | bad command line |
| 3 | server unreachable |

A refusal goes to stderr only, so `--json` output on stdout stays parseable.

## Reference

??? info "`eem` words"
    | Word | What it does |
    |---|---|
    | `status` (`server status`) | the server: version, uptime, sessions, clients |
    | `health` | is the server up: exit 0, or exit 3 |
    | `sessions` | id, title, players, revision, terrain, and the join code when the token is known |
    | `host [title] [--private] [--world NAME] [--id ID]` (`create`) | an empty session; prints its id and join code |
    | `members [--session S]` | who is in a session: id, name, role, connected |
    | `branch list`, `branch new <name> [--from B]`, `branch delete <name>`, `branch merge <from> [into] [--dry-run] [--all copy\|target]` | copies of the mission. `copy` keeps the side merged from, `target` the side merged into |
    | `save [label]`, `versions`, `restore <id\|latest>` | versions. A restore that removes entities names the counts and asks again |
    | `commits` (`log`) `[--branch B] [--all] [--limit N]` | the commit log |
    | `export [session] [file\|-] [--format json\|md\|html]` | the whole history of a session to a file; never overwrites without `--yes` |
    | `help [word]` | the list, or one word's usage |

??? info "`eem` options"
    Options go before or after the words.

    | Option | Meaning |
    |---|---|
    | `--server URL` | the server; else `EEM_SERVER`, else `http://127.0.0.1:8090`. Plain http only, and no credentials in the URL |
    | `--session ID` | the session; else `EEM_SESSION`, else the only loaded one (two or more: exit 2, with the list) |
    | `--yes`, `-y` | confirms `branch delete` and `restore`; without it, a terminal asks for a typed `yes` |
    | `--json` | one object `{ok, code, lines, data}` instead of text |
    | `--timeout MS` | per request, 100 to 600000, default 8000 |
    | `--help`, `--version` | usage, version |

??? info "Every local API error code"
    | Status | Code | When |
    |---|---|---|
    | 400 | `bad-session-id` | the session id is not 1 to 64 letters, digits, `_` or `-` |
    | 400 | `bad-paging` | `offset` or `limit` is not a number, or `limit` is 0 or over 1000 |
    | 400 | `bad-tool` | the tool name is not 1 to 32 letters, digits, `_` or `-` |
    | 400 | `bad-op` | the body has no `op` object or `ops` list, or `ops` holds 0 or more than 100 ops |
    | 400 | `bad-branch` | a merge preview without a `from` branch |
    | 403 | `local-api-off`, `local-only`, `origin-denied`, `token-required`, `admin-denied` | a gate failed (see [Who may call the local API?](#who-may-call-it)) |
    | 403 | `read-only` | a write route on a server without `--local-api-write` |
    | 404 | `unknown-session`, `unknown-branch`, `not-found` | no such session, branch or route |
    | 405 | `method-not-allowed` | the wrong method on a known route |
    | 409 | `not-a-project` | commits asked on a session that is not a project |
    | 409 | `tool-id-taken` | the member id `tool_<tool>` already belongs to someone else |
    | 409 | `resync-required` | the branch cannot be folded to its revision |
    | 409 | `no-actor`, or the refusal's own code | the server found no one to act as, or refused the version or merge |
    | 409 | per op `error` | an op of a write was refused (`bad-op` when it is not an object); the others are in the same answer |
    | 503 | `too-many-streams` | 16 event streams are already open |
    | 500 | `no-result` | the server did not produce the expected answer |
