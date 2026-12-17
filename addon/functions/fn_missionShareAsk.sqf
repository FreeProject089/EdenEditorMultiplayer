    // The question "Sync mission" asks before it replaces the session's mission for everyone.
    //   [entityCount, missionName] call EEM_fnc_missionShareAsk  ->  the question, translated
    // The server keeps the old content as a restorable version, but an empty New mission shared
    // by mistake would still empty every member's Eden: so it asks, and an empty scene says so
    // in words. Pure: AT376 checks both questions.
    if ((count _this) < 2) exitWith {
        diag_log "[EEM] missionShareAsk: needs [entityCount, missionName], asking the empty-mission question";
        ["dock.confirm.missionShareEmpty", "?"] call EEM_fnc_tr
    };
    private _n = _this select 0;
    private _name = _this select 1;
    if (!(_n isEqualType 0)) then { _n = 0; };
    if (!(_name isEqualType "") || {_name == ""}) then { _name = "?"; };
    if (_n <= 0) exitWith { ["dock.confirm.missionShareEmpty", _name] call EEM_fnc_tr };
    ["dock.confirm.missionShare", _name, _n] call EEM_fnc_tr
