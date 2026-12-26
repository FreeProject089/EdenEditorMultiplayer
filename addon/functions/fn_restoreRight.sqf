    // Who may go back to a version (session permission "restore"), and the words for a refusal.
    //   ["can"] call EEM_fnc_restoreRight        ->  true when this member may restore a shared version
    //   ["on"] call EEM_fnc_restoreRight         ->  the switch: may editors restore, as the server last said
    //   ["note"] call EEM_fnc_restoreRight       ->  why this member cannot, "" when it can
    //   ["set", bool] call EEM_fnc_restoreRight  ->  lobby.settings; true when sent (host or admin)
    //   ["learn", sid, settings] call EEM_fnc_restoreRight  ->  the server's word kept (fn_applySessionSettings)
    //   ["why", error message] call EEM_fnc_restoreRight    ->  an op-denied in plain words
    // The server decides: this only keeps the panel from offering what would be refused.
    params [["_mode", "", [""]], ["_a1", ""], ["_a2", ""]];
    private _sid = call EEM_fnc_actSid;
    private _role = missionNamespace getVariable ["EEM_myRole", ""];
    private _boss = (_role in ["host", "admin"]) || {(_sid != "") && {(missionNamespace getVariable ["EEM_joinCodeSid", ""]) isEqualTo _sid}};
    private _rec = uiNamespace getVariable ["EEM_restoreRight", ["", true]];
    // Not told yet (or by another session): not refused in advance, the server answers.
    private _on = !((_rec isEqualType []) && {_rec isEqualTo [_sid, false]});
    if (_mode == "on") exitWith { _on };
    if (_mode == "can") exitWith { _boss || {_on && {!(_role isEqualTo "viewer")}} };
    if (_mode == "note") exitWith {
        if (["can"] call EEM_fnc_restoreRight) exitWith { "" };
        [(["tap.denied.restore", "tap.denied.viewer"] select (_role isEqualTo "viewer"))] call EEM_fnc_tr
    };
    if (_mode == "learn") exitWith {
        if (!(_a2 isEqualType createHashMap)) exitWith { diag_log "[EEM] restoreRight: settings are not a map, nothing learned"; false };
        private _p = _a2 getOrDefault ["permissions", createHashMap];
        if (!(_p isEqualType createHashMap)) then { _p = createHashMap; };
        private _v = _p getOrDefault ["restore", ""];
        // Most settings frames of older servers and tests carry no permissions: nothing to learn.
        if (!((_v isEqualType true) && {_a1 isEqualType ""} && {_a1 != ""})) exitWith { false };
        if (!(_rec isEqualTo [_a1, _v])) then { ["info", "session", "editors may restore", ["on", _v]] call EEM_fnc_log; };
        uiNamespace setVariable ["EEM_restoreRight", [_a1, _v]];
        true
    };
    if (_mode == "set") exitWith {
        if (!(_boss && {_a1 isEqualType true} && {_sid != ""})) exitWith { ["warn", "session", "setting not sent", ["key", "permissions.restore", "why", "not host or admin of a session"]] call EEM_fnc_log; false };
        ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "lobby.settings"], ["sessionId", _sid], ["clientId", missionNamespace getVariable ["EEM_clientId", ""]],
            ["settings", createHashMapFromArray [["permissions", createHashMapFromArray [["restore", _a1]]]]]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
        ["info", "session", "setting asked", ["key", "permissions.restore", "value", _a1]] call EEM_fnc_log;
        true
    };
    if (_mode == "why") exitWith {
        private _need = "";
        private _det = "";
        if (_a1 isEqualType createHashMap) then { _need = _a1 getOrDefault ["permission", ""]; _det = _a1 getOrDefault ["detail", ""]; };
        // Before 0.7.1 the detail alone named the right.
        private _isR = (_need isEqualTo "restore") || {_det in ["restore", "revert needs the restore permission"]};
        if (_role isEqualTo "viewer") exitWith { ["tap.denied.viewer"] call EEM_fnc_tr };
        if (_isR) exitWith { ["tap.denied.restore"] call EEM_fnc_tr };
        ["tap.denied.other"] call EEM_fnc_tr
    };
    diag_log text format ["[EEM] restoreRight: unknown mode %1, nothing done", _mode];
    false
