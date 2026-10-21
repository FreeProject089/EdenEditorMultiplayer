# The `eem` command line

One vocabulary, three places to type it:

| Where | How |
|---|---|
| the launcher | **Console** view, the **Command line** card (click an example, press Enter) |
| a terminal | `eem.bat <command>` (Windows), `eem.sh <command>` (Linux/macOS); the kit has them in `cli\` |
| the game | the command line of the EEM panel in Eden (the only place `connect`, `disconnect`, `leave`, `undo`, `redo` work) |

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

## In the launcher Console

- The **Commands** block lists the examples by group: click one to fill the input, then Enter.
  Hover for what it does. Tab completes names (branches and versions of the chosen session), the
  up and down arrows walk the history.
- Output is coloured: green for done, red for a refusal (with the closest command and the usage),
  grey for hints. **Copy** puts the whole output on the clipboard, **Clear** empties it.
- **History** keeps your last 50 commands in this browser (passwords never). Click one to reuse it.
- Commands that replace work or cut a link (`branch switch`, `branch delete`, `restore`, `leave`) ask before they run (`--yes` skips the question).

## Use it from a terminal

Open a terminal in the EEM folder with the launcher running (default `http://127.0.0.1:8181`):

```
eem.bat status
eem.bat sessions
eem.bat branch switch roads --yes
eem.bat                          no words: interactive prompt (history, Tab)
```

It needs Node.js >= 22.18. Without the launcher, talk straight to a server with `--server URL` and
`EEM_ADMIN_TOKEN` in the environment (the token is never taken from a command-line argument).

Options: `--launcher URL`, `--server URL`, `--client ID`, `--session ID`, `--yes` (confirm a
destructive command), `--json`, `--lang en|fr`, `--timeout MS`. Exit codes: 0 done, 1 refused or
failed, 2 bad command line, 3 nothing to talk to.

## History files: `export` and `import` (terminal only)

These two move files, so they live in `tools/eem.cjs`, not in the shared command table.

```
eem export <session> [file] [--format json|md|html] [--yes]
eem import <file> [--id NAME] [--title T]
```

`export` writes the whole history of a session (copies, saved versions, who changed what); the default file is `EEM_<session>_<date>.json` in the current folder, `-` prints to the terminal, an existing file is only replaced with `--yes`. `import` creates a NEW session from such a file and prints its id and join code. Both need the admin token (the launcher has it; with `--server` it is `EEM_ADMIN_TOKEN`). Exit codes: 0 done, 1 refused, 2 bad command line, 3 unreachable. In the Eden command line, `export` runs "Export history" and `sqm` runs "Save to disk".
