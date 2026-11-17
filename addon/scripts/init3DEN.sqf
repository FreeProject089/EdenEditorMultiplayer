// EEM Eden entry point. Runs on Eden open (Cfg3DEN EventHandlers init).
// Functions are engine-managed CfgFunctions (no manual compiles needed;
// ENGINE-VERIFIED 2026-09-27: manual-compile assignment files only define
// scope-local globals, which silently breaks spawns and display EHs).
if (!is3DEN) exitWith {};
// preInit does not fire when the game goes straight into Eden with -editor:
// no RPT of 2026-10-06 has a preInit line, and EEM_kindsList was unset, so
// groups and markers were skipped silently. fn_preInit only fills what is
// missing, so running it here as well is safe.
[] call EEM_fnc_preInit;
diag_log "[EEM] init3DEN: defaults ensured (preInit called)";
diag_log "[EEM] init3DEN: Eden session starting";

missionNamespace setVariable ["EEM_inbox", []];
missionNamespace setVariable ["EEM_joined", false];
missionNamespace setVariable ["EEM_running", true];
// Phase 12: every session starts on 'main'. The server re-attributes ops
// authoritatively, so a stale local value can never leak into the log.
missionNamespace setVariable ["EEM_branch", "main"];
missionNamespace setVariable ["EEM_lastSeq", 0];
missionNamespace setVariable ["EEM_branches", []];

// Session params: mission attributes or defaults (host can override via
// set3DENMissionAttribute ["EEM_url", ...] before sharing the mission file).
// BINARY form: section get3DENMissionAttribute class. Unknown attributes
// return nil (no config needed for reading) → fall back to defaults.
//
// The address comes from EEM_fnc_serverUrl: the launcher's intent first (the
// launcher decides local / LAN host / remote), then what the person typed in the
// panel, then the mission attribute EEM_url, then ws://127.0.0.1:8090.
// The intent (eem_launch.json, deleted on read) is read once per process; it is
// normally read already by the main-menu watcher, and this call is then a no-op.
private _intent = [] call EEM_fnc_intentRead;
if (_intent isEqualType createHashMap) then {
    private _in = _intent getOrDefault ["name", ""];
    if (_in != "") then { missionNamespace setVariable ["EEM_displayName", _in]; };
    private _ic = _intent getOrDefault ["color", ""];
    if (_ic != "") then { missionNamespace setVariable ["EEM_myColor", _ic]; };
};
private _url = [] call EEM_fnc_serverUrl;
// The session to join, or EMPTY to listen.
//
// This used to default to "default", which meant every Eden opened joined a
// session called "default" whether anyone wanted it or not - and it meant the
// listen mode added in fn_netConnect could never trigger, because the id was
// never empty. The browser is the front door now: a client opens Eden, sits on
// the wire, and is placed into a session when somebody clicks. A mission file
// that carries EEM_session still overrides that, which is the sharing case and
// the one that must keep working.
private _sessionId = "Scenario" get3DENMissionAttribute "EEM_session";
if (isNil "_sessionId" || {_sessionId == ""}) then { _sessionId = ""; };
// Stored for the sync menu (reconnect reuses them).
missionNamespace setVariable ["EEM_menuUrl", _url];
missionNamespace setVariable ["EEM_menuSession", _sessionId];
private _name = call EEM_fnc_myName;
// One id per game PROCESS (never from the profile: two Arma instances on one PC
// share it, and then they are the same client to the server).
private _clientId = call EEM_fnc_clientId;
missionNamespace setVariable ["EEM_clientId", _clientId];

// Baseline AFTER Eden display exists. During scenario load all3DENEntities
// has no stable shape yet (ENGINE-VERIFIED 2026-09-27: raw IDs crash isNull),
// so defer via the Eden display (IDD 313).
missionNamespace setVariable ["EEM_baseline", createHashMap];
[] spawn {
    waitUntil { !isNull (findDisplay 313) };
    // Diagnostic: does mission-EachFrame fire inside Eden? (1s ~ 10+ frames)
    sleep 1;
    diag_log text format ["[EEM] eachFrameFires=%1", missionNamespace getVariable ["EEM_eachFrameFires", false]];
    // The baseline itself is taken by drainInbox, UNSCHEDULED (this spawn is
    // scheduled, and a scheduled snapshot can be preempted by an apply).
    missionNamespace setVariable ["EEM_rebaselinePending", true];
};

