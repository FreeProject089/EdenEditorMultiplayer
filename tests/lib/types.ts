// EEM shared domain types. Runtime-free (interfaces only) — safe to
// reference from any module via `import('./types.ts').X` type queries.

/** Client role, weakest to strongest. */
export type Role = 'host' | 'admin' | 'editor' | 'viewer';

/** Action permission flags. Meaning: "may a client with role EDITOR do this?"
 *  host/admin bypass; viewer is denied op submission outright. */
export interface Permissions {
  edit: boolean;
  undo: boolean;
  save: boolean;
  restore: boolean;
  test: boolean;
  lock: boolean;
}

/** Mod manifest entry (client-reported or required by settings). */
export interface ModEntry {
  name: string;
  version?: string;
  workshopId?: string;
  /** Same value as `name`, under the spelling the content list uses. */
  mod?: string;
  /** Number of classes the mission uses from this mod (content mods only). */
  classes?: number;
}

/** Password material stored server-side (never sent to clients). */
export interface PasswordMaterial {
  salt: string;
  hash: string;
}

/** Who may discover a session in the public list. */
export type Visibility = 'public' | 'private';

/** Mutable lobby/membership settings of a session. */
export interface SessionSettings {
  password: PasswordMaterial | null;
  maxPlayers: number;
  permissions: Permissions;
  requiredMods: ModEntry[];
  enforceMods: boolean;
  /** 'public' sessions appear in the discovery list; 'private' ones do not,
   *  and can only be joined by code. Default 'public' for back-compat with v1
   *  clients that do not send the field. */
  visibility: Visibility;
  /** Human-readable lobby name, shown in the Eden Join tab. */
  title: string;
  /** Free-form topic line, also shown in the Join tab. */
  topic: string;
  /** The terrain the scenario is on, as the client reported it: 'Altis',
   *  'Tanoa', 'Apex', 'Livonia', a CUP map, anything. Shown in the lobby list
   *  because "which map are we on" is the first question a joiner has and the
   *  answer was previously nowhere. Free-form on purpose: the server has no list
   *  of terrains and must not invent one, so it stores and relays a string and
   *  the launcher is where a name gets prettified into "Tanoa (DLC)". */
  map: string;
  /** Terrain class name (worldName). Same value as `map`, under the name
   *  clients compare against their own worldName. */
  world: string;
  /** Additive: when true a lock held by someone else REJECTS edits to that
   *  entity (op.rejected). Default false: locks are advisory (a warning). */
  strictLocks: boolean;
  /** Additive: when true, attributes that carry SQF (init, conditions, statements, scripts)
   *  are accepted and applied by every member. Host only. Default off for a public session,
   *  on for a private one. The server refuses code ops while it is off (`code-disabled`). */
  allowInit: boolean;
  /** Additive (0.7): which mod functions the members' compatibility sheets may call
   *  (docs/MOD_SUPPORT.md). 'off' none, 'reviewed' only those in EEM's reviewed list,
   *  'all' any function a loaded sheet names. Host only. Default 'reviewed'. The server only
   *  stores and relays it; each client enforces it. */
  compatCode: CompatCode;
}

export type CompatCode = 'off' | 'reviewed' | 'all';

export interface SettingsInput {
  password?: string;
  maxPlayers?: number;
  permissions?: Partial<Permissions>;
  requiredMods?: ModEntry[];
  enforceMods?: boolean;
  visibility?: Visibility;
  title?: string;
  topic?: string;
  map?: string;
  world?: string;
  strictLocks?: boolean;
  allowInit?: boolean;
  compatCode?: CompatCode;
}

/** One entry of the public discovery list (GET /v1/sessions).
 *  Contains no password material and no code: a private lobby must be
 *  unreachable without its code, so the code is not leaked here. */
