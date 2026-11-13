# Security tracking (CVE / CWE), evidence only

Last pass: **2026-11-11**, on HEAD `e8656cb` (0.4.4) plus the working tree of this pass. Rule: nothing is listed
as a CVE or advisory unless a tool printed it; a CWE is a classification of a defect found in this code, with the test
that proves it. "Not run" and "not checked" are stated, never filled in.

## 1. Findings in EEM code (CWE)

| Id | CWE | Component | Status | Evidence | Date |
|---|---|---|---|---|---|
| EEM-S01 | CWE-770 (uncontrolled resource use), CWE-674 on the receiving clients | `server/src/operations.ts` `submitOp` | **fixed** | `validateOp` bounded the known fields only; the op was stored with `Object.assign({}, op, ...)`, so an unknown top-level field (up to the 96 KB op cap, nested as deep as JSON allows) was written to the session log and rebroadcast to every client. Reproduced: a 60 KB deep array in `op.junk` was acked and found in `session-*.jsonl`. Now stamped from a field whitelist. Test: `security_server.test.ts` "an unknown top-level op field is not stored or relayed" | 2026-11-11 |
| EEM-S02 | CWE-674, CWE-770 | `protocol.ts` `validatePayload` (`entity.delete`) | **fixed** | the payload of a delete was accepted unchecked (any object or array): a 30000-deep array was acked, logged and relayed. Now `{}` or at most 16 keys / items, nesting <= 4. Test: `security_server.test.ts` "a deep entity.delete payload is refused" | 2026-11-11 |
| EEM-S03 | CWE-674 | `protocol.ts` `validateEnvelope` | **fixed** | a deep array in a field a handler coerces with `String()` (`lock.request.entityId`, `branch.create.name`, `lobby.role.targetId`) threw "Maximum call stack size exceeded" inside the handler (answered `internal`, server survived). Every message is now refused with `too-deep` above 32 levels, measured iteratively. Tests: `security_server.test.ts` (4 kinds, 8000 deep, plus the 32 / 33 boundary) | 2026-11-11 |
| EEM-S04 | CWE-1321 (prototype member keys) | `protocol.ts` `validateOp` | **fixed** | pentest `P10` was KNOWN-OPEN: `toString`, `hasOwnProperty` accepted as entity ids. Now `op-bad-entityId` for any name `Object.prototype` owns. Evidence: `node security/pentest.mjs` P10 PASS, entry removed from `pentest.known-open.json`; `security_server.test.ts` "proto-ids" updated (it asserted the old behaviour as intended) | 2026-11-11 |
| EEM-S05 | CWE-94 (code injection) | `addon/functions/fn_attrAllowed.sqf` | **fixed, not run in Arma** | the client gate for a received **mission** attribute blocked only the substrings `init`, `code`, `expression`, `script` while the server gate (`isCodeKey`) is word based and also covers `condition`, `statement(s)`, `onActivation`, `onLoad`, `onPlace`, ... A mod-added Scenario / Intel / Multiplayer attribute named like that carried SQF past the client while `allowInit` was off, if the server was not the one enforcing it. The client now also calls `fn_isCodeKey` (the same word list). Evidence: `AT95c.missionCodeGate` (structural lint only: `sqf_lint` 0 error; the case itself runs in the next Arma autotest) | 2026-11-11 |
| EEM-S09 | CWE-290 (auth bypass by spoofing / reverse proxy), CWE-306 (missing authentication) | `server/src/server.ts` `isAdmin`, `admin.ts` `tokenOk`, host-slot reclaim, WS `client.join`; launcher tunnel | **fixed** | a cloudflared tunnel targets `http://127.0.0.1:<port>`, so every internet client reaches the server from 127.0.0.1; with no admin token the server answered "no token: already fully open", exposing the admin HTTP API (`/admin/api/*`, `?all=1`, `/v1/client/join`), the stale host-slot reclaim and WS `client.join`, and all clients shared one rate-limit bucket. Reproduced with `node security/pentest.mjs --only=P32 --server=<8e1acf7 checkout>`: FAIL (`/admin/api/overview` answered 200 with `cf-connecting-ip`). Fix, two layers: (1) no token => admin only for a request that is really local (loopback socket AND loopback `Host` AND none of `cf-connecting-ip`, `cf-ray`, `x-forwarded-*`, `forwarded`, `x-real-ip`, ...), limiter keys use the validated `cf-connecting-ip` behind a local tunnel and never trust it on a non-loopback socket; (2) the launcher refuses `tunnel start` for a server whose `/v1/info` has `auth:false` (`server-no-admin-token`); a server the launcher starts always gets a minted token. Evidence: `tests/tunnel_exposure.test.ts` (9 tunnel shapes x every admin route, limiter separation, helper units), `tests/tunnel.test.ts` ("start is refused for a server with no admin token"), pentest P32 PASS (and FAIL on the old server) | 2026-11-11 |
| EEM-S06 | CWE-770 | `snapshots.ts` mission map | **accepted** | the number of distinct `mission.attribute` keys is not capped; an editor can add keys without bound. Bounded by the role permission (`edit`), the 200 msg/s bucket and the 96 KB op cap, and the op log grows the same way for any op. Cap it if a public-session mode is ever added | 2026-11-11 |
| EEM-S07 | CWE-94 (residual) | server `isCodeKey`, client `fn_attrSpec` | **accepted** | the server code gate is name based, it cannot see the Eden control type. The receiving client also treats an attribute as code when its config control is a code editor (`fn_attrSpec`), so an honest receiver refuses it. What nobody can detect: a mod that executes the value of an attribute that has neither a code-like name nor a code control | 2026-11-11 |
| EEM-S08 | CWE-598 (secret in URL) | admin HTTP | **open, advisory** | `node security/pentest.mjs` P23 ADVISORY: `?token=` is accepted (200) | 2026-11-11 |
| EEM-S10 | CWE-770 (resource amplification), CWE-20 (input validation) | `snapshots.ts` `stampWaypointRank`, `protocol.ts` `validatePayload` (`entity.transform`) | **fixed (new code, 0.4.6)** | the server now folds the op log of one group for a waypoint create or reorder. Bounds: `wpIndex` integer 0..9999 (also inside `undo.inverse`), no scan on a log over 50 000 ops, only the ops of the one group are folded, an error leaves the op as sent. `x.crew` uses the existing `x.` bounds (flat list <= 8 scalars, strings <= 200, finite numbers, key <= 48 identifier characters; nested / object / null refused). No new top-level op field (the whitelist in `operations.ts` is unchanged). Tests: `waypoint_live_order.test.ts` (bounds, log bound, unknown branch), `crew_sync.test.ts` (bounds) | 2026-11-12 |
| EEM-S11 | CWE-306 (missing authentication), CWE-290 (reverse proxy) | `server/src/config.ts` `resolveDedicated`, `envfile.ts` `prepareServerEnv`, `limits.ts` `clientKey` | **hardened, not a defect found** | shared public server (`docs/HOSTING.md`): `--public` / `EEM_PUBLIC=1` makes the admin token mandatory whatever the bind (a proxy on the same box reaches the server over loopback) and refuses to start, exit 2, instead of minting a token; `prepareServerEnv` no longer creates the per-user `admin.token` in public mode. `really local` logic unchanged (still false for any proxy header or non-loopback Host; only consulted when no token is set, never in public mode). New opt-in `EEM_TRUST_PROXY=1` keys per-client limiters on the proxy-reported address (last `X-Forwarded-For` entry, `X-Real-IP`) and never affects `reallyLocal`. Known residual: a non-public server behind nginx with its default `Host` and no token can look local (documented, `docs/HOSTING.md`). Evidence: `tests/hosting.test.ts` | 2026-11-13 |

