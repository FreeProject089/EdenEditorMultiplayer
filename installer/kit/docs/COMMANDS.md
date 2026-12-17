# The `eem` command line

One vocabulary, two places to type it:

| Where | How |
|---|---|
| a terminal | `cli\eem.exe <command>` on Windows (or `cli\eem.bat`), `eem <command>` on Linux (`linux/install.sh` links it into `~/.local/bin`) |
| the game | the command line of the EEM panel in Eden (the only place `connect`, `disconnect`, `join`, `leave`, `undo`, `redo` work) |
A command is an intention: the server decides, with the same roles and checks as the buttons.
Words may be abbreviated by the aliases below (`ls`, `st`, `sw`...). Text with spaces goes in quotes.
`--password` is never written to the history.

## Session

| Example | What it does |
|---|---|
| `sessions` | list the sessions you can join (`ls`) |
| `host "Night op" --private --max 6` | start a session from the open Eden and print the join code (`--public`, `--password P`, `--world W`) |
| `join K7Q2MX` | join with a code, or a session id (`--password P`) |
| `invite` | show the join code to give a friend |
| `who` | who is in the session and on which copy (branch) |
| `leave` | leave the session (in game) |

## Branches (copies of the mission)

| Example | What it does |
|---|---|
| `branch list` | the copies and who works on each (`branches`) |
| `branch new roads from main` | make a copy, identical to the one you name (default: yours); it does not move you |
| `branch switch roads` | work on that copy; only you move (`switch`); asks for confirmation |
| `branch merge roads into main` | bring a copy into another (`--strategy fail\|ours\|theirs`) |
| `branch delete roads` | delete a copy nobody needs; its members go back to `main`; asks for confirmation |

## Versions

| Example | What it does |
|---|---|
| `save before the assault` | save a version you can come back to (`snapshot`) |
| `versions` | list the saved versions (`log`) |
| `restore latest` | go back to a version: a revision number, a label or `latest`; replaces what you changed since, asks for confirmation |
| `undo` / `redo` | your last change (in game) |

## Info

| Example | What it does |
|---|---|
| `status` | where things stand: server, game, session, branch (`st`) |
| `help` / `help branch merge` | the list, or one command explained |
| `clear` | empty the screen of this command line |

## Use it from a terminal

`eem` talks to a running server over its admin API. It is a separate program from the server and the app,
built with the server (`server-rs`).

```
cli\eem.exe status
cli\eem.exe sessions
cli\eem.exe branch merge roads main --dry-run
cli\eem.exe save "before the assault"
```

Server: `--server http://HOST:PORT`, else `EEM_SERVER`, else `http://127.0.0.1:8090` (plain http: run it on
the server's machine or through a tunnel). Admin token: `EEM_ADMIN_TOKEN`, else, for a server on this PC,
the `admin.token` file the server made; never a command-line argument, never printed. Session: `--session`,
else `EEM_SESSION`, else the only one loaded.

The terminal knows `status`, `health`, `sessions`, `members`, `host`, `branch list|new|delete|merge`, `save`,
`versions`, `restore`, `commits` and `export`. `--help` after any word prints its usage. `branch delete` and
`restore` need `--yes` (or a typed `yes`). `--json` prints one object `{ok, code, lines, data}`. Exit codes: 0
done, 1 refused or failed, 2 bad command line, 3 server unreachable.

## History files: `export` (terminal)

```
eem export [session] [file|-] [--format json|md|html] [--yes]
```

`export` writes the whole history of a session (copies, saved versions, who changed what); `-` prints to
the terminal, an existing file is only replaced with `--yes`. It needs the admin token. Importing such a
file into a new session is not in this version of the command line. In the Eden command line, `export`
runs "Export history" and `sqm` runs "Save to disk".