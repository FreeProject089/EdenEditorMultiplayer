# Collaborative Eden Editor — Implementation Agent

You are an experienced Arma 3 SQF/3DEN mod developer and distributed-systems engineer.

Your task is to design and implement a **real-time collaborative Eden Editor system for Arma 3**.

The goal is to allow multiple users to open the same Eden mission and edit it simultaneously, similar in concept to Figma/Google Docs collaboration.

## Reference project

Use this project as an architectural/conceptual reference:

<https://github.com/silver2127/tpf2-multiplayer>

IMPORTANT:

Do NOT copy its implementation blindly.

The reference project solves multiplayer for Transport Fever 2 using external/native hooks and synchronization techniques because the game does not provide native multiplayer editing.

For Arma 3, first use the officially exposed 3DEN scripting APIs and event handlers.

Do NOT start with reverse engineering, DLL injection, memory hooks, or modifying Arma's executable.

Only consider native extensions if the public scripting API is insufficient for a specific requirement.

## Primary objective

Build:

```text
Arma 3 Eden Client
        │
        │ WebSocket
        ▼
Collaborative Session Server
        │
        ├── session state
        ├── operation ordering
        ├── revisions
        ├── snapshots
        ├── permissions
        ├── presence
        └── conflict handling
        │
        ├──────────────┐
        ▼              ▼
 Eden Client A      Eden Client B
```

Multiple Eden clients must converge toward the same mission state.

---

# Phase 1 — Technical audit

Before implementing the complete system, inspect and document the available 3DEN APIs.

Pay particular attention to:

* current3DENOperation
* add3DENEventHandler
* get3DENEntityID
* all3DENEntities
* get3DENSelected
* get3DENAttribute
* get3DENAttributes
* set3DENAttribute
* set3DENAttributes
* set3DENMissionAttribute
* set3DENMissionAttributes
* get3DENMissionAttribute
* create3DENEntity
* delete3DENEntities
* set3DENObjectType
* set3DENLogicType
* add3DENConnection
* remove3DENConnection
* get3DENConnections
* collect3DENHistory
* is3DEN
* is3DENMultiplayer

Official documentation:

<https://community.bohemia.net/wiki/current3DENOperation>
<https://community.bohemia.net/wiki/add3DENEventHandler>
<https://community.bohemia.net/wiki/get3DENEntityID>
<https://community.bohemia.net/wiki/get3DENAttribute>
<https://community.bohemia.net/wiki/set3DENAttribute>
<https://community.bohemia.net/wiki/set3DENAttributes>
<https://community.bohemia.net/wiki/add3DENConnection>

Document exactly:

1. Which operations can be detected.
2. Which operations can be reproduced through scripting.
3. Which operations are difficult or impossible to intercept.
4. Which operations require special handling.
5. Whether remote changes trigger local event handlers.
6. Whether remote changes can create synchronization loops.
7. How Eden history/undo behaves when changes are scripted.
8. Which entity types require special handling.

Do not assume an API works. Create small test cases where necessary.

---

# Phase 2 — Entity identity

Implement a collaboration identity system.

Do not rely exclusively on local Eden IDs.

Use:

```text
Collaborative UUID
        ↓
Local Eden Entity ID
```

Example:

```text
UUID: entity_8f2e91ab
Client A → Eden ID 42
Client B → Eden ID 17
```

Maintain a local mapping:

```text
UUID → Eden ID
Eden ID → UUID
```

Handle:

* creation
* deletion
* reload
* reconnect
* snapshot restoration

---

# Phase 3 — Operation model

Create a versioned operation protocol.

Initial operations:

```text
entity.create
entity.delete
entity.transform
entity.attribute
entity.type
connection.add
connection.remove
mission.attribute
```

Every operation should contain at least:

```json
{
  "operationId": "uuid",
  "clientId": "uuid",
  "sessionId": "uuid",
  "revision": 0,
  "entityId": "uuid",
  "type": "entity.transform",
  "payload": {},
  "timestamp": 0
}
```

Design this protocol so it can evolve without breaking old clients.

---

# Phase 4 — Local operation capture

Implement an Eden-side operation capture layer.

The system must distinguish:

```text
LOCAL USER ACTION
        ↓
capture
        ↓
operation
        ↓
send to server
```

from:

```text
REMOTE OPERATION
        ↓
apply locally
        ↓
DO NOT send again
```

