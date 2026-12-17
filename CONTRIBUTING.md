# Contributing to EEM

[Français](CONTRIBUTING.fr.md)

EEM is an Arma 3 mod for the Eden editor, plus the server that keeps everybody in sync and a desktop app that
starts it all. Bug reports, fixes, translations and compatibility addons are welcome. This page says what a pull
request needs to get merged. The day-to-day how-to is in [docs/dev/contributing.md](docs/dev/contributing.md),
and the engine traps we already fell into are in [AGENTS.md](AGENTS.md). Read AGENTS.md before you touch SQF:
every rule in it cost someone an evening.

## Reporting a bug

Report it in this order: on [Discord](https://discord.gg/9nv24TgwMu), then in the
[Steam discussion](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/), then
as a [GitHub issue](https://github.com/FreeProject089/EdenEditorMultiplayer/issues). Say what you did, what you
expected and what happened, the EEM version, and whether you run the Workshop copy. Attach a problem report if
you can: in Eden it is under the help page (?) as **Create a problem report…**, and the app has the same entry
under Help. It builds a zip with the logs, and masks passwords and tokens before anything is written.

Security problems do not go in a public issue: contact the maintainer privately. The security model and the
known findings are in [docs/dev/security.md](docs/dev/security.md).

## Getting set up

| Tool | Version | For |
|---|---|---|
| Node | 22.18 or newer | the tests and every script in `tools/`; TypeScript runs with its types stripped, no build step |
| Python | 3.10 or newer | `tools/pack_pbo.py`, the image tools, the docs site |
| Rust (cargo) | stable | `server-rs/` (the Rust server) and `app-native/` (the native app) |
| MSVC build tools | 2022 or newer | the extension DLL, only if you change it |
| Arma 3 | Steam | the in-engine autotest; nothing else proves SQF works |

```bash
cd tests && npm ci && cd ..             # dev dependencies only: typescript, @types/node (the typecheck)
pip install -r requirements-docs.txt     # MkDocs and its theme, pinned; only to build the docs site
```

Nothing from npm, crates.io or PyPI ships to players, and it has to stay that way. The Python packages are
build-time tools for the documentation site; the Rust server uses the standard library only.

## Run the checks

The full list, and when each one matters, is in [AGENTS.md](AGENTS.md) section 5 and in
[docs/dev/contributing.md](docs/dev/contributing.md#run-the-checks-first). The core ones:

```bash
node tests/run.ts
node tools/module_shape.cjs
node tools/sqf_lint.cjs
node tools/config_lint.cjs
node tools/docs_check.cjs
python -m mkdocs build --strict
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
python tools/pack_pbo.py
```

Run them once before you start, so you know the tree was green, and again before you push. If one was already
red before you touched anything, say so in the pull request instead of fixing it on the side.

Changed the Eden panel? Also `node tools/gen_dock.cjs --check`, `node tools/dock_geometry.cjs` and
`node tools/check_dialog.cjs`. Changed Rust? `cargo test` in the crate you touched.

Changed anything under `addon/`? Try it in Arma. Static checks do not load SQF, and a file with one statement the
engine refuses does not load at all, quietly. The steps are in the contributor guide. Say in the pull request
whether you ran it in the game and what the RPT showed.

## What a good pull request looks like

Small enough to review in one sitting. One subject, one change: a fix, a refactor and a restyle in the same pull
request will come back to be split.

Commits follow the same idea. Imperative mood, no trailing period ("Keep scale after a remote move"), and a body
that says why, because the diff already says what. Do not commit `build/`, `*.pbo` or `tests/RESULTS.md`.

A behaviour change comes with its docs (both languages) and a test that proves the behaviour, not one that greps
the source. A test you have never seen fail proves nothing: break the code once and watch the test catch it.

The description answers three questions in your own words:

1. What does this change, and why?
2. How did you test it? Which checks, and did it run in Arma?
3. What could it break?

And the ground rules, which do not move:

- **Protocol `v:1` only grows.** Add fields and message kinds; never remove or rename one. Unknown input is
  ignored, not rejected. Additions go in [docs/dev/protocol.md](docs/dev/protocol.md).
- **The server decides.** A client sends an intent, never a state.
- **No runtime dependency.** If you think you need one, open an issue first.
- **No secrets in the repository.** No private key, token or `.pem`. Signing is done by the maintainer.
- **Generated files are not edited by hand.** The list is in the contributor guide.

## AI-assisted contributions

You may use AI tools to write code for EEM. Two conditions apply, and a pull request that fails either one will
not be merged.

1. **The pull request text is written by a human.** Title, description, and every reply in the review are yours,
   typed by you. Generated summaries are not accepted, even edited ones. A short, plain description is fine.
2. **You understand what you are adding.** You must be able to explain every change in your pull request and
   answer questions about it during review: what it does, why it is correct, and how it fits the rest of the
   code. "The tool wrote it" is not an answer.

Say in the description which parts were written with an AI tool. You are responsible for the whole contribution
either way, including its licence: everything you submit must be yours to submit under the project licence.

Automated agents that open pull requests on their own, with nobody behind them who can answer for the change,
are not accepted.

## Adding a compatibility addon

Your favourite Eden mod stores values EEM does not send? An official addon fixes that without touching the mod.
It is a folder `addons/<id>/` with an `addon.json` and a `sheet.hpp` that names the mod's attributes; code only
when a bridge really needs it. In short:

1. Write `addon.json` and `sheet.hpp`, and say in a comment where each fact comes from.
2. Run `node tools/compat_lint.cjs`, then `node tools/gen_compat.cjs`, then `node tools/gen_compat.cjs --check`.
3. Build with `python tools/pack_pbo.py`, run `node tools/compat_check.cjs "<mod folder>"` and paste the output
   into the pull request.
4. Write the manifest with `node tools/compat_manifest.cjs <id>`.

The full checklist, the sheet format and worked examples are in
[docs/dev/mod-compat.md](docs/dev/mod-compat.md#adding-an-official-addon). Never copy the mod's code into the
sheet: a sheet names things, it does not reimplement them.

## Adding a language

One file per language. In short:

1. Create it: `node tools/i18n_new.cjs <code>` writes `i18n/<code>.json` with every key still in English.
2. Translate the values, keep `%1` and `{name}`, and keep panel labels about as short as the English ones.
3. Check it: `node tools/i18n_check.cjs <code>`.
4. Generate and test: `node tools/gen_i18n.cjs`, `node tools/gen_dock.cjs`, `node tools/gen_console.cjs`,
   `node tools/i18n.test.mjs`.

Details, the glossary and what is never translated: [docs/dev/translating.md](docs/dev/translating.md).

## Where to ask

On [Discord](https://discord.gg/9nv24TgwMu) for questions and "is this a bug or me", in the
[Steam discussion](https://steamcommunity.com/workshop/filedetails/discussion/3848662766/570430548526364304/) if you
have no Discord, in [GitHub issues](https://github.com/FreeProject089/EdenEditorMultiplayer/issues) for anything that should be
tracked. If you plan something big, open an issue first; it is cheaper to argue about a design than about a
finished pull request.

## Licence

EEM is released under the GNU General Public License v3.0 (see [LICENSE](LICENSE)). By contributing, you agree
that your contribution is released under the same licence.