export interface PublicLobby {
  sessionId: string;
  title: string;
  topic: string;
  visibility: Visibility;
  hostName: string;
  players: number;
  maxPlayers: number;
  hasPassword: boolean;
  revision: number;
  createdAt: number;
  requiredMods: ModEntry[];
  enforceMods: boolean;
    eemVersion: string;
    /** Terrain the scenario is on, as reported by the host's client. */
    map: string;
    /** Terrain the joiner must have (worldName). */
    world: string;
    branches: number;
}

/** Per-client session membership record. */
export interface ClientRecord {
  ws: unknown;
  name: string;
  role: Role;
  ready: boolean;
  connected: boolean;
  lastAck: number;
  lastSeen: number;
  connectedAt: number;
  eemVersion: string;
  armaVersion: string;
  mods: ModEntry[];
  /** Branch this client is currently editing. Default 'main'. */
  branch: string;
  /** sha256 hex of the secret resume token issued at first join. Only the
   *  holder of the token may re-adopt this clientId (see server.ts). */
  tokenHash?: string;
  /** Identity colour, '#rrggbb' or '#rrggbbaa'. */
  color?: string;
  /** Joined on a different terrain, "detached": presence and lobby only. The server
   *  refuses its ops (op.rejected code 'detached') and never sends it op broadcasts. */
  detached?: boolean;
  /** Terrain (worldName) the client said it is on at its last join; '' when it did not say.
   *  A mission.replace that moves the session to another terrain detaches every member whose
   *  terrain differs, before any op of the new mission is broadcast. */
  world?: string;
  /** Projects (docs/PROTOCOL.md "Projects"): first-ever join order in this project, never reused, persisted. */
  joinSeq?: number;
  /** Project epoch the slot's resume token was issued in (persisted). A join in a later epoch rotates it. */
  tokenEpoch?: number;
  /** From project.ready (ephemeral): this member's PC can run the bundled server. */
  canHost?: boolean;
  /** From project.ready (ephemeral): LAN IPv4 addresses, port and optional public ws(s) URL of that server. */
  addrs?: string[];
  port?: number;
  publicUrl?: string;
  /** From project.ready (ephemeral): the member asked not to be chosen as the next host. */
  optOut?: boolean;
  /** `since` of this member's last replica.pull (how far its replica is). -1 = never pulled. */
  replicaAt?: number;
  /** Last project.ready accepted (ms epoch), for the 1 per 5 s limit. */
  readyAt?: number;
}

/** Project block of a session (docs/PROTOCOL.md "Projects"). Persisted in session-<id>.meta.json. */
export interface ProjectInfo {
  /** `prj_` + 16 hex. */
  id: string;
  /** Starts at 1, +1 on every adopt (a server opened on a member's replica). */
  epoch: number;
  /** clientId whose server opened this epoch ('' for epoch 1 on a dedicated server). */
  claimant: string;
  /** sha256 hex of "eem-project-v1|" + id + "|" + sessionId: chain(0). */
  genesis: string;
  /** clientId whose PC runs this embedded server ('' on a dedicated server). */
  owner: string;
  /** Last 32 mission.replace events. */
  replaces: { revision: number; world: string; worldChanged: boolean }[];
  /** Next joinSeq to hand out (records are deleted on leave, the counter is not). */
  nextJoinSeq: number;
  /** Set once project.moved was broadcast: this server no longer holds the project. */
  moved?: { epoch: number; claimant: string; at: number } | null;
}

/** Ephemeral presence entry (camera/selection), never persisted. */
export interface PresenceEntry {
  clientId: string;
  selection: string[];
  camera: unknown;
  editing: unknown;
  /** '#rrggbb' or '#rrggbbaa' (lower case). */
  color?: string;
  /** The same colour as an [r,g,b] triple in 0..1, for drawing. */
  rgb?: number[];
  /** Presence-level identity, mirrored from the client record. */
  name?: string;
  /** Index in that palette, so a client can show the swatch as selected. */
  colorIndex?: number;
  /** The branch this member is working on (additive; absent = 'main'). Filled
   *  in by presenceList() from the client record, never taken from the wire. */
  branch?: string;
  updatedAt: number;
}

