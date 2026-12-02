    // After Eden reopened on another terrain while this game was in a session (loading a
    // mission of another map restarts Eden, so OnMissionLoad and the missionNamespace flags are
    // lost): rejoin that session detached and offer "Sync mission", which moves the session to
    // this terrain (fn_missionShare, mission.replace with world).
    //   [] call EEM_fnc_missionTerrainCheck  ->  bool (true = a detached rejoin was sent)
    // The record is uiNamespace EEM_activeSession {sid, world, at}, kept fresh by fn_syncWatch
    // and cleared by an explicit leave (fn_resetSessionState "session").
    private _a = uiNamespace getVariable ["EEM_activeSession", createHashMap];
    if (!(_a isEqualType createHashMap)) exitWith { diag_log "[EEM] terrainCheck: no session record"; false };
    if ((count _a) == 0) exitWith { diag_log "[EEM] terrainCheck: no session was active before this Eden start"; false };
    private _sid = _a getOrDefault ["sid", ""];
    private _sw = _a getOrDefault ["world", ""];
    private _at = _a getOrDefault ["at", -100000];
    if (!(_sid isEqualType "") || {_sid == ""}) exitWith { diag_log "[EEM] terrainCheck: the record has no session id"; false };
    if (!(_sw isEqualType "")) then { _sw = ""; };
    if ((diag_tickTime - _at) > 1800) exitWith {
        uiNamespace setVariable ["EEM_activeSession", nil];
        diag_log text format ["[EEM] terrainCheck: session %1 was left over 30 min ago, not rejoined", _sid];
        false
    };
    if ((_sw == "") || {((toLower _sw) == (toLower worldName))}) exitWith { diag_log text format ["[EEM] terrainCheck: same terrain as session %1 (%2), nothing to do", _sid, _sw]; false };
    if (missionNamespace getVariable ["EEM_joined", false]) exitWith { diag_log "[EEM] terrainCheck: already in a session, nothing to do"; false };
    if (uiNamespace getVariable ["EEM_intentPending", false]) exitWith { diag_log "[EEM] terrainCheck: a launch intent is pending, it decides"; false };
    missionNamespace setVariable ["EEM_missionChanged", "load"];
    missionNamespace setVariable ["EEM_sessionId", _sid];
    // The resume token lived in the old missionNamespace: without it a host slot is refused.
    private _tok = _a getOrDefault ["tok", ""];
    if ((_tok isEqualType "") && {_tok != ""} && {((_a getOrDefault ["cid", ""]) isEqualTo (missionNamespace getVariable ["EEM_clientId", ""]))}) then {
        missionNamespace setVariable ["EEM_resumeToken", _tok];
        missionNamespace setVariable ["EEM_resumeSid", _sid];
        missionNamespace setVariable ["EEM_resumeCid", missionNamespace getVariable ["EEM_clientId", ""]];
    };
    private _m = [_sid, "", "", 0] call EEM_fnc_joinMsg;
    _m set ["detached", true];
    _m set ["reqId", (call EEM_fnc_actReqId)];
    [_m, _sid] call EEM_fnc_identityAttach;
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] terrainCheck: Eden moved from %1 to %2 during session %3: rejoined detached, Sync mission is offered", _sw, worldName, _sid];
    [(["msg.terrainLeft", _sw, worldName] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
    true
