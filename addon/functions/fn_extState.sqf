    // Classify a callExtension result: is the EEM extension loaded at all?
    //   [_res] call EEM_fnc_extState          -> "ok" | "blocked" | "missing"
    //   [_res, false] call EEM_fnc_extState   -> same, without writing anything (tests)
    // The extension's own errors always carry a message, so an empty result with rc != 0
    // means the engine did not load the DLL. With BattlEye on, every call answers
    // ["",-1,403]: "blocked". Other codes are "missing", which may still be BattlEye,
    // so the UI text names both causes.
    params [["_res", [], ["", []]], ["_apply", true, [true]]];
    private _state = "ok";
    private _r0 = "";
    private _rc = 0;
    private _err = 0;
    if (_res isEqualType "") then { _r0 = _res; };
    if (_res isEqualType []) then {
        if ((count _res) > 0) then { _r0 = _res select 0; };
        if ((count _res) > 1) then { _rc = _res select 1; };
        if ((count _res) > 2) then { _err = _res select 2; };
        if ((count _res) == 0) then { _rc = -1; };
    };
    if !(_r0 isEqualType "") then { _r0 = ""; };
    if !(_rc isEqualType 0) then { _rc = -1; };
    if !(_err isEqualType 0) then { _err = 0; };
    if ((_r0 isEqualTo "") && {(_rc != 0)}) then {
        _state = "missing";
        if (_err == 403) then { _state = "blocked"; };
    };
    if (_apply) then {
        private _was = missionNamespace getVariable ["EEM_extState", "unknown"];
        missionNamespace setVariable ["EEM_extState", _state];
        missionNamespace setVariable ["EEM_extCode", _err];
        if (_was != _state) then {
            [(["warn", "info"] select (_state == "ok")), "ext", "state", ["was", _was, "now", _state, "rc", _rc, "err", _err]] call EEM_fnc_log;
        };
        if (_state != "ok") then { missionNamespace setVariable ["EEM_connected", false]; };
    };
    _state
