# Contributing to EEM

EEM is an Arma 3 mod for the Eden editor, with a Node server and a desktop launcher.
Bug reports, fixes and features are welcome. This page covers what a pull request needs
to be merged. The practical how-to lives in
[`docs/CONTRIBUTING_GUIDE.md`](docs/CONTRIBUTING_GUIDE.md), and the engine and language
pitfalls in [`AGENTS.md`](AGENTS.md). Read `AGENTS.md` before touching SQF.

## Reporting a bug

Open an issue with:

- what you did, what you expected, what happened;
- the EEM version (About screen, or `version.json`) and whether you use the Steam
  Workshop copy;
- a problem report if you can: in the app or in Eden, **Report a problem** builds a zip
  with the logs and masks passwords and tokens.

Security problems do not go in a public issue: contact the maintainer privately. The
security model and the known findings are in [`docs/SECURITY.md`](docs/SECURITY.md).

## Setting up

| Tool | Version | Used for |
|---|---|---|
| Node | 22.18 or newer | runs the TypeScript directly, no build step |
| Python | 3.10 or newer | `tools/pack_pbo.py` |
| Arma 3 | Steam | the only way to run the in-engine autotest |

```bash
cd server
npm install    # dev dependencies only: typescript, @types/node
```

Nothing from npm is needed at runtime, and it has to stay that way.

## Before you open a pull request

Run the checks. Each one is fast and catches a different kind of mistake.

```bash
node tests/run.ts
cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json && cd ..
node tools/module_shape.cjs
node tools/sqf_lint.cjs
node tools/config_lint.cjs
node security/gate.test.mjs
node security/semgrep-sqf.test.mjs
python tools/pack_pbo.py
```

If you changed the Eden UI, also run `node tools/gen_dock.cjs --check`,
`node tools/dock_geometry.cjs` and `node tools/check_dialog.cjs`.

If you changed anything under `addon/`, try it in Arma. Static checks do not load SQF,
and a file with one refused statement does not load at all. The steps are in the
contributor guide. Say in the pull request whether you ran it in the game and what the
RPT showed.

## Ground rules

- **Protocol `v:1` only grows.** Add fields and message kinds; never remove or rename
  one. Unknown input is ignored, not rejected. Document additions in
  `docs/PROTOCOL.md`.
- **The server decides.** A client sends an intent, never a state.
- **No runtime dependency.** If you think you need one, open an issue first.
- **No secrets in the repository.** No private keys, tokens or `.pem` files. Signing is
  done by the maintainer.
- **Generated files are not edited by hand.** The list is in the contributor guide.
- **Behaviour changes come with their docs and a test.** A test you have never seen fail
  proves nothing: break the code once and watch the test catch it.

## Commits

- One subject, one change.
- Imperative mood, no trailing period.
- The body says why. The diff already says what.
- Do not commit `build/`, `*.pbo` or `tests/RESULTS.md`.

## Pull requests

Keep them small enough to review. A pull request that mixes a fix, a refactor and a
restyle will be sent back to be split.

The description has to answer three questions in your own words:

1. What does this change, and why?
2. How did you test it? Which checks, and was it run in Arma?
3. What could it break?

## AI-assisted contributions

You may use AI tools to write code for EEM. Two conditions apply, and a pull request
that fails either one will not be merged.

1. **The pull request text is written by a human.** Title, description, and every reply
   in the review are yours, typed by you. Generated summaries are not accepted, even
   edited ones. A short, plain description is fine.
2. **You understand what you are adding.** You must be able to explain every change in
   your pull request and answer questions about it during review: what it does, why it
   is correct, and how it fits the rest of the code. "The tool wrote it" is not an
   answer.

Say in the description which parts were written with an AI tool. You are responsible
for the whole contribution either way, including its licence: everything you submit
must be yours to submit under the project licence.

Automated agents that open pull requests on their own, with nobody behind them who can
answer for the change, are not accepted.

## Licence

EEM is released under the GNU General Public License v3.0 (see [`LICENSE`](LICENSE)).
By contributing, you agree that your contribution is released under the same licence.
