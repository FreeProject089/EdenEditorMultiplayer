    // Read the session settings the server sends and apply the one this layer owns:
    // the CODE GATE.
    //
    //   [msg] call EEM_fnc_applySessionSettings  ->  bool (true = the message carried allowInit)
    //
    // Called by dispatchMsg for session.state (msg.session.settings), session.created and
    // lobby.state (msg.settings). The server setting `allowInit` is set by the host and
    // is the single source of truth: it becomes EEM_allowInit on every member, which
    // fn_attrAllowed, fn_extWrite and fn_genWrite already honour. A message without the
    // field (an older server) changes nothing.
    //
    // SECURITY: when the gate is ON, SQF written by any member (init, trigger conditions
    // and activations, waypoint statements, module code) runs on every machine that
    // previews or hosts the mission. The change is announced loudly, in the chat and the
    // RPT, both ways, and the text names what is at stake.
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
            systemChat "[EEM] WARNING: code sync is ON. SQF typed by any member (unit init, trigger conditions, waypoint statements, modules) is applied and will run on your machine. Only stay in sessions you trust.";
        };
        // Switched on in the middle of a session: announce the init text already held.
        if (_known && {!_was}) then { [] call EEM_fnc_codeSweep; };
    } else {
        diag_log "[EEM] code sync: OFF for this session (code attributes are neither sent nor applied)";
        if (is3DEN && {_known}) then {
            systemChat "[EEM] Code sync is OFF: init fields and trigger/waypoint code are not synchronised.";
        };
    };
    true
