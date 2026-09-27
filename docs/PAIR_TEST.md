# Pair test — real Eden + real client (AT17)

The in-engine autotest (`fn_autotest.sqf`, AT1–AT16) is **single-client**: it
drives remote operations *synthetically*, by injecting crafted snapshots and
crafted `op.broadcast` frames. That proves the engine can apply ops — but it
never proves that a **genuine client, over a genuine socket, can change the
engine's mission and have the engine accept it.**

That is the central promise of the project, so AT17 + `tests/eden_pair.ts`
close the gap with one real Eden instance and one real Node client.

## How it works

The mission-attribute channel is used in both directions — it is already proven
to work (AT7, AT16b) and needs no new server feature:

1. `tests/eden_pair.ts` connects as a normal client and waits for a **second**
   client to appear in the lobby (that is Arma/Eden).
2. It publishes `EEM_pair_cmd` (the UUID it is about to use) and
   `EEM_pair_pos` (`"x,y,z"`), then submits a real `entity.create`.
3. AT17 in the engine polls for `EEM_pair_cmd` (25 s), then resolves that UUID
   through the local identity map (`EEM_fnc_edenOfUuid`).
4. AT17 asserts three things and writes the verdict to `EEM_pair_result` as
   `apply=<bool>,pos=<bool>,noEcho=<bool>|rev=<n>`:
   - **apply** — `create3DENEntity` ran for a *foreign* client (UUID resolves).
   - **pos** — the engine's position equals the position the peer sent.
   - **noEcho** — applying the peer's op did not push it back out
     (`EEM_outbox` empty, `EEM_applyDepth` back to 0).
5. The peer reads the verdict, additionally verifies its *own* folded state,
   and exits 0 (PASS) or non-zero (FAIL).

Channel contract, single source of truth — change all three together:

| Where | File |
|---|---|
| producer | `addon/functions/fn_autotest.sqf` (AT17) |
| consumer | `tests/eden_pair.ts` |
| stand-in | `tests/pair_harness.test.ts` |

## Running it

```powershell
# 1. build the test variant of the addon
py tools/pack_pbo.py --force-autotest

# 2. copy build/@EEM-TEST next to the game as @EEM (or point Arma at it)

# 3. start the server
node server/src/index.ts --port 8090

# 4. in terminal 2, start the waiter FIRST
node tests/eden_pair.ts --port 8090 --session sess_pair --wait 90

# 5. in terminal 3: launch Arma 3 with -mod=@EEM, open Eden, and set the
#    mission attribute  EEM_session = "sess_pair"  (Attribute -> Scenario)
```

`EEM_pair_cmd` must be published while the autotest is still inside AT17's
25 s window, so start the waiter **before** opening Eden. If Eden opens first,
AT17 logs `SKIP AT17.pair` and the waiter reports that the engine never
answered — reopen Eden and it will pass.

### Reading the result

`eden_pair.ts` prints a `PASS`/`FATAL` line and an exit code:

- `0` — converged.
- `1` — the engine answered but a check failed, **or** it never answered
  (check the RPT for `[EEM-AT] AT17`).
- `2` — the server was unreachable, or no second client appeared in time.

The engine side is independently visible in the RPT
(`%LOCALAPPDATA%\Arma 3\arma3_x64_*.rpt`):

```text
[EEM-AT] PASS AT17.pairApply cmd=entity_8f2e91ab resolved=true
[EEM-AT] PASS AT17.pairPos want=[4321,1234,77] got=[4321,1234,77]
[EEM-AT] PASS AT17.pairNoEcho outbox=0 applyDepth=0
[EEM-AT] DONE pass=19 fail=0 skip=0 failed=[]
```

`skip=1` means no peer was attached (a plain solo autotest run, which is still
`pass=16 fail=0`).

## What is verified here, and what is not

**VERIFIED in this environment:** the harness half. `tests/pair_harness.test.ts`
runs in the normal suite and stands a protocol-level client in for the engine,
proving the `EEM_pair_cmd` / `EEM_pair_pos` / `EEM_pair_result` contract
round-trips and that every assertion `eden_pair.ts` makes holds. `eden_pair.ts`
itself was executed end-to-end against that stand-in: it passed with exit 0, and
exits 2 with a clear message when no second client appears. A bug in the
channel format (a `pass=` prefix that made the first flag unparseable) was found
and fixed this way.

**UNVERIFIED — requires launching Arma 3:** the engine half. Whether a real Eden
instance applies a real remote client's `entity.create`, whether the position
round-trips, and whether the cross-network echo guard holds. Arma needs a
display and a real Eden session, so it was not executed here. Do not record this
as passing without pasting the actual RPT lines into the PR.
