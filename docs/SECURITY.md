# Security

The security model, the CI gate, the scanners and the list of security findings in EEM code.

## Model

| Component | Runs where | Exposure |
|---|---|---|
| Addon and extension | the player's Arma | talks to one EEM server; writes only mission-folder files (see below) |
| Server | the host's PC, a LAN PC or a VPS | HTTP and WebSocket on one port (8090 by default) |
| EEM app | the player's PC | HTTP on `127.0.0.1:8181`, CSRF token, never exposed |

- The server is authoritative. A client only proposes an op; identity comes from the connection, never from the message body ([PROTOCOL.md](PROTOCOL.md), "Identity and resume token").
- With no admin token, admin rights go only to a request that is really local: loopback socket, loopback `Host`, no proxy header (`limits.reallyLocal`). A tunnel or proxy never counts as local.
- `--public` / `EEM_PUBLIC=1` makes the admin token mandatory and refuses to start without one.
- The EEM app refuses to start a tunnel to a server without an admin token. It sends the local admin token only to a loopback server, and to a remote server only the token saved for that origin.
- Code in attributes and mission files travels only while the host turns on `allowInit`. With it on, any member's SQF runs on every machine that previews the mission.
- Mission files: the extension writes only inside one folder it bound itself (named `<mission>.<world>`, contains `mission.sqm`, not a reparse point), checks path containment, refuses reparse points on the path, writes atomically after a SHA-256 check, and backs up a local version to `.eem-backup` before replacing it. Path and extension rules are enforced on the server and in the extension with the same vectors (`tests/mfile_paths.json`).
- The extension masks `password`, `adminToken`, `resumeToken`, `token`, `code` and `ticket` values in `%TEMP%\EEM_traffic.log`, which rotates past 10 MB.
- No telemetry. The legal texts are in `docs/legal/`.

## CI

| Workflow | Jobs |
|---|---|
| `security.yml` | `gitleaks`, `semgrep`, `trivy-fs`, `trivy-image`, `dast-reports` (calls `dast.yml`), `security-gate` |
| `dast.yml` | nuclei and ZAP baseline against a server and the EEM app started in the runner |
| `pentest.yml` | `security/pentest.mjs` against a server started in the runner |
| `performance.yml` | `check-windows`, `tests-linux`, `slow-tests`, `bench` |
| `e2e.yml` | UI click tests |

`security.yml` runs on pull requests, pushes to `main`, weekly (Monday 04:17 UTC, full-history secret
scan in advisory mode) and on demand. A historical finding from the weekly scan reports without
blocking: old history needs a human decision (rotate the secret, or rewrite history).

There is no deploy workflow: CI builds and scans, and a release is published by hand
([WORKSHOP.md](WORKSHOP.md)). `trivy-image` scans a documented stub image.

### The gate

Scanners only produce reports. `security/gate.mjs` reads them all and gives one verdict. The workflow
runs `security/gate.test.mjs` first.

| Severity | threshold `high` (default) | threshold `medium` | threshold `none` |
|---|---|---|---|
| LOW, INFO | never blocks | never blocks | never blocks |
| MEDIUM | advisory | blocks | advisory |
| HIGH, CRITICAL | blocks | blocks | advisory |

| Case | Result | Setting |
|---|---|---|
| secret found (gitleaks) | blocks at any severity | `SECURITY_BLOCK_SECRETS` (default `true`) |
| CVE with no fix published | advisory | `SECURITY_BLOCK_UNFIXED` (default `false`) |
| missing or unreadable report | fails | |
| invalid threshold | fails | |

```bash
SECURITY_BLOCK_LEVEL=high              # critical | high | medium | none
SECURITY_BLOCK_LEVEL_<TOOL>=medium     # per tool; TRIVY_FS for trivy-fs
SECURITY_BLOCK_SECRETS=true
SECURITY_BLOCK_UNFIXED=false
```

`trivy-image` writes a well-formed empty result, because CI builds no container image. The gate still
requires the file, so a broken job cannot pass as clean.

### Pinned images

Each image is pinned by tag and digest in `.github/workflows/security.yml` and `dast.yml`: gitleaks
`v8.28.0`, semgrep `1.178.0`, trivy `0.74.0` (`aquasec/trivy`), nuclei `v3.11.1`, ZAP `2.17.0`. To
update one, read the new digest from the registry, never from memory:

```bash
curl -sH 'User-Agent: eem' https://hub.docker.com/v2/repositories/zricethezav/gitleaks/tags/v<NEW> | jq -r .digest
```

