# Security

!!! abstract "In short"
    Anyone who reaches the server's port can talk to it, and a mission can carry code that runs on every member's
    PC. The server decides everything, code sync is off for public sessions, and a tested CI gate blocks secrets and
    high-severity findings.

<a id="the-threat-model"></a>

## Who can reach what?

Anyone who reaches the server's port. The player's PC exposes nothing to the network.

```mermaid
flowchart LR
  subgraph PC["Player PC"]
    E["Eden and addon"] --> X["Extension"]
    X --> MF[("Bound mission folder")]
    APP["EEM app"]
  end
  X -- "ws or wss" --> SRV["EEM server"]
  APP -- "admin API" --> SRV
  T["cloudflared tunnel"] --> SRV
  P["Reverse proxy, TLS"] --> SRV
  NET(("Anyone who can reach the port")) --> T
  NET --> P
  NET --> SRV
```

| Component | Runs where | What it exposes |
|---|---|---|
| Addon and extension | the player's Arma | talks to one EEM server; writes files only inside the mission folder it bound |
| Server | the host's PC, a LAN PC or a VPS | HTTP and WebSocket on one port, 8090 by default |
| EEM app | the player's PC | nothing: it listens on no port except a loopback one that only brings its window to the front |

The old Node app served its UI on `127.0.0.1:8181` and had to defend it against every website the player visited.
It was removed in 0.7.0, with findings S18 and S19 that applied to it
([The EEM app](app.md#the-old-app-while-it-still-ships)).

<a id="the-server-decides"></a>

### What stops a client from cheating?

The server. A client only proposes an op; identity comes from the connection, never from the message body
([Protocol](protocol.md)).

- Every op is checked against a field whitelist, with caps on size and nesting.
- Each socket is rate-limited.
- Restore and merge into `main` need the host or an admin.
- A personal branch takes writes only from its owner, the host and admins.
- Only the host changes code sync.

<a id="the-admin-token"></a>
<a id="admin-token"></a>

### Why does the admin token matter so much?

It is the key to the whole server: whoever holds it reads and closes every session. Where it comes from, its
length and the strict-mode rules are in [Server](server.md#admin-token).

- With no token, admin rights go only to a really local request. A tunnel or proxy on the same PC never counts.
- The Rust server reads the token from the `x-eem-admin` header only, and refuses it in the query string or a body:
  URLs end up in logs and `Referer` headers.
- Wrong credentials back off per caller, with `429` and `Retry-After`.
- The app sends this PC's admin token only to `http://127.0.0.1:<port>`. Elsewhere it asks for that server's token
  or a join code, and remembers one only if the user ticks the box.

<a id="code-sync"></a>

### Can a session run my code on your machine?

Only while the session setting `allowInit` is on. That code runs on every member's PC when the mission is previewed
or played.

It covers init fields, trigger and waypoint code, module scripts and the mission folder's code files.

| Rule | Detail |
|---|---|
| Server default | on for a private session (the host chose who joins), off for a public one (any stranger could push SQF) |
| Host's own defaults | stored by the first-start setup in Eden (private on, public off), sent when that player hosts |
| Who changes it | the host only: the panel shows the toggle to the host, and the server refuses anyone else |
| While off | stored code is withheld from members, join-code readers of the admin API, replicas and exports. Only the admin token sees it |
| Detection | the client gate (`EEM_fnc_isCodeKey`) gives the server's verdict (`is_code_key`, `server-rs/src/protocol.rs`) on every name. One list of names and verdicts, `tests/fixtures/code_keys.json`, is run through both: by the server test `code_keys_match_fixture`, and by autotest `AT395` from the table `node tools/gen_codekeys.cjs` writes (`--check`, in `tools/check.bat`, fails when the table and the list differ). `fn_attrSpec.sqf` also treats as code an attribute whose control is a code editor or whose config `expression` compiles or runs `_value` |

A mod that runs an attribute with neither a code-like name nor a code control cannot be detected (finding S07).

<a id="network-exposure"></a>

### What does the network see?

Plain HTTP and WebSocket unless you add TLS. Over `ws://`, passwords and join codes cross the network in clear: on
the internet, use the tunnel or a [TLS reverse proxy](server.md#tls-with-a-reverse-proxy).

- EEM adds no firewall rule and never asks for elevation. Windows asks by itself the first time a server listens
  for other PCs.
- A server the app or the game starts always has an admin token.
- A tokenless server never gives admin rights through a tunnel: tunnel requests carry proxy headers (finding S09).

### How is the tunnel program trusted?

By one pin, `installer/bi/setup/cloudflared.json` (version, official GitHub URL, SHA-256), shared by the app, the
installer and the extension.

- The file is checked after download and before every start; a copy that does not match never runs.
- Downloads follow redirects only to GitHub hosts.
- The extension caches hashes, never a verdict.

<a id="files-on-the-players-pc"></a>

### What can EEM write on a player's PC?

Only the mission folder it bound, a session-owned copy, and a safety copy in the Arma profile.

| What | Rule |
|---|---|
| Mission files | written only inside one folder the extension bound itself: named `<mission>.<world>`, holds `mission.sqm`, not a reparse point |
| Each write | path containment checked, written atomically after a SHA-256 check, a replaced file backed up to `.eem-backup` |
| Copy on this PC | writes only a folder the session owns; a same-name mission not made for the session is never overwritten |
| Safety copy | kept in the Arma profile before a restore, a join or a branch switch replaces the scene |
| Traffic log | `%TEMP%\EEM_traffic.log` masks `password`, `adminToken`, `resumeToken`, `token`, `code` and `ticket`; whole frames only at the `trace` level ([Extension](extension.md#see-what-it-is-doing)) |

The server and the extension test the same path vectors (`tests/mfile_paths.json`).

<a id="on-the-servers-disk"></a>

### How is data on the server's disk protected?

By atomic writes, a hash-chained log and hashed secrets.

- Every store file is written to a temporary file, synced, then renamed. A file that does not read is moved aside as
  `<file>.bad-<ms>`, never silently replaced.
- A server adopting a copy in a host handoff refuses to start when the copy's chain differs from the agreed one.
- Resume tokens and session passwords are stored as hashes. A stolen replica gives the same hashes a server's own
  files hold, and a rotated token makes an old copy useless.

<a id="other-choices"></a>

### What else limits the attack surface?

| Choice | Detail |
|---|---|
| No runtime dependency in the server | the standard library only; `unsafe` allowed in one file, `server-rs/src/sys.rs` |
| The native app's crates | a short list, checked by `deps-policy` ([The EEM app](app.md#dependencies)) |
| BattlEye | refuses the unsigned extension. The app never passes `-useBE`, and a signed PBO does not make the DLL BattlEye-safe |
| No telemetry | nothing is uploaded: the problem report is a zip on the player's disk. Legal texts are in `docs/legal/` |

<a id="ci"></a>

## CI: which workflows check security?

`security.yml` runs the scanners and the gate on every pull request, on pushes to `main`, weekly and on demand.

| Workflow | Jobs |
|---|---|
| `security.yml` | `gitleaks`, `semgrep`, `trivy-fs`, `trivy-image`, `deps-policy`, `dast-reports` (calls `dast.yml`), `security-gate` |
| `dast.yml` | nuclei and a ZAP baseline against the Rust server, built and started in the runner |
| `pentest.yml` | `security/pentest.mjs` against the Rust server, built and started in the runner |
| `performance.yml` | `check-windows`, `tests-linux`, `slow-tests`, `bench` |
| `e2e.yml` | `ui-e2e` (UI click tests) and `live-peer` (the live-test peer with a stand-in game) |
| `release.yml` | on a `v*` tag: builds an unsigned portable zip, kept as a workflow artifact only |
| `pages.yml` | publishes `site/` to GitHub Pages |

The weekly run adds a full-history secret scan, advisory only. No workflow publishes a release: that is done by hand
([Release](release.md)).

The DAST, the pentest and `tests/run.ts` (with `tests/admin_auth.test.ts` and `tests/security_server.test.ts`) run
against the Rust server that ships. `node security/pentest.mjs --server <binary>` aims the probes at another build,
the negative control.

### What does `deps-policy` enforce?

AGENTS.md rule 3. It runs `security/deps.mjs` after its self-test, `deps.test.mjs`.

- `server-rs` and `eem-common` may lock no crate but themselves.
- `app-native` may depend only on the crates rule 3 names.
- The gate requires its report, and a breach blocks whatever the thresholds.

<a id="the-gate"></a>

### The gate: when does a finding block?

At HIGH and CRITICAL by default; a secret always. Scanners only write reports: `security/gate.mjs` reads them all and
gives one verdict, after the workflow runs `security/gate.test.mjs`.

| Severity | threshold `high` (default) | threshold `medium` | threshold `none` |
|---|---|---|---|
| LOW, INFO | never blocks | never blocks | never blocks |
| MEDIUM | advisory | blocks | advisory |
| HIGH, CRITICAL | blocks | blocks | advisory |

| Case | Result | Setting |
|---|---|---|
| secret found (gitleaks) | blocks at any severity | `SECURITY_BLOCK_SECRETS` (default `true`) |
| CVE with no published fix | advisory | `SECURITY_BLOCK_UNFIXED` (default `false`) |
| crate outside AGENTS.md rule 3 (`deps-policy`) | blocks, always | |
| missing or unreadable report | fails | |
| invalid threshold | fails | |

```bash
SECURITY_BLOCK_LEVEL=high              # critical | high | medium | none
SECURITY_BLOCK_LEVEL_<TOOL>=medium     # per tool; TRIVY_FS for trivy-fs
SECURITY_BLOCK_SECRETS=true
SECURITY_BLOCK_UNFIXED=false
```

`trivy-image` writes a well-formed empty result because CI builds no image. The gate still requires the file, so a
broken job cannot pass as clean.

<a id="pinned-images"></a>

### How do I update a pinned scanner image?

Read the new digest from the registry, never from memory. Each image is pinned by tag and digest in
`.github/workflows/security.yml` and `dast.yml`.

1. Read the new digest from the registry.
2. Update the workflow header and the job variable.
3. Run `node security/gate.test.mjs`.

<a id="dast-scope"></a>

### What does the DAST scan?

The server started in the runner, on `127.0.0.1` (the `local` target only). The paths are in
`security/dast-paths.txt`: GET routes with no side effect.

- A route that changes state must never be reachable from those pages through a GET link.
- Review the file when a UI changes.
- The WebSocket protocol is the pentest's job.

<a id="exceptions"></a>

### Where do false positives go?

In `.gitleaksignore`, `.trivyignore` or `.semgrepignore`, each with its reason. A real secret is rotated, never
ignored.

<a id="fixing-a-red-gate"></a>

### How do I fix a red gate?

1. Read `gate-summary.md` in the job summary: tool, severity, blocking or advisory.
2. A real problem: fix the code.
3. A false positive: add it to the matching ignore file with the reason, in the same commit.
4. Run it again locally: `node security/gate.test.mjs` and `node security/gate.mjs --out summary.md`.
5. Never turn off `SECURITY_BLOCK_SECRETS` to get a green gate.

<a id="sqf-text-rules"></a>

## SQF text rules: how is SQF scanned?

With text rules. Semgrep has no SQF language, so `security/semgrep-sqf.yml` uses `generic` with `pattern-regex`:
expect false positives and blind spots.

`security/semgrep-sqf.test.mjs` checks both directions for every rule: it fires on the faulty form and stays quiet
on the fixed one. A new rule comes with its two tests.

<a id="pentest"></a>

## How do I run the pentest?

With `security/pentest.mjs`. It starts its own Rust server on `127.0.0.1` with a temporary data folder and an admin
token, and talks only to that server.

```powershell
node security/pentest.mjs                 # every probe against the Rust server it starts itself (cargo build --release first)
node security/pentest.mjs --only=P11,P12
node security/pentest.mjs --strict        # known-open failures also exit 1
```

It checks that the server stays up and refuses:

- oversized frames, malformed JSON, JSON bombs, hostile kinds, prototype-shaped ids;
- identity forgery, password bypasses, admin gating;
- cross-origin requests, path traversal, large bodies;
- floods and slowloris.

| Status | Meaning |
|---|---|
| `PASS` | the probe held |
| `FAIL` | exit 1 |
| `KNOWN-OPEN` | listed in `security/pentest.known-open.json`, exit 0 |
| `ADVISORY` | reported, never blocks |
| `FIXED?` | listed as known-open but passing: delete the entry |

A probe is never weakened to make it pass.

<a id="running-everything"></a>

## How do I run every security check?

```bash
node security/gate.test.mjs && node security/semgrep-sqf.test.mjs && node security/deps.test.mjs
node security/deps.mjs
node security/pentest.mjs
node tests/run.ts --only=security_server
(cd server-rs && cargo test)
python extension/ext_selftest.py
python extension/mfile_selftest.py
```

Dependency audits:

- The Rust server has no dependency to audit.
- `npm audit` in `tests/` covers the test suite's development dependencies (`typescript`, `@types/node`).
- Nothing in CI audits the native app's crates yet; `cargo audit` in `app-native/` does it by hand.

A scan that finds nothing is not proof that there is nothing.

<a id="findings"></a>

## Which findings are known?

26, numbered S01 to S26: most fixed, a few accepted with their reason. A CVE is listed only if a tool printed it; a
CWE classifies a defect found in this code, with the test that proves the fix.

The Component names are the retired Node server's, where most were found. The Rust server carries the same checks;
the `security_server` tests run against it, and the Rust unit tests their comments name cover what the wire cannot
reach.

??? info "Every finding"
    | Id | CWE | Component | Status | Summary | Test |
    |---|---|---|---|---|---|
    | S01 | 770 | `submitOp` | fixed | unknown top-level op fields were stored and relayed; ops are stamped from a whitelist | `security_server.test.ts` |
    | S02 | 674, 770 | `entity.delete` payload | fixed | payload was unchecked; now `{}` or at most 16 keys, nesting 4 | `security_server.test.ts` |
    | S03 | 674 | `validateEnvelope` | fixed | deep arrays overflowed handlers; deeper than 32 levels is refused | `json::tests::deep_nesting_is_bounded`, `protocol::tests::deep_wire_messages_answer_like_node` (Rust) |
    | S04 | 1321 | `validateOp` | fixed | `Object.prototype` names as entity ids; refused | pentest P10 |
    | S05 | 94 | `fn_attrAllowed.sqf` | fixed | the client code gate used a shorter word list than the server; now `fn_isCodeKey` | autotest `AT95c` |
    | S06 | 770 | snapshot mission map | accepted | distinct mission attribute keys are not capped; bounded by role, rate limit and op size | |
    | S07 | 94 (residual) | `isCodeKey`, `fn_attrSpec` | accepted | a mod that runs an attribute with no code-like name, no code control and no `expression` that compiles `_value` cannot be detected | autotest `AT395`, `AT397` |
    | S08 | 598 | admin HTTP | fixed | the Node server accepted `?token=` and logged it as deprecated; the Rust server refuses it | pentest P23 |
    | S09 | 290, 306 | admin, tunnel | fixed | a tunnel reaches the server from 127.0.0.1; admin needs a really local request | `tunnel_exposure.test.ts`, pentest P32 |
    | S10 | 770, 20 | waypoint rank | fixed | route-rank folding bounded | `waypoint_live_order.test.ts` |
    | S11 | 306, 290 | config, token file, limits | hardened | public mode requires a token; `EEM_TRUST_PROXY=1` keys limiters on the proxy address | `hosting.test.ts` |
    | S12 | 22, 59, 434, 770 | mission files | hardened | path, extension, size, role, folder binding, reparse points, atomic writes, backups | `mfiles.test.ts`, `mfile_selftest.py` |
    | S13 | 287, 613 | `checkJoin` | deliberate | a valid resume token skips the session password while the member record exists | `preview_resume.test.ts` |
    | S14 | 770, 400 | WebSocket reassembly | fixed | empty continuation frames grew memory; parts capped at 1024 | `security_server.test.ts` |
    | S15 | 350, 1385 | `originAllowed` | fixed | DNS rebinding to 127.0.0.1 | `security_server.test.ts` |
    | S16 | 287, 639 | slot adoption | fixed | a known `clientId` without a token could take a member's slot | `security_server.test.ts` |
    | S17 | 348, 307 | `clientKey` | fixed | spoofable forwarding headers; exactly one header is read (`EEM_PROXY_HEADER`) | `hosting.test.ts` |
    | S18 | 79, 829, 346, 73 | old app's admin proxy | fixed | a remote server's console ran on the app's origin; UNC and device paths refused. The native app has no proxy | retired with the old app |
    | S19 | 522, 201, 319 | old app's `serverToken()` | fixed | the local admin token was sent to remote servers. The native app sends it to `127.0.0.1` only | retired with the old app |
    | S20 | 770, 400 | extension `wsRecvText` | fixed | unbounded fragmented messages; capped at 8 MiB | `ext_selftest.py` |
    | S21 | 770, 400 | extension JSON parser | fixed | parser capped at 200000 values, mission-file queue at 64 MiB | `ext_selftest.py` |
    | S22 | 532, 779 | extension traffic log | fixed | secrets were logged; now masked | `ext_selftest.py` |
    | S23 | 200 | extension outbox | fixed | frames queued for one server were sent to the next | `ext_selftest.py` |
    | S24 | 367-like | extension `mfBackup` | fixed | backups in the same second overwrote each other | `mfile_selftest.py` |
    | S25 | 284 | kick | accepted | a removed member who knows the password can rejoin; change the password | |
    | S26 | 200 (residual) | extension `server.token` | accepted | the local admin token is readable by SQF | |