/** Entity/connection/mission operation envelope (client -> server). */
export interface Op {
  operationId: string;
  clientId: string;
  sessionId: string;
  revision: number;
  entityId: string;
  baseRevision?: number;
  type: string;
  payload?: Record<string, unknown> | unknown[];
  timestamp: number;
  conflict?: { withRevision: number };
  /** Branch this op belongs to. Absent == 'main' (back-compat with v1 clients
   *  that predate branching). Revisions stay globally monotonic across all
   *  branches; only delivery is branch-scoped. */
  branch?: string;
  /** Additive: id shared by every op of one user action (undo/redo unit). */
  batch?: string;
  /** Dense per-branch sequence (1,2,3... no holes). Stamped by the server.
   *  A client on branch B gap-buffers on `seq`, never on the global
   *  `revision`, which is interleaved with other branches. */
  seq?: number;
  /** Additive: revision of the previous op on the same branch (stamped by the server).
   *  A client applies an op when prev <= its watermark, and parks it when prev is ahead. */
  prev?: number;
  /** Additive: true on ops the server generated (merge / revert / restore replays). */
  synth?: boolean;
  v?: unknown;
  kind?: unknown;
}

/** Folded mission state (entities + connections + mission attrs). */
export interface MissionState {
  entities: Record<string, MissionEntity>;
  mission: Record<string, unknown>;
  connections?: StateConnection[];
}

export interface MissionEntity {
  entityId: string;
  kind?: string;
  class?: string;
  position?: number[];
  rotation?: number[];
  scale?: number;
  objectType?: unknown;
  logicType?: unknown;
  waypointType?: unknown;
  attrs?: Record<string, unknown>;
  /** configSourceMod of the class ('' = vanilla). Relayed, never trusted. */
  mod?: string;
  /** A waypoint: uuid of the group it belongs to (additive field). */
  group?: string;
  /** A waypoint: dense rank 0..n-1 in the route of its group. Not part of the digest. */
  wpIndex?: number;
  deleted?: boolean;
  rev?: number;
}

export interface StateConnection {
  connection: string;
  from: string;
  to: string;
  rev?: number;
}

/** Persisted snapshot (folded state at a head revision). */
export interface Snapshot {
  sessionId: string;
  revision: number;
  createdAt: number;
  label: string;
  digest: string;
  state: MissionState;
  /** Stable handle (two snapshots can share a revision). */
  id?: string;
  /** clientId / display name of whoever saved it ('' = server autosave). */
  by?: string;
  byName?: string;
  /** Mission files of main when the snapshot was taken: key -> {path, sha256}. */
  files?: Record<string, { path: string; sha256: string }>;
}

/** Branch head pointer, conceptually a movable Git ref.
 *  `base` is the main revision the branch forked from; `head` is its own tip. */
export interface Branch {
  name: string;
  /** Revision (on `parent`) where this branch forked. */
  base: number;
  /** Branch this one forked from. Absent == 'main'. */
  parent?: string;
  /** Highest revision carrying this branch name. */
  head: number;
  /** Per-branch dense sequence counter (1,2,3... with no holes).
   *  Global `revision` is interleaved across branches, so it cannot be used
   *  as a per-branch watermark — `seq` is. See docs/BRANCHES.md. */
  seq: number;
  /** True once the branch's ops have been replayed onto main. */
  merged: boolean;
  createdAt: number;
  by: string;
  label: string;
}

/** One entity-level difference between two folded states. */
export interface EntityDiff {
  entityId: string;
  change: 'created' | 'deleted' | 'modified';
  /** Field names that differ (only for 'modified'). */
  fields: string[];
  before: MissionEntity | null;
  after: MissionEntity | null;
}

/** One mission-attribute difference. */
export interface MissionAttrDiff {
  key: string;
  before: unknown;
  after: unknown;
}

/** One connection difference. */
export interface ConnectionDiff {
  connection: string;
  from: string;
  to: string;
  change: 'added' | 'removed';
}