Implement a safe guard against echo loops.

Example conceptual state:

```text
collaborationApplyingRemote = true
```

The actual implementation must use the safest Arma-compatible mechanism rather than blindly copying this variable.

---

# Phase 5 — Server

Create an authoritative collaboration server.

The server must manage:

## Sessions

```text
create session
join session
leave session
close session
```

## Clients

```text
client ID
display name
role
connection state
last acknowledged revision
```

## Revisions

The server assigns monotonically increasing revisions:

```text
150
151
152
153
...
```

Clients must never decide the authoritative global revision themselves.

## Operations

The server receives operations, validates them, assigns a revision, stores them, and broadcasts them.

---

# Phase 6 — Snapshot system

Implement mission snapshots.

A joining client should not need every operation since the beginning of time.

Example:

```text
Snapshot revision 100

Operations:
101
102
103
...
152
```

A client joining at revision 152 should receive:

```text
snapshot
+
operations after snapshot
```

Implement:

```text
snapshot creation
snapshot loading
snapshot validation
revision tracking
incremental synchronization
```

---

# Phase 7 — Reconnection

If a client disconnects:

```text
Client last revision = 152
Server revision = 180
```

The client should receive:

```text
153 → 180
```

If the operation history is no longer available:

```text
request fresh snapshot
```

Do not silently create divergent state.

---

# Phase 8 — Conflict handling

Start simple.

Use entity-level locking.

Example:

```text
User A editing AH-64 #42

AH-64 #42
LOCKED BY A
```

Other users can see the lock.

Initially implement:

```text
soft lock
```

rather than hard preventing every operation.

Then implement proper conflict detection using:

```text
entity revision
operation base revision
```

Example:

```json
{
  "entityId": "entity-42",
  "baseRevision": 151
}
```

If the entity has changed since revision 151:

```text
conflict
```

Do not silently overwrite another user's modification.

---

# Phase 9 — Presence

Implement:

```text
connected users
selected entities
editing entity
camera position
optional cursor position
```

Do not synchronize high-frequency data unnecessarily.

Presence data should be separate from persistent mission operations.

---

# Phase 10 — Undo / Redo

Do NOT simply synchronize native Ctrl+Z between clients.

Implement operation-aware collaborative undo.

The target behavior is:

```text
User A:
create object

User B:
move another object

User A:
Undo

→ only User A's creation is reverted
```

Study:

```text
collect3DENHistory
```

and determine how it can safely integrate with the collaborative operation model.

---

# Phase 11 — Mission features

After the MVP works, progressively add:

```text
Objects
Units
Vehicles
Groups
Markers
Triggers
Waypoints
Sync connections
Trigger owners
Random starts
Layers
Mission attributes
Compositions
```

Use the native 3DEN APIs whenever possible.

For example:

```text
add3DENConnection
set3DENAttribute
set3DENAttributes
set3DENMissionAttribute
```

Do not simulate an operation through unrelated runtime commands if a proper 3DEN API exists.

---

# Phase 12 — Version control

Once synchronization is stable, implement:

```text
revision history
snapshots
diff
restore
revert
branches
merge
```

Target model:

```text
main
 ├── night-operation
 ├── experimental
 └── backup
```

The mission should behave conceptually like a Git repository.

---

# Phase 13 — Testing

Create automated and manual test harnesses.

At minimum test:

## Synchronization

```text
2 clients
3 clients
join during editing
leave during editing
reconnect
packet delay
packet loss
duplicate operation
out-of-order operation
```

## Entities

```text
create
move
rotate
delete
attribute change
type change
```

## Connections

```text
group
sync
trigger owner
waypoint activation
random start
```

## Conflicts

```text
two users edit same entity
delete vs modify
modify vs delete
attribute vs transform
```

## Recovery

```text
server restart
client restart
snapshot restore
revision catch-up
```

---

# Important engineering requirements

## Do not over-engineer the first version

First prove:

```text
A creates object
        ↓
server
        ↓
B receives object
```

Then:

```text
A moves object
        ↓
server
        ↓
B sees movement
```

Then:

```text
A deletes object
        ↓
server
        ↓
B sees deletion
```

Only after these work reliably should you implement the advanced systems.

## Do not reverse engineer Arma prematurely

Use public 3DEN functionality first.

The project should only introduce a native extension if a concrete limitation is demonstrated.

