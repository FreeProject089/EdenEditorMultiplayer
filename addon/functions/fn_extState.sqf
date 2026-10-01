    // Classify a callExtension result: is the EEM extension LOADED at all?
    //
    //   [_res] call EEM_fnc_extState          -> "ok" | "blocked" | "missing"
    //   [_res, false] call EEM_fnc_extState   -> same, and writes NOTHING (tests)
    //
    // MEASURED 2026-10-01 (RPT Arma3_x64_2026-10-01_02-28-59): the game was started
    // through Steam with BattlEye on (-beservice). The engine refused to load the
    // DLL ("Call extension 'EEM' could not be loaded") and every call answered
    // ["",-1,403]. The addon then said "OFFLINE" while the server was running.
    //
    // The EEM extension never answers an EMPTY string with a non-zero return code:
    // its own errors always carry a message ("bad url ...", "usage: ..."). So an
    // empty result with rc != 0 (or no array at all) is the ENGINE failing to load
    // the DLL, not the extension failing. 403 is the BattlEye block; any other
    // code is reported as "missing". The cause is NOT measured for those: it is
    // either a missing EEM_x64.dll or BattlEye refusing it, so the UI text must
    // name both.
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
            diag_log text format ["[EEM] extension state %1 -> %2 (rc=%3 err=%4)", _was, _state, _rc, _err];
        };
        if (_state != "ok") then { missionNamespace setVariable ["EEM_connected", false]; };
    };
    _state