/** Structured difference between two folded mission states. */
export interface StateDiff {
  entities: EntityDiff[];
  connections: ConnectionDiff[];
  mission: MissionAttrDiff[];
  /** Convenience counts so the UI need not walk the arrays. */
  counts: { created: number; deleted: number; modified: number; connections: number; mission: number };
}

/** A single unresolved 3-way merge conflict. */
export interface MergeConflict {
  kind: 'entity' | 'connection' | 'mission';
  id: string;
  /** What the fork point looked like (null when the item did not exist yet). */
  base: unknown;
  ours: unknown;
  theirs: unknown;
  /** Human-readable one-liner for a UI ("ent_x: both sides changed position"). */
  text?: string;
  /** Fields that differ between the two sides (entities only). */
  fields?: string[];
  /** What the chosen strategy did with it. */
  resolution?: 'ours' | 'theirs' | 'unresolved';
  /** Entity kind (Object, Group, Waypoint, ...) for per-kind bulk resolution (additive). */
  ekind?: string;
}

/** Outcome of a 3-way merge. */
export interface MergeResult {
  state: MissionState;
  conflicts: MergeConflict[];
  /** Entities where both sides changed the same entity differently. */
  conflictedEntities: string[];
}

/** Authoritative in-memory session state. */
/** Mission files: one version of one path. `sha256` '' with `deleted` = a tombstone. */
export interface MFileVersion {
  rev: number;
  sha256: string;
  size: number;
  /** sha of the version this one replaced ('' = none). */
  parent: string;
  by: string;
  byName: string;
  at: number;
  /** Op revision of the session when it was written (session.revert maps op revisions to files). */
  opRev: number;
  deleted?: boolean;
}

/** The two sides of a conflict, kept until it is resolved. '' = that side deleted the file. */
export interface MFileConflict {
  base: string;
  ours: string;
  theirs: string;
  oursBy: string;
  theirsBy: string;
  /** Binary conflict: key of the `.conflict-<who>-<rev>` sibling entry. */
  sibling?: string;
}

export interface MFileEntry {
  path: string;
  /** Lower-cased path: one entry per path, case-insensitively. */
  key: string;
  sha256: string;
  size: number;
  rev: number;
  by: string;
  byName: string;
  at: number;
  deleted: boolean;
  code: boolean;
  mergeable: boolean;
  conflicted: boolean;
  conflictWith: string[];
  /** For a binary conflict sibling: the path it is a conflicting version of. */
  conflictOf: string;
  conflict: MFileConflict | null;
  history: MFileVersion[];
  createdOpRev: number;
}

export interface MFileTable {
  files: Map<string, MFileEntry>;
  /** key -> sha of the parent's live files when the branch was created (merge base). */
  fork: Record<string, string> | null;
}

export interface MFileSession {
  /** The Eden mission folder `<name>.<world>` the files belong to (set by the host). */
  mission: { name: string; world: string } | null;
  /** File revision counter, independent of op revisions. */
  rev: number;
  /** One table per branch. */
  tables: Map<string, MFileTable>;
}

export interface SessionState {
  sessionId: string;
  code: string | null;
  revision: number;
  ops: Op[];
  opIds: Set<string>;
  opIdToRev: Map<string, number>;
  entityHead: Record<string, number>;
  clients: Map<string, ClientRecord>;
  presence: Map<string, PresenceEntry>;
  presenceFanoutAt: number; // last presence.state fan-out (ms epoch)
  locks: Map<string, { clientId: string; since: number; soft?: boolean }>;
  snapshot: Snapshot | null;
  snapshots: Snapshot[];
  compactedBefore: number;
  settings: SessionSettings;
  hostId: string | null;
  testProposal: TestProposal | null;
  branches: Map<string, Branch>;
  /** Names of deleted branches: reserved so a re-created branch can never
   *  inherit the old ops that still carry the name in the append-only log. */
  deletedBranches?: Set<string>;
  createdAt: number;
  /** Hash of the server-issued creator token (never the token itself). */
  creatorHash?: string;
  /** Last time anybody was connected (ms epoch), for idle-session GC. */
  lastActive?: number;
  /** Mission files, loaded lazily from disk. */
  mfiles?: MFileSession;
  /** Project hash chain, parallel to `ops`: chain[i] = sha256(chain[i-1] + "|" + JSON.stringify(ops[i])). */
  chain?: string[];
  /** Project block (docs/PROTOCOL.md "Projects"). */
  project?: ProjectInfo;
}