## Keep the protocol independent from SQF

The server should not understand Arma-specific implementation details more than necessary.

Conceptually:

```text
Arma 3
  ↓
3DEN Adapter
  ↓
Operation Protocol
  ↓
Collaboration Server
```

This makes future clients/tools possible.

## Avoid hidden state

Every persistent mission modification should be representable as a deterministic operation or snapshot state.

## Deterministic convergence

Given:

```text
Snapshot S
Operations O1...On
```

every valid client should eventually produce the same mission state.

---

# Deliverables

Produce:

```text
/docs/ARCHITECTURE.md
/docs/PROTOCOL.md
/docs/3DEN_API_AUDIT.md
/docs/CONFLICTS.md
/docs/SYNC.md
/docs/TESTING.md
```

And a project structure similar to:

```text
collaborative-eden/
├── addon/
│   ├── config.cpp
│   ├── functions/
│   └── scripts/
│
├── server/
│   ├── session/
│   ├── operations/
│   ├── snapshots/
│   ├── protocol/
│   └── presence/
│
├── tests/
│
└── docs/
```

Adapt the structure if the existing repository has an established architecture.

Do not rewrite an existing project blindly.

First inspect the repository.

---

# Agent workflow

Before modifying code:

1. Inspect repository structure.
2. Identify existing architecture.
3. Check build/test commands.
4. Check Arma 3 addon structure.
5. Read relevant existing documentation.
6. Create a technical implementation plan.
7. Identify API limitations.
8. Implement the smallest working vertical slice.
9. Run tests.
10. Fix issues.
11. Document what was actually verified.

Do not claim something works without testing it.

When an Arma-specific behavior cannot be verified in the current environment, explicitly mark it:

```text
UNVERIFIED — requires Arma 3 Eden runtime test
```

Do not invent test results.

---

# First milestone

The first implementation milestone is ONLY:

```text
Two Eden clients

Client A:
- create object
- move object
- rotate object
- delete object

Client B:
- receives all operations
- reproduces them locally

Server:
- session
- client IDs
- revision ordering
- operation broadcast
- basic snapshot
```

The first milestone is successful only when the two clients converge to the same mission state without operation echo loops.

Start by auditing the repository and the 3DEN API surface before writing the full implementation.











------------------------------------------ 
------------------------------------------ 
dans le menu dans eden ediot , les truc des couleur prends trop de place je pref sois couleur predef sois code hex as entrer ( si invalide sa le dis  ) et affiche la couleur du code hex dcp , ensuite les text et bouton parfois de supper pose ( image 1 - 3) et on peut tjr intéragir avec les element derriere la fentre de eem  bref tu gere faut que se sois clean visuellement , pas de addon v0.2.0 mais EEM Addon {Version} , ensuite 1 seul file ou je entre les diff version des diff truc que use eem  et sa propre version , bref tu gere! (ya des truc qui resemble as des bouton mais quand tu click sa fait rien bref améliore le tout )
--
ajj d'autre test et bench , puis test multi ect... un vrais test real , puis un truc pour un stress test multi et stresstest mauvaise co , bonne co mais bcp d'user , same mais avec diff lvl de co , autre test sur les perf et sync , puis opti / améliorer selon result , et ajouter un .bat qui build et lance le jeu en mode test  , ajoute au ci le truc qui lance des test ect.. d'opti et qui compare si possible avec le test précédent si ya bref tu gere!, si possible pentest ect.. bref tu gere!
--
maybe faire un truc comme https://github.com/doombadroid/arma-webui pour l'interface dans arma eden editor ( notre propre version du mod biensure! sans crediter le user car inutile just l'idée de base avoir un render html css js dans arma 3 avec api ou jsp trop bref tu gere! (et dcp profit en pour opti , et améliorer de fou le visuel que il sois pro et clean (et ai la doc inclue et render .md , mais aussi page about propre , et composent select couleur comme image 4))) que enbref tout sois clean et pro 
--
puis que les element de eden editor (unite , nom de ville ect.. sois pas afficher devent le menu quand il et ouvert) puis que le menu fonctionne que y'ai pas des bug d'affichage ( bouton qui reste afficher , ou sois moche , (layout , ui/ux ect...))
bref bcp de truc as fixes
(et que ont puisse intéragir avec le menu , et que sa fonctionne vrm bref tu gere!