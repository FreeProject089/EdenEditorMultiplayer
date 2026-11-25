// EEM entry point in Eden (Cfg3DEN init event): resets session state, installs the Eden event
// handlers and the pump, connects, and applies the launch intent.
if (!is3DEN) exitWith {};
// Also run by fn_previewResume after a preview (AGENTS.md §4.26). Skip a second call only while
// this namespace's runtime is alive: init marker plus a pump beat in the last 5 s (or a fresh marker).
if (((missionNamespace getVariable ["EEM_edenInitAt", -1]) isEqualType 0) && {((missionNamespace getVariable ["EEM_edenInitAt", -1]) >= 0)} && {(((diag_tickTime - (uiNamespace getVariable ["EEM_pumpBeat", -100])) < 5) || {((diag_tickTime - (missionNamespace getVariable ["EEM_edenInitAt", -1])) < 5)})}) exitWith {
    diag_log "[EEM] init3DEN: already ran in this mission namespace and its pump is beating, second call skipped";
};
if (((missionNamespace getVariable ["EEM_edenInitAt", -1]) isEqualType 0) && {((missionNamespace getVariable ["EEM_edenInitAt", -1]) >= 0)}) then {
    diag_log "[EEM] init3DEN: this namespace ran init3DEN before but its pump is silent (dead runtime), initialising again";
};
missionNamespace setVariable ["EEM_edenInitAt", diag_tickTime];
// Resume mode: set by fn_previewResume, or detected here if Eden's own init event runs after a preview.
private _rs = uiNamespace getVariable ["EEM_resumeNow", createHashMap];
if (!(_rs isEqualType createHashMap)) then { _rs = createHashMap; };
if (((count _rs) == 0) && {((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true)}) then {
    private _mir = uiNamespace getVariable ["EEM_resume", createHashMap];
    if (!(_mir isEqualType createHashMap)) then { _mir = createHashMap; };
    // Copied, not referenced: the mirrored record stays as fn_previewMirror wrote it.
    _rs = createHashMap;
    { _rs set [_x, _y]; } forEach _mir;
    _rs set ["src", "init3DEN"];
    diag_log "[EEM] preview: init3DEN runs after a preview, resume mode";
};
private _resuming = (count _rs) > 0;
if (!_resuming) then { uiNamespace setVariable ["EEM_previewActive", false]; };
// preInit does not fire when the game goes straight into Eden with -editor; it only fills
// what is missing, so calling it again is safe.
[] call EEM_fnc_preInit;
diag_log "[EEM] init3DEN: defaults ensured (preInit called)";
diag_log "[EEM] init3DEN: Eden session starting";

missionNamespace setVariable ["EEM_inbox", []];
missionNamespace setVariable ["EEM_joined", false];
missionNamespace setVariable ["EEM_running", true];
// Every session starts on 'main'; the server attributes ops to branches itself.
missionNamespace setVariable ["EEM_branch", "main"];
missionNamespace setVariable ["EEM_lastSeq", 0];
missionNamespace setVariable ["EEM_branches", []];

// Server address (fn_serverUrl): launch intent, then the panel, then the EEM_url mission
// attribute, then ws://127.0.0.1:8090. The intent is read once per process, usually already
// by the main-menu watcher, so this call is then a no-op.
private _intent = [] call EEM_fnc_intentRead;
if (_intent isEqualType createHashMap) then {
    private _in = _intent getOrDefault ["name", ""];
    if (_in != "") then { missionNamespace setVariable ["EEM_displayName", _in]; };
    private _ic = _intent getOrDefault ["color", ""];
    if (_ic != "") then { missionNamespace setVariable ["EEM_myColor", _ic]; };
};
private _url = [] call EEM_fnc_serverUrl;
// The session to join, or empty to listen. A shared mission file may carry EEM_session.
// get3DENMissionAttribute returns nil for an unknown attribute (AGENTS.md §4.2).
private _sessionId = "Scenario" get3DENMissionAttribute "EEM_session";
if (isNil "_sessionId" || {_sessionId == ""}) then { _sessionId = ""; };
// On resume, use the session and server from before the preview.
if (_resuming) then {
    _sessionId = _rs getOrDefault ["sid", ""];
    if (!(_sessionId isEqualType "")) then { _sessionId = ""; };
    if (((_rs getOrDefault ["url", ""]) isEqualType "") && {((_rs getOrDefault ["url", ""]) != "")}) then { _url = _rs getOrDefault ["url", ""]; };
};
// Reconnect reuses these.
missionNamespace setVariable ["EEM_menuUrl", _url];
missionNamespace setVariable ["EEM_menuSession", _sessionId];
private _name = call EEM_fnc_myName;
// One id per game process, never per profile: two instances on one PC share a profile.
private _clientId = call EEM_fnc_clientId;
missionNamespace setVariable ["EEM_clientId", _clientId];

// The baseline waits for the Eden display: during a scenario load all3DENEntities has no
// stable shape yet.
missionNamespace setVariable ["EEM_baseline", createHashMap];
[] spawn {
    waitUntil { !isNull (findDisplay 313) };
    // uiSleep: sim-time sleep stalls in Eden (AGENTS.md §4.27).
    uiSleep 1;
    diag_log text format ["[EEM] eachFrameFires=%1", missionNamespace getVariable ["EEM_eachFrameFires", false]];
    // drainInbox takes the baseline unscheduled: a scheduled snapshot could be preempted by an apply.
    missionNamespace setVariable ["EEM_rebaselinePending", true];
};

// Eden events are coarse notifications; the capture diff does the rest. ehOnce keeps one
// handler per event when init3DEN runs again (AGENTS.md §4.26).
missionNamespace setVariable ["EEM_ehHistory", add3DENEventHandler ["OnHistoryChange", { if (["EEM_f_hist"] call EEM_fnc_ehOnce) then { call EEM_fnc_liveEnd; call EEM_fnc_captureOnHistory; call EEM_fnc_drainInbox; }; }]];
missionNamespace setVariable ["EEM_ehSelection", add3DENEventHandler ["OnSelectionChange", {
    if (!(["EEM_f_sel"] call EEM_fnc_ehOnce)) exitWith { false };
    private _sel = call EEM_fnc_selectedAll;
    missionNamespace setVariable ["EEM_selectionCache", _sel];
    // presenceTick turns the selection into uuids only when this flag is up.
    missionNamespace setVariable ["EEM_selDirty", true];
    // A new selection while the button is down must be re-armed, not dragged.
    if (!(missionNamespace getVariable ["EEM_liveActive", false])) then { missionNamespace setVariable ["EEM_liveArmed", false]; };
    // Send presence now, still capped at 4 Hz: if presenceTick refuses, zeroing the
    // timer makes the pump retry next frame.
    if (missionNamespace getVariable ["EEM_joined", false]) then {
        if (!(call EEM_fnc_presenceTick)) then { missionNamespace setVariable ["EEM_lastPresence", 0]; };
    };
    // Read the selection's attributes now, before the user edits them.
    call EEM_fnc_genArmSelected;
    call EEM_fnc_drainInbox;
}]];
missionNamespace setVariable ["EEM_ehUndo", add3DENEventHandler ["OnUndo", {
    if (!(["EEM_f_undo"] call EEM_fnc_ehOnce)) exitWith { false };
    // Eden's own Ctrl+Z is a local edit like any other: captured and sent.
    call EEM_fnc_captureOnHistory;
}]];
missionNamespace setVariable ["EEM_ehRedo", add3DENEventHandler ["OnRedo", {
    if (!(["EEM_f_redo"] call EEM_fnc_ehOnce)) exitWith { false };
    call EEM_fnc_captureOnHistory;
}]];
// Close events of Arsenal / garage / ACE Arsenal and a display watcher: immediate capture.
call EEM_fnc_hookEvents;
// New or loaded mission: Eden reuses numeric ids, so identity maps and undo stacks of the old
// mission would point at the wrong entities. The next drain rebuilds the baseline. The server
// watermark is kept on load (it tracks the session) and reset on new (full resync).
missionNamespace setVariable ["EEM_ehMissionNew", add3DENEventHandler ["OnMissionNew", {
    if (!(["EEM_f_mnew"] call EEM_fnc_ehOnce)) exitWith { false };
    // A preview round trip is not a new mission: identity and watermark are kept.
    if ((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true) exitWith {
        diag_log "[EEM] preview: OnMissionNew during a preview round trip, identity and watermark kept";
        missionNamespace setVariable ["EEM_rebaselinePending", true];
    };
    diag_log "[EEM] OnMissionNew - identity, undo stacks and watermark reset";
    // A new mission has no folder yet; the binder reports that in the dock.
    "EEM" callExtension ["mfile.unbind", ["new mission (not saved yet)"]];
    [] spawn { uiSleep 2; [] call EEM_fnc_mfileBind; };
    ["mission"] call EEM_fnc_resetSessionState;
    missionNamespace setVariable ["EEM_lastApplied", 0];
    missionNamespace setVariable ["EEM_missingRetry", true];
    missionNamespace setVariable ["EEM_selDirty", true];
}]];
missionNamespace setVariable ["EEM_ehMissionLoad", add3DENEventHandler ["OnMissionLoad", {
    if (!(["EEM_f_mload"] call EEM_fnc_ehOnce)) exitWith { false };
    if ((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true) exitWith {
        diag_log "[EEM] preview: OnMissionLoad during a preview round trip, identity kept, re-baselining";
        missionNamespace setVariable ["EEM_rebaselinePending", true];
    };
    diag_log "[EEM] OnMissionLoad - identity and undo stacks reset, re-baselining";
    // Another mission folder: bind it again once the load has settled.
    "EEM" callExtension ["mfile.unbind", ["mission loaded"]];
    [] spawn { uiSleep 2; [] call EEM_fnc_mfileBind; };
    ["mission"] call EEM_fnc_resetSessionState;
    // Content parked as missing may exist in the mission just loaded.
    missionNamespace setVariable ["EEM_missingRetry", true];
    missionNamespace setVariable ["EEM_selDirty", true];
}]];
// A save or Save As may create or rename the mission folder. OnMissionSave is not confirmed in
// this engine build, so a 3 s path watcher below covers the same case; the binder is idempotent.
missionNamespace setVariable ["EEM_ehMissionSave", add3DENEventHandler ["OnMissionSave", {
    if (!(["EEM_f_msave"] call EEM_fnc_ehOnce)) exitWith { false };
    diag_log "[EEM] OnMissionSave - mission files: bind the saved folder";
    [] spawn { uiSleep 1; [] call EEM_fnc_mfileBind; };
}]];
diag_log text format ["[EEM] init3DEN: OnMissionSave handler id=%1", missionNamespace getVariable ["EEM_ehMissionSave", -1]];
// Preview round trip (AGENTS.md §4.26): mirror the session before, resume after. The same events
// are declared in config too; both paths are idempotent, and the ids are logged.
missionNamespace setVariable ["EEM_ehPreview", add3DENEventHandler ["OnMissionPreview", {
    if (["EEM_f_prev"] call EEM_fnc_ehOnce) then { ["scriptStart"] call EEM_fnc_previewSave; };
}]];
missionNamespace setVariable ["EEM_ehPreviewEnd", add3DENEventHandler ["OnMissionPreviewEnd", {
    if (["EEM_f_prevEnd"] call EEM_fnc_ehOnce) then { ["scriptEnd"] spawn EEM_fnc_previewEnsure; };
}]];
diag_log text format ["[EEM] init3DEN: OnMissionPreview handler id=%1, OnMissionPreviewEnd handler id=%2", missionNamespace getVariable ["EEM_ehPreview", -1], missionNamespace getVariable ["EEM_ehPreviewEnd", -1]];
[] spawn {
    private _k = "";
    uiSleep 5;
    while { missionNamespace getVariable ["EEM_running", false] } do {
        _k = format ["%1|%2", getMissionPath "", missionName];
        if (((missionNamespace getVariable ["EEM_joined", false]) isEqualTo true) && {!(_k isEqualTo (missionNamespace getVariable ["EEM_mfBindKey", ""]))}) then {
            diag_log text format ["[EEM] mission files: mission path changed (%1), binding again", _k];
            [] call EEM_fnc_mfileBind;
        };
        uiSleep 3;
    };
};

[] call EEM_fnc_dockInit;
// Resume: restore the pre-preview session, then join on the kept socket (or connect);
// fn_previewTick verifies once the answer is applied. The intent was already consumed.
if (_resuming) then {
    missionNamespace setVariable ["EEM_menuSession", _sessionId];
    [_rs] call EEM_fnc_previewRestore;
    missionNamespace setVariable ["EEM_resumeVerifyAt", diag_tickTime + 3];
};
[_url, _sessionId, _clientId, _name, _resuming] call EEM_fnc_netConnect;
if (_resuming) then {
    diag_log text format ["[EEM] preview: resume mode (%1), launch intent not applied again", _rs getOrDefault ["src", "?"]];
    // Clear the flag: a stale one would make OnMissionNew / OnMissionLoad skip a real reset.
    uiNamespace setVariable ["EEM_previewActive", false];
} else {
    // The launcher asked for a session (host or join): apply it once the socket is up.
    [] spawn EEM_fnc_intentApply;
};
// Picks up a launch intent written while Eden is already open (Retry in the launcher).
[] spawn EEM_fnc_intentPoll;
// Local session backup every 2 min, last 5 kept.
[] call EEM_fnc_backupStart;

// One pump (fn_pump: capture, poll, drain, presence) on EachFrame, which is unscheduled, so a
// capture diff is atomic against a remote apply. The scheduled loop is only a fallback for when
// EachFrame does not fire, and still runs the pump unscheduled through isNil.
missionNamespace setVariable ["EEM_lastPresence", diag_tickTime];
addMissionEventHandler ["EachFrame", {
    missionNamespace setVariable ["EEM_eachFrameFires", true];
    if (["EEM_f_pump"] call EEM_fnc_ehOnce) then { call EEM_fnc_pump; };
}];
[] spawn {
    uiSleep 3;
    while { missionNamespace getVariable ["EEM_running", false] } do {
        if (!(missionNamespace getVariable ["EEM_eachFrameFires", false])) then {
            isNil { call EEM_fnc_pump; };
        };
        uiSleep 0.1;
    };
};
[] spawn {
    waitUntil { !isNull (findDisplay 313) };
    ((findDisplay 313) displayAddEventHandler ["MouseMoving", {
        call EEM_fnc_drainInbox;
    }]);
    // Track the left button to tell a mouse transform from a click elsewhere.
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
    if (["EEM_f_draw"] call EEM_fnc_ehOnce) then {
        call EEM_fnc_drawPresence;
        call EEM_fnc_drawGhosts;
    };
}];
// Pings and the 2D map overlay (its own Draw3D, key and map hooks).
[] call EEM_fnc_pingInit;

// Show the "listening" state only when no session is about to be opened.
uiNamespace setVariable ["EEM_notifySession", false];
[_name, _sessionId] spawn {
    params ["_n", "_s"];
    // "Open Eden at start" reopens the terrain Eden was last on.
    profileNamespace setVariable ["EEM_edenStartWorld", worldName];
    uiSleep 4;
    if (_s != "") exitWith { diag_log "[EEM] init3DEN: mission carries a session id, no listening line"; };
if (uiNamespace getVariable ["EEM_intentPending", false]) exitWith { diag_log "[EEM] init3DEN: intent pending, no listening line"; };
    if (missionNamespace getVariable ["EEM_joined", false]) exitWith { diag_log "[EEM] init3DEN: already in session, no listening line"; };
    private _lt = ["msg.listening", _n] call EEM_fnc_tr;
    ["listening", _lt, _n] call EEM_fnc_stateNotify;
};

// Autotest hook: runs only when the EEM_autotest mission attribute is 1. Do not reword the `if`
// line below: tools/pack_pbo.py --force-autotest replaces it verbatim.
private _at = "Scenario" get3DENMissionAttribute "EEM_autotest";
if (_resuming) then { _at = 0; diag_log "[EEM] preview: resume mode, autotest not started again"; };
if (!isNil "_at" && {_at isEqualTo 1}) then {
    // Called, not spawned: collect3DENHistory in the tests needs an unscheduled context.
    missionNamespace setVariable ["EEM_debug", true];
    call EEM_fnc_autotest;
};