/** Active multiplayer test proposal. */
export interface TestProposal {
  id: string;
  mode: string;
  from: string;
  fromName: string;
  joinHint: string;
  accept: string[];
  decline: string[];
  atRevision: number;
  snapshotRev?: number;
}

/** Wire message: JSON envelope with a kind discriminator. */
export interface WsMessage {
  v: number;
  kind: string;
  [key: string]: unknown;
}

/** Minimal socket surface used by Peer (real net.Socket or test fake). */
export interface SocketLike {
  write(data: Uint8Array | string): boolean | void;
  destroy(): void;
  remotePort?: number;
  remoteAddress?: string;
  destroyed?: boolean;
  writable?: boolean;
  writableLength?: number;
  bytesWritten?: number;
}

/** Structural peer surface (avoids a server<->admin type cycle). */
export interface PeerLike {
  sessionId: string | null;
  clientId: string | null;
  alive: boolean;
  listenId?: string | null;
  send(obj: WsMessage): void;
  close(): void;
}

/** Admin event-log entry. */
export interface EventLogEntry {
  seq: number;
  t: number;
  kind: string;
  msg: string;
  sessionId: string;
  clientId: string;
}

/** Structural session-store surface (structural so CJS modules without
 *  static exports can still be typed at their require sites). */
export interface SessionStoreLike {
  sessions: Map<string, SessionState>;
  getOrCreate(sessionId: string): SessionState;
  get(sessionId: string): SessionState | undefined;
  getByCode(code: string): SessionState | null;
  assignCode(session: SessionState): string;
  join(session: SessionState, clientId: string, info: Partial<ClientRecord>): void;
  leave(session: SessionState, clientId: string): void;
  close(sessionId: string): void;
}

/** Structural test-client surface (mirrors tests/helpers.ts). */
export interface WsClientLike {
  inbox: WsMessage[];
  connect(port: number, path?: string): Promise<void>;
  send(obj: WsMessage): void;
  sendText(text: string): void;
  next(timeoutMs?: number): Promise<WsMessage>;
  nextKind(kind: string, timeoutMs?: number): Promise<WsMessage>;
  close(): void;
}

/** Structural simulated-Eden endpoint (mirrors tests/helpers.ts SimEden). */
export interface SimEdenLike {
  clientId: string;
  sessionId: string;
  ws: WsClientLike;
  state: MissionState;
  lastApplied: number;
  /** Per-branch gap-buffer watermark: the dense `seq` of the last applied op. */
  lastSeq: number;
  pending: Map<string, Op>;
  seen: Set<string>;
  appliedRemote: number;
  appliedOwn: number;
  allOps: Op[];
  emitted: number;
  broadcasts: WsMessage[];
    connect(port: number, since?: number): Promise<WsMessage>;
    local(op: Op): Op;
    waitFor(kind: string, timeoutMs?: number): Promise<WsMessage>;
    waitForRevision(rev: number, timeoutMs?: number): Promise<boolean>;
  stateKey(): string;
  presence(selection?: string[], camera?: unknown): void;
  close(): void;
}

export interface LaunchConfig {
  port: number;
  dataDir: string;
  adminToken: string;
  generatedToken: boolean;
  bind: string;
  mode: string;
  /** --require-password: session.create without a password is refused (lan/dedicated hardening). */
  requirePassword?: boolean;
}