// Event handlers (coarse notifications; diffs do the rest — see 3DEN_API_AUDIT.md)
missionNamespace setVariable ["EEM_ehHistory", add3DENEventHandler ["OnHistoryChange", { call EEM_fnc_liveEnd; call EEM_fnc_captureOnHistory; call EEM_fnc_drainInbox; }]];
missionNamespace setVariable ["EEM_ehSelection", add3DENEventHandler ["OnSelectionChange", {
    private _sel = call EEM_fnc_selectedAll;
    missionNamespace setVariable ["EEM_selectionCache", _sel];
    // presenceTick turns the selection into uuids only when this flag is up.
    missionNamespace setVariable ["EEM_selDirty", true];
    // K7: a new selection while the button is down must be re-armed, not dragged.
    if (!(missionNamespace getVariable ["EEM_liveActive", false])) then { missionNamespace setVariable ["EEM_liveArmed", false]; };
    // Presence at once, still capped at 4 Hz: presenceTick refuses inside 0.25 s
    // and the flag above stays up, so zeroing the pump timer retries next frame.
    if (missionNamespace getVariable ["EEM_joined", false]) then {
        if (!(call EEM_fnc_presenceTick)) then { missionNamespace setVariable ["EEM_lastPresence", 0]; };
    };
    // The attributes of what is selected are read now, before the user edits them (fn_genArmSelected).
    call EEM_fnc_genArmSelected;
    call EEM_fnc_drainInbox;
}]];
missionNamespace setVariable ["EEM_ehUndo", add3DENEventHandler ["OnUndo", {
    // Eden's own Ctrl+Z: whatever the engine reverted is a local edit like any other and
    // is captured (diff + attribute sweep) and sent. Nothing here swallows it.
    call EEM_fnc_captureOnHistory;
}]];
missionNamespace setVariable ["EEM_ehRedo", add3DENEventHandler ["OnRedo", {
    call EEM_fnc_captureOnHistory;
}]];
// Close events of Arsenal / garage / ACE Arsenal and a display watcher: immediate capture.
call EEM_fnc_hookEvents;
// A new or loaded mission: Eden numeric ids are reused, so the identity maps,
// undo stacks and touched-set of the old mission would resolve to the wrong
// entities. The baseline is rebuilt by the next drain (unscheduled), not here:
// during a mission load all3DENEntities has no stable shape yet. The server
// watermark is kept for a load (it tracks the session, not the mission) and
// reset for a new mission, which then resyncs from scratch.
missionNamespace setVariable ["EEM_ehMissionNew", add3DENEventHandler ["OnMissionNew", {
    diag_log "[EEM] OnMissionNew - identity, undo stacks and watermark reset";
    // Mission files (0.4.8): a new mission has no folder yet; the binder says so in the dock.
    "EEM" callExtension ["mfile.unbind", ["new mission (not saved yet)"]];
    [] spawn { sleep 2; [] call EEM_fnc_mfileBind; };
    ["mission"] call EEM_fnc_resetSessionState;
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_missingRetry", true];
    missionNamespace setVariable ["EEM_selDirty", true];
}]];
missionNamespace setVariable ["EEM_ehMissionLoad", add3DENEventHandler ["OnMissionLoad", {
    diag_log "[EEM] OnMissionLoad - identity and undo stacks reset, re-baselining";
    // Mission files (0.4.8): another folder; bound again once the load has settled.
    "EEM" callExtension ["mfile.unbind", ["mission loaded"]];
    [] spawn { sleep 2; [] call EEM_fnc_mfileBind; };
    ["mission"] call EEM_fnc_resetSessionState;
    // K2: content parked earlier may exist in the mission that was just loaded.
    missionNamespace setVariable ["EEM_missingRetry", true];
    missionNamespace setVariable ["EEM_selDirty", true];
}]];
// Mission files (0.4.8): a save (or Save As) may create the folder or change its name. The
// OnMissionSave event name is unmeasured in this engine build, so a watcher of getMissionPath /
// missionName every 3 s covers the same case; both only call the (idempotent) binder.
missionNamespace setVariable ["EEM_ehMissionSave", add3DENEventHandler ["OnMissionSave", {
    diag_log "[EEM] OnMissionSave - mission files: bind the saved folder";
    [] spawn { sleep 1; [] call EEM_fnc_mfileBind; };
}]];
diag_log text format ["[EEM] init3DEN: OnMissionSave handler id=%1", missionNamespace getVariable ["EEM_ehMissionSave", -1]];
[] spawn {
    private _k = "";
    sleep 5;
    while { missionNamespace getVariable ["EEM_running", false] } do {
        _k = format ["%1|%2", getMissionPath "", missionName];
        if (((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) && {!(_k isEqualTo (missionNamespace getVariable ["EEM_mfBindKey", ""]))}) then {
            diag_log text format ["[EEM] mission files: mission path changed (%1), binding again", _k];
            [] call EEM_fnc_mfileBind;
        };
        sleep 3;
    };
};

// Connect + ONE pump (fn_pump: capture, poll, drain, presence).
// - EachFrame is the pump (the docs confirm it fires in Eden). It is
//   unscheduled, so the whole capture diff is atomic against a remote apply.
// - The scheduled loop below is only a FALLBACK for a build where EachFrame
//   does not fire: it pumps only while EEM_eachFrameFires is false, and wraps
//   the pump in isNil{} to force an unscheduled context. It used to pump
//   capture and poll as well as EachFrame did, and a scheduled captureDiff
//   preempted mid-way overwrote the baseline an unscheduled apply had just
//   refreshed, re-emitting a remote entity as a local create.
// - Eden display mousemove + edit/selection EHs: extra unscheduled drains.
// Remote APPLY is unscheduled-only (collect3DENHistory); drainInbox enforces
// this with canSuspend.
// Native EEM UI: restore preferences, place the dock, start its refresh loop.
[] call EEM_fnc_dockInit;
[_url, _sessionId, _clientId, _name] call EEM_fnc_netConnect;
// The launcher asked for a session (host or join): do it as soon as the socket is up.
[] spawn EEM_fnc_intentApply;
// A launch order written while Eden is already open (Retry in the launcher) is picked up here.
[] spawn EEM_fnc_intentPoll;
// Periodic local backup of the session (every 2 min, last 5 kept).
[] call EEM_fnc_backupStart;

missionNamespace setVariable ["EEM_lastPresence", diag_tickTime];
addMissionEventHandler ["EachFrame", {
    missionNamespace setVariable ["EEM_eachFrameFires", true];
    call EEM_fnc_pump;
}];
[] spawn {
    sleep 3;
    while { missionNamespace getVariable ["EEM_running", false] } do {
        if (!(missionNamespace getVariable ["EEM_eachFrameFires", false])) then {
            isNil { call EEM_fnc_pump; };
        };
        sleep 0.1;
    };
};
[] spawn {
    waitUntil { !isNull (findDisplay 313) };
    ((findDisplay 313) displayAddEventHandler ["MouseMoving", {
        call EEM_fnc_drainInbox;
    }]);
    // K7: the left button, to tell a mouse transform from a click elsewhere.
    ((findDisplay 313) displayAddEventHandler ["MouseButtonDown", {
        if ((_this select 1) == 0) then {
            missionNamespace setVariable ["EEM_mouseDown", true];
            missionNamespace setVariable ["EEM_liveArmed", false];
        };
    }]);
    ((findDisplay 313) displayAddEventHandler ["MouseButtonUp", {
        if ((_this select 1) == 0) then { missionNamespace setVariable ["EEM_mouseDown", false]; };
    }]);
};
// Collaborator visualization (Draw3D; presence-driven, throttled inside).
addMissionEventHandler ["Draw3D", {
    call EEM_fnc_drawPresence;
    call EEM_fnc_drawGhosts;
}];
// Pings and the 2D map overlay (its own Draw3D, key and map hooks).
[] call EEM_fnc_pingInit;

// One line per state, translated, and the stale "listening" line is not shown when the
// intent is about to open a session (fn_stateNotify drops it once a session is announced).
uiNamespace setVariable ["EEM_notifySession", false];
[_name, _sessionId] spawn {
    params ["_n", "_s"];
    // "Open Eden at start" reopens the terrain Eden was last on.
    profileNamespace setVariable ["EEM_edenStartWorld", worldName];
    sleep 4;
    if (_s != "") exitWith { diag_log "[EEM] init3DEN: mission carries a session id, no listening line"; };
if (uiNamespace getVariable ["EEM_intentPending", false]) exitWith { diag_log "[EEM] init3DEN: intent pending, no listening line"; };
    if (missionNamespace getVariable ["EEM_joined", false]) exitWith { diag_log "[EEM] init3DEN: already in session, no listening line"; };
    private _lt = ["msg.listening", _n] call EEM_fnc_tr;
    ["listening", _lt, _n] call EEM_fnc_stateNotify;
};

// Engine autotest hook. Production: only when mission attr EEM_autotest == 1
// (shipped inert otherwise). Test builds force it via --force-autotest.
private _at = "Scenario" get3DENMissionAttribute "EEM_autotest";
if (!isNil "_at" && {_at isEqualTo 1}) then {
    // EEM_fnc_autotest is a CfgFunctions global; call directly (UNSCHEDULED:
    // collect3DENHistory inside AT6 requires it).
    // Test build: turn on the verbose per-call tracing the RPT evidence relies on.
    missionNamespace setVariable ["EEM_debug", true];
    call EEM_fnc_autotest;
};
