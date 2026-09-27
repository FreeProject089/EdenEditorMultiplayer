# Compatibility — EEM

What "compatible" means for each layer, and what happens on mismatch.

## Version identifiers

| Identifier | Current | Source | Scope |
|---|---|---|---|
| `PROTOCOL_VERSION` | `1` | `server/src/protocol.ts` | wire envelope (`v` field) |
| `EEM_VERSION` | `0.2.0` | `server/src/protocol.ts` | addon↔server feature level |
| Addon `versionStr` | must equal `EEM_VERSION` | `addon/` CfgPatches | must match (see below) |
| Node runtime | `>= 22.18` | `server/package.json` engines | native TS type-stripping |

## EEM addon ↔ server (`eemVersion`)

- Sent on `session.join`/`session.create` as `eemVersion: "x.y.z"`.
- Rule: **major must match** the server major (`eemMajor()`).
  `0.9.9` vs server `0.2.0` → OK (major `0`); `99.0.0` → rejected with
  `incompatible-eem`.
- Absent/empty `eemVersion` = legacy client → **allowed** (back-compat).
- Minor/patch differences are informational only.
- The addon `versionStr` (CfgPatches) must be bumped in lockstep with
  server `EEM_VERSION` — a mismatch fails the major gate for everyone.

## Wire protocol (`v`)

- `validateEnvelope` rejects anything but `v: 1` (`version-mismatch`)
  and unknown `kind`s (`unknown-kind`). The protocol is **additive**:
  new kinds/fields may be added without bumping `v`; unknown op *types*
  fold as no-ops (forward compat, see `snapshots.ts`).
- Op frames: clients send `revision: 0`; anything else →
  `op-revision-must-be-0`. `operationId`/`clientId`/`sessionId`/`type`/
  `entityId`/`timestamp` are required (`op-missing-*`).

## Arma builds (`armaVersion`)

- Informational only, e.g. `"2.18.1"`. Mixed builds across members set
  `armaMismatch: true` (+ the `armaVersions` list) on `session.state` —
  a warning for the lobby UI, never a denial.

## Mods

- Clients report `mods: [{ name, version? }]`; sessions may require
  `requiredMods: [{ name, version?, workshopId? }]` with `enforceMods`.
- Name matching is **case-insensitive** (`ACE_MAIN` satisfies `ace_main`).
- Non-enforced: missing mods listed in `session.state.missingMods` (warn).
- Enforced: join rejected with `missing-mods` + structured missing list
  (`{ name, version, workshopId }[]` for Steam-linking in UI).

## Runtime (Node)

- Server sources are strict TypeScript executed **without a build step**
  via Node ≥ 22.18 native type-stripping (erasable syntax only:
  no enums, no parameter properties, CommonJS `require` kept).
- `typescript` + `@types/node` are devDependencies only; the deployed
  runtime has zero dependencies. `npm run typecheck` in `server/`.

## Extension / engine

- Extension contract: `extension/EEM_EXTENSION_SPEC.md`. In-engine
  `callExtension` framing is UNVERIFIED pending an Eden runtime test
  (see `docs/TESTING.md`); protocol-level framing is covered by
  `tests/*.test.ts` over real sockets.