Reviewed and **not a finding** (one line each):

- `genValueOk` (`a.*` and array `mission.attribute` values): recursive but capped at depth 7 and 6000 nodes, so it cannot overflow; `depthOk(p, 12)` runs first for every payload except `entity.delete` (S02).
- `opCarriesCode` / `codeValue` recurse over the value, but only after `validateOp`, so the depth is already bounded; `undo.inverse` is never nested.
- Mission state key `section + '.' + key` always contains a dot and the maps are prototype-less (`nullMap`), so `__proto__` / `constructor` cannot be a key; `FORBIDDEN_KEYS` is checked on the entity id, attribute key, mission key.
- A mod-added mission section is accepted by the client only if `Cfg3DEN >> Mission >> <section>` exists, `Preferences` never, `EEM_*` never (`AT95b`).
- `fn_missingApply.sqf`: `a.` / `x.` values are stored only after `genValid` and the code gate; the real spec gate runs again when the parked record is materialised (`genWrite` / `extWrite`); the parked record is bounded to 200 attributes.
- `fn_missionAttrList.sqf`: attribute names read from the config are restricted to `[A-Za-z0-9_]` and 64 characters; the walk uses an explicit stack, depth 6, 700 names.
- Path handling: `sessionId` is mapped by `safeName` for log file names (pentest P19 PASS), HTTP traversal (P25 PASS), 40 MiB bodies (P26 PASS).
- Log injection: the server logger serialises every value with `JSON.stringify`; `cleanText` strips control characters from names.
- The deep-array test failure `security_server` ("Maximum call stack size exceeded") was the **test client** (`JSON.stringify` in `WsClient.send` overflowed building a 4000-deep object), not the server. The server was probed with raw frames up to 30000 levels: see S01-S03.

## 2. Tools run

| Tool | Result (2026-11-11) |
|---|---|
| `node security/gate.test.mjs` | 23 / 23 pass |
| `node security/semgrep-sqf.test.mjs` | 24 passed, 0 failed |
| `node security/pentest.mjs` (starts its own server on 127.0.0.1, kills only that child) | 29 pass, 0 FAIL, 1 known-open (P10), 1 advisory (P23) **before** the fix; after it P09 / P10 pass, so 30 pass, 0 known-open, 1 advisory |
| `npm audit --json` in `server/` (the only `package-lock.json`) | 0 vulnerabilities (info 0, low 0, moderate 0, high 0, critical 0). Only dev dependencies exist (`@types/node`, `typescript`); the production server has none |
| `cargo audit` in `app/` (`Cargo.lock`, 461 crates, advisory DB updated 2026-11-10) | 0 vulnerabilities; 6 allowed warnings: unmaintained `proc-macro-error` RUSTSEC-2024-0370, `zbus_names` RUSTSEC-2026-0371, `zvariant` RUSTSEC-2026-0370, `zvariant_derive` RUSTSEC-2026-0372; unsound `glib` 0.18.5 RUSTSEC-2024-0429; yanked `async-executor` 1.14.0. These come from the Tauri / GTK dependency tree, not from EEM code |
| Bundled Node runtime | the server is run by the Node on the machine (`node -v` = v26.12.1 here); the launcher embeds the Node binary of the build. **Not checked** against that release line's security releases (no offline source) |

## 3. Re-running

```bash
node security/gate.test.mjs && node security/semgrep-sqf.test.mjs
node security/pentest.mjs
node tests/run.ts --only=security_server
(cd server && npm audit --json)
(cd app && cargo audit)
```

A pentest or test that finds nothing is not proof of absence: the probes are fixed inputs. Gaps in what is probed are
listed in `docs/ci-cd.md` and `docs/TESTING.md` (5c).
