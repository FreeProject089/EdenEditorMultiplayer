    // Calls a function another part of EEM provides, when this build has it.
    //   [fnName, args, whatKey] call EEM_fnc_dockHook  ->  its result, or false when it is missing
    // fnName is the whole name ("EEM_fnc_codeSyncSet"); whatKey "" says nothing when it is missing.
    if ((count _this) < 3) exitWith { diag_log "[EEM] dockHook: needs [name, args, whatKey]"; false };
    private _name = _this select 0;
    private _args = _this select 1;
    private _what = _this select 2;
    private _f = missionNamespace getVariable [_name, 0];
    if (!(_f isEqualType {})) exitWith {
        diag_log text format ["[EEM] dockHook: %1 is not in this build", _name];
        if (_what != "") then { [(["dock.hook.na", [_what] call EEM_fnc_tr] call EEM_fnc_tr), 1] call EEM_fnc_dockNote; };
        false
    };
    private _r = _args call _f;
    if (isNil "_r") then { _r = true; };
    diag_log text format ["[EEM] dockHook: %1 called", _name];
    _r
