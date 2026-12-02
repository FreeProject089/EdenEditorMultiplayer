    // "Copy on this PC" interval: Off, 2, 5 (default) or 10 minutes, in profileNamespace.
    //   [minutes] call EEM_fnc_localCopySet  ->  bool (true = stored)
    //   ["cycle"] call EEM_fnc_localCopySet  ->  Off -> 2 -> 5 -> 10 -> Off
    if ((count _this) < 1) exitWith { diag_log "[EEM] localCopySet: no value, nothing changed"; false };
    private _v = _this select 0;
    private _cur = profileNamespace getVariable ["EEM_localCopyMin", 5];
    if (!(_cur in [0, 2, 5, 10])) then { _cur = 5; };
    if (_v isEqualTo "cycle") then { _v = [2, 5, 10, 0] select ([0, 2, 5, 10] find _cur); };
    if (!(_v in [0, 2, 5, 10])) exitWith { diag_log text format ["[EEM] localCopySet: %1 is not 0, 2, 5 or 10, nothing changed", _v]; false };
    profileNamespace setVariable ["EEM_localCopyMin", _v];
    saveProfileNamespace;
    [] call EEM_fnc_autoSaveStart;
    diag_log text format ["[EEM] localCopySet: copy on this PC every %1 minute(s) (0 = off)", _v];
    true