then update the workflow header and the job variable, and run `node security/gate.test.mjs`.

### DAST scope

Only the target `local` is used: the services start in the runner and are scanned on `127.0.0.1`. The
`staging` target fails unless `STAGING_BASE_URL` is set, its host differs from `PRODUCTION_URL`, and it
is listed in `SECURITY_DAST_ALLOWED_HOSTS`.

The scanned paths are versioned in `security/dast-paths.txt`: `/health`, `/v1/sessions`, `/admin/`,
`/launcher.css`, `/launcher.js`. All are GET routes with no side effect. Mutating routes
(`POST /api/install` and `POST /api/launch` in particular) must never be reachable from those pages by
a GET link. Review the file whenever the UI changes. ZAP and nuclei only send GET requests; the
WebSocket protocol is covered by the pentest.

### Exceptions

`.gitleaksignore`, `.trivyignore` and `.semgrepignore` are empty. An entry is added only for a false
positive, with its reason. A real secret is rotated, never ignored. `security/zap.conf` keeps its rules
commented.

### Fork pull requests

Scanners run with `contents: read`. SARIF upload and the PR comment run only when the head repository
is this repository. Reports are kept 30 days and uploaded before the verdict.

### Fixing a red gate

1. Read `gate-summary.md` in the job summary: tool, severity, blocking or advisory.
2. A real problem: fix the code.
3. A false positive: add it to the matching ignore file with the reason, in the same commit.
4. Re-run locally: `node security/gate.test.mjs` and `node security/gate.mjs --out summary.md`.
5. Never get a green gate by turning off `SECURITY_BLOCK_SECRETS`.

## SQF text rules

Semgrep has no SQF language. `security/semgrep-sqf.yml` uses `generic` with `pattern-regex`, so the
rules are text rules with false positives and blind spots. `security/semgrep-sqf.test.mjs` checks both
directions for every rule: it fires on the faulty form and stays quiet on the fixed one. A new rule
comes with its two tests. The `sleep` rule covers `addon/scripts/` and `addon/config.cpp` only, because
a text rule cannot see an enclosing `spawn`.

## Pentest

```powershell
node security/pentest.mjs                 # all probes against a server it starts itself
node security/pentest.mjs --only=P11,P12
node security/pentest.mjs --strict        # known-open failures also exit 1
node security/pentest.mjs --server=<path>\server\src\index.ts
```

It starts a server on `127.0.0.1` with a temporary data folder and an admin token, and checks that it
stays up and refuses: oversized frames, malformed JSON, binary and reserved-bit frames, JSON bombs,
hostile kinds, prototype-shaped ids, identity forgery, password bypasses, huge identifiers, `ui.query`
authorisation, admin gating, cross-origin requests, path traversal, 40 MiB bodies, floods, idle sockets
and slowloris.

Statuses: `PASS`; `FAIL` (exit 1); `KNOWN-OPEN` (listed in `security/pentest.known-open.json`, exit 0;
`PENTEST_STRICT=true` fails it); `ADVISORY`; `FIXED?` (listed as known-open but passing: delete the
entry). A probe is never weakened to pass.

## Running everything

```bash
node security/gate.test.mjs && node security/semgrep-sqf.test.mjs
node security/pentest.mjs
node tests/run.ts --only=security_server
(cd server && npm audit --json)
(cd app && cargo audit)
python extension/ext_selftest.py
python extension/mfile_selftest.py
```

A scan or probe that finds nothing is not proof of absence.

## Findings

Rule: a CVE is listed only if a tool printed it; a CWE classifies a defect found in this code, with the
test that proves the fix.

