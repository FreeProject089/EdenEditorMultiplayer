# Release checklist

A release here is an unsigned test build for real users. Nothing is signed, published or
tagged by a script: a human does that. Testers follow `docs/TESTERS.md`.

## Checklist

1. **Version.** Edit `version.json`, then `node tools/gen_version.cjs`, then `node tools/version.test.mjs`.
   The release folder and zip are named after the addon version (`EEM-<addon>`).
2. **Checks.**
   ```bash
   node tests/run.ts
   (cd server && ./node_modules/.bin/tsc --noEmit -p tsconfig.json)
   node tools/module_shape.cjs
   node tools/check_encoding.cjs
   node tools/version.test.mjs
   node security/gate.test.mjs
   ```
3. **Autotest in Eden.** `python tools/pack_pbo.py --force-autotest`, open Eden with `@EEM-TEST`
   (`tools\test_game.bat`), expect `DONE ... fail=0`. See `AGENTS.md` section 6.
4. **Duo test on two PCs.** One host, one joiner, the list in `docs/TESTERS.md` section 5. One PC
   cannot run two Arma instances reliably (`AGENTS.md` 4.24).
5. **Build the release.** `node tools/release.cjs` (runs `tools/pack_pbo.py`; `--no-pack` reuses
   `build/`). Output: `dist/EEM-<version>/`, `dist/EEM-<version>.zip` and `.zip.sha256`.
6. **Verify the zip.** `node tools/release_verify.cjs` lists the files with sizes, refuses secrets
   and data, checks `SHA256SUMS`, extracts to a temp folder, starts the server from it on a free
   port and asks `/v1/health` and `/v1/info`. It must end with `VERIFY OK`.
7. **Docker.** `tools\docker_up.bat` (or `tools/docker_up.sh`), then
   `curl http://127.0.0.1:8090/v1/health` returns `ok:true`; `docker compose -f deploy/docker-compose.yml down`.
8. **Checksums.** Publish `dist/EEM-<version>.zip.sha256` next to the zip; the `SHA256SUMS` inside
   covers every file.
9. **Hand over.** Give testers the zip, the checksum, and the server address and session password.
   Never the `admin.token`.

## What is in the zip

`@EEM/` (PBO, `EEM_x64.dll`, `mod.cpp`, logos), `launcher/src`, `server/src` (runtime files, no
tests, no `node_modules`), `build/@EEM` (the copy the launcher installs from), `docs/*.md`,
`Start EEM Launcher.bat`, `Start EEM Server.bat`, `eem-server.example.json`, `README_FIRST.txt`
(FR+EN), `SHA256SUMS`. Zero npm dependencies: Node 22.18+ is enough.

Never in it: `admin.token`, `eem-server.json`, `.env`, `data/`, logs, keys, `.bikey` / `.bisign`.
`tools/release.cjs` refuses to build if one is present.

## CI

`.github/workflows/release.yml` builds the same zip on a `v*` tag push and uploads it as a
workflow artifact. It does not sign, create a GitHub release, or publish anything. The DLL is a
committed binary (`build/dll/EEM_x64.dll`); CI does not rebuild it.

## Not covered

Workshop publication (needs a signing key pair, which this repository does not hold: see
`docs/WORKSHOP.md`), BattlEye compatibility, and anything that needs two real Arma clients.
