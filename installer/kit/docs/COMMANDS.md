# The `eem` command line

The same commands exist in three places: the in-game panel's command line, the launcher's browser
console, and a terminal (`cli\eem.bat` on Windows, `cli/eem.sh` on Linux/macOS). The terminal needs
Node.js >= 22.18 and talks to a running launcher (default `http://127.0.0.1:8181`) or, with
`--server URL` and `EEM_ADMIN_TOKEN` in the environment, straight to a server.

```
eem status                     where things stand: server, game, session, branch
eem sessions                   list joinable sessions
eem host "Night op" --private  start a session from the open Eden, print the join code
eem join K7Q2MX                join with a code (--password P)
eem who                        who is in, on which copy
eem branch list | new <name> [from <b>] | switch <name> | merge | delete <name>
eem save [label]               save a version
eem versions                   list saved versions
eem restore <revision|label|latest> --yes
eem help [command]
eem                            no words: interactive prompt (history, Tab)
```

Options: `--launcher URL`, `--server URL`, `--client ID`, `--session ID`, `--yes` (confirm a
destructive command), `--json`, `--lang en|fr`, `--timeout MS`. Exit codes: 0 done, 1 refused or
failed, 2 bad command line, 3 nothing to talk to.

`connect`, `disconnect`, `leave`, `undo`, `redo` act inside the game and are only in the in-game panel.