| Id | CWE | Component | Status | Summary | Test |
|---|---|---|---|---|---|
| S01 | 770 | `operations.ts` `submitOp` | fixed | unknown top-level op fields were stored and relayed; ops are now stamped from a field whitelist | `security_server.test.ts` |
| S02 | 674, 770 | `protocol.ts` `entity.delete` payload | fixed | payload was unchecked; now `{}` or at most 16 keys, nesting 4 | `security_server.test.ts` |
| S03 | 674 | `protocol.ts` `validateEnvelope` | fixed | deep arrays overflowed handlers; messages deeper than 32 levels are refused (`too-deep`) | `security_server.test.ts` |
| S04 | 1321 | `protocol.ts` `validateOp` | fixed | `Object.prototype` names as entity ids; refused | pentest P10 |
| S05 | 94 | `fn_attrAllowed.sqf` | fixed | client mission-attribute code gate used a shorter word list than the server; now `fn_isCodeKey` | autotest `AT95c` |
| S06 | 770 | `snapshots.ts` mission map | accepted | distinct `mission.attribute` keys are not capped; bounded by `edit`, rate limit and op size | |
| S07 | 94 (residual) | `isCodeKey`, `fn_attrSpec` | accepted | a mod that executes an attribute with neither a code-like name nor a code control cannot be detected | |
| S08 | 598 | admin HTTP | open, advisory | `?token=` is still accepted (logged as deprecated) | pentest P23 |
| S09 | 290, 306 | `server.ts` `isAdmin`, `admin.ts`, tunnel | fixed | a tunnel reaches the server from 127.0.0.1; admin now needs a really local request, limiters key on the forwarded address | `tunnel_exposure.test.ts`, `tunnel.test.ts`, pentest P32 |
| S10 | 770, 20 | `stampWaypointRank`, `entity.transform` | fixed | route-rank folding bounded (`wpIndex` 0..9999, 50000-op log bound, one group) | `waypoint_live_order.test.ts`, `crew_sync.test.ts` |
| S11 | 306, 290 | `config.ts`, `envfile.ts`, `limits.ts` | hardened | public mode requires a token; `EEM_TRUST_PROXY=1` keys limiters on the proxy address | `hosting.test.ts` |
| S12 | 22, 59, 434, 770 | mission files (`mfiles.ts`, extension) | hardened | remote file writes: path, extension, size, role, folder binding, reparse points, atomic writes, backups | `mfiles.test.ts`, `mfile_session.test.ts`, `mfile_selftest.py` |
| S13 | 287, 613 | `lobby.ts` `checkJoin` | deliberate | a valid resume token for an existing record skips the session password; the token does not expire while the record exists | `preview_resume.test.ts` |
| S14 | 770, 400 | `server.ts` WebSocket reassembly, pings | fixed | empty continuation frames grew memory; parts are charged and capped at 1024, pings use the message bucket | `security_server.test.ts` |
| S15 | 350, 1385 | `server.ts` `originAllowed` | fixed | DNS rebinding to 127.0.0.1; a same-host DNS origin is trusted only on dedicated/public servers, `EEM_ALLOWED_HOSTS`, or behind a local tunnel | `security_server.test.ts` |
| S16 | 287, 639 | `session.join` slot adoption | fixed | a known `clientId` without a token could take a member's slot; now `resume-token-required` | `security_server.test.ts` |
| S17 | 348, 307 | `limits.ts` `clientKey` | fixed | spoofable forwarding headers; exactly one header is read (`EEM_PROXY_HEADER`, default `X-Forwarded-For`) | `hosting.test.ts` |
| S18 | 79, 829, 346, 73 | EEM app admin proxy, `armaDirOk` | fixed | a remote server's console ran on the app origin; only a loopback console is proxied; UNC and device paths refused | `launcher.test.ts` |
| S19 | 522, 201, 319 | EEM app `serverToken()` | fixed | the local admin token was sent to remote servers | `launcher.test.ts` |
| S20 | 770, 400 | extension `wsRecvText` | fixed | unbounded fragmented messages; whole message capped at 8 MiB, control frames checked | `ext_selftest.py` |
| S21 | 770, 400 | extension JSON parser, mfile queue | fixed | parser capped at 200000 values, mfile queue at 64 MiB | `ext_selftest.py` |
| S22 | 532, 779 | extension traffic log | fixed | secrets were logged; now masked, log rotates at 10 MB | `ext_selftest.py` |
| S23 | 200 | extension `connect` outbox | fixed | frames queued for one server were sent to the next; dropped on a server change | `ext_selftest.py` |
| S24 | 367-like | extension `mfBackup` | fixed | backups in the same second overwrote each other; each backup has its own folder | `mfile_selftest.py` |
| S25 | 284 | `lobby.kick` | accepted | a kicked member who knows the password can rejoin as a new editor; change the password after a kick | |
| S26 | 200 (residual) | extension `server.token`, explicit admin token | accepted | the local admin token is readable by SQF; an explicit `--admin-token` is sent to the server it names | |

Dependencies: the production server has no npm dependency; `npm audit` covers the dev dependencies in
`server/`. `cargo audit` covers the Tauri app in `app/`; its remaining warnings come from the Tauri and
GTK dependency tree.
