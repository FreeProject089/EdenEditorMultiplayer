// EEM Eden entry point. Runs on Eden open (Cfg3DEN EventHandlers init).
// Functions are engine-managed CfgFunctions (no manual compiles needed;
// ENGINE-VERIFIED 2026-09-27: manual-compile assignment files only define
// scope-local globals, which silently breaks spawns and display EHs).
if (!is3DEN) exitWith {};
diag_log "[EEM] init3DEN: Eden session starting";

missionNamespace setVariable ["EEM_inbox", []];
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
private _url = "Scenario" get3DENMissionAttribute "EEM_url";
if (isNil "_url" || {_url == ""}) then { _url = "ws://127.0.0.1:8090"; };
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
private _name = profileName;
private _clientId = missionNamespace getVariable ["EEM_clientId", ""];
if (_clientId == "") then {
    _clientId = call EEM_fnc_newUuid;
    missionNamespace setVariable ["EEM_clientId", _clientId];
};

// Baseline AFTER Eden display exists. During scenario load all3DENEntities
// has no stable shape yet (ENGINE-VERIFIED 2026-09-27: raw IDs crash isNull),
// so defer via the Eden display (IDD 313).
missionNamespace setVariable ["EEM_baseline", createHashMap];
[] spawn {
    waitUntil { !isNull (findDisplay 313) };
    // Diagnostic: does mission-EachFrame fire inside Eden? (1s ~ 10+ frames)
    sleep 1;
    diag_log text format ["[EEM] eachFrameFires=%1", missionNamespace getVariable ["EEM_eachFrameFires", false]];
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    diag_log "[EEM] baseline ready";
};

// Event handlers (coarse notifications; diffs do the rest — see 3DEN_API_AUDIT.md)
missionNamespace setVariable ["EEM_ehHistory", add3DENEventHandler ["OnHistoryChange", { call EEM_fnc_captureOnHistory; call EEM_fnc_drainInbox; }]];
missionNamespace setVariable ["EEM_ehSelection", add3DENEventHandler ["OnSelectionChange", {
    private _sel = call EEM_fnc_selectedAll;
    missionNamespace setVariable ["EEM_selectionCache", _sel];
    call EEM_fnc_drainInbox;
}]];
missionNamespace setVariable ["EEM_ehUndo", add3DENEventHandler ["OnUndo", {
    // Re-diff after the engine reverts; publish as own inverse op (see CONFLICTS.md)
    missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
}]];
missionNamespace setVariable ["EEM_ehRedo", add3DENEventHandler ["OnRedo", {
    missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
}]];
missionNamespace setVariable ["EEM_ehMissionNew", add3DENEventHandler ["OnMissionNew", {
    diag_log "[EEM] OnMissionNew — identity watermarks reset";
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    missionNamespace setVariable ["EEM_lastApplied", 0];
}]];
missionNamespace setVariable ["EEM_ehMissionLoad", add3DENEventHandler ["OnMissionLoad", {
    diag_log "[EEM] OnMissionLoad — re-baselining";
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
}]];

// Connect + pumps.
// - Scheduled loop (proven in Eden): capture + send + poll-to-queue.
// - EachFrame (if it fires in Eden): same + unscheduled inbox drain.
// - Eden display mousemove + edit/selection EHs: unscheduled drains, so
//   remote ops apply while the user works even if EachFrame never fires.
// Remote APPLY is unscheduled-only (collect3DENHistory); drainInbox enforces
// this with canSuspend, so scheduled callers only ever queue.
[_url, _sessionId, _clientId, _name] call EEM_fnc_netConnect;

missionNamespace setVariable ["EEM_lastPresence", diag_tickTime];
addMissionEventHandler ["EachFrame", {
    missionNamespace setVariable ["EEM_eachFrameFires", true];
    call EEM_fnc_captureTick;
    call EEM_fnc_netPollTick;
    call EEM_fnc_drainInbox;
    if (diag_tickTime - (missionNamespace getVariable ["EEM_lastPresence", 0]) > 0.5) then {
        missionNamespace setVariable ["EEM_lastPresence", diag_tickTime];
        call EEM_fnc_presenceTick;
    };
}];
[] spawn {
    while { missionNamespace getVariable ["EEM_running", false] } do {
        call EEM_fnc_captureTick;
        call EEM_fnc_netPollTick;
        if (diag_tickTime - (missionNamespace getVariable ["EEM_lastPresence", 0]) > 0.5) then {
            missionNamespace setVariable ["EEM_lastPresence", diag_tickTime];
            call EEM_fnc_presenceTick;
        };
        sleep 0.1;
    };
};
[] spawn {
    waitUntil { !isNull (findDisplay 313) };
    ((findDisplay 313) displayAddEventHandler ["MouseMoving", {
        call EEM_fnc_drainInbox;
    }]);
};
// Collaborator visualization (Draw3D; presence-driven, throttled inside).
addMissionEventHandler ["Draw3D", {
    call EEM_fnc_drawPresence;
}];

systemChat format ["[EEM] %1 as %2 - session %3", _name, _clientId, if (_sessionId == "") then { "en ecoute (placement depuis le navigateur)" } else { _sessionId }];

// Engine autotest hook. Production: only when mission attr EEM_autotest == 1
// (shipped inert otherwise). Test builds force it via --force-autotest.
private _at = "Scenario" get3DENMissionAttribute "EEM_autotest";
if (!isNil "_at" && {_at isEqualTo 1}) then {
    // EEM_fnc_autotest is a CfgFunctions global; call directly (UNSCHEDULED:
    // collect3DENHistory inside AT6 requires it).
    call EEM_fnc_autotest;
};
