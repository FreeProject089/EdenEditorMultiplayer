    // Applies the code gate from the session settings the server sends.
    //   [msg] call EEM_fnc_applySessionSettings  ->  bool (true = the message carried allowInit)
    // The host's `allowInit` setting is the only source of truth; it becomes
    // EEM_allowInit, honoured by fn_attrAllowed, fn_extWrite and fn_genWrite. A message
    // without the field changes nothing.
    // Security: with the gate on, SQF from any member (init, trigger and waypoint code,
    // modules) runs on every machine that previews the mission, so every change is
    // announced in the chat and the RPT.
    params [["_m", createHashMap, [createHashMap]]];
    private _kind = _m getOrDefault ["kind", ""];
    private _s = createHashMap;
    if (_kind == "session.state") then {
        private _ss = _m getOrDefault ["session", createHashMap];
        if (_ss isEqualType createHashMap) then { _s = _ss getOrDefault ["settings", createHashMap]; };
    } else {
        _s = _m getOrDefault ["settings", createHashMap];
    };
    if (!(_s isEqualType createHashMap)) exitWith { false };
    private _ai = _s getOrDefault ["allowInit", nil];
    if (isNil "_ai") exitWith { false };
    if (!(_ai isEqualType true)) exitWith { false };
    private _was = missionNamespace getVariable ["EEM_allowInit", false];
    private _known = missionNamespace getVariable ["EEM_allowInitKnown", false];
    missionNamespace setVariable ["EEM_allowInit", _ai];
    missionNamespace setVariable ["EEM_allowInitKnown", true];
    if ((_ai isEqualTo _was) && {_known}) exitWith { true };
    if (_ai) then {
        diag_log "[EEM] code sync: ON for this session (init fields, trigger/waypoint code and module scripts of every member are applied here)";
        if (is3DEN) then {
            systemChat (["msg.codeSyncOn"] call EEM_fnc_tr);
        };
        // Switched on mid-session: send the init text already held.
        if (_known && {!_was}) then { [] call EEM_fnc_codeSweep; };
    } else {
        diag_log "[EEM] code sync: OFF for this session (code attributes are neither sent nor applied)";
        if (is3DEN && {_known}) then {
            systemChat (["msg.codeSyncOff"] call EEM_fnc_tr);
        };
    };
    true
