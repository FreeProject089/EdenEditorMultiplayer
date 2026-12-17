    // "Copy on this PC" in words, for the Mission files line and the Setup row.
    //   [] call EEM_fnc_localCopyText  ->  "local copy saved 2 min ago" | "not saved on this PC yet" | ...
    //   ["setup"] call EEM_fnc_localCopyText  ->  the Setup row label ("Copy on this PC: 5 min")
    private _min = profileNamespace getVariable ["EEM_localCopyMin", 5];
    if (!(_min in [0, 2, 5, 10])) then { _min = 5; };
    private _setup = ((count _this) > 0) && {(_this select 0) isEqualTo "setup"};
    if (_setup && {_min == 0}) exitWith { ["dock.lc.setOff"] call EEM_fnc_tr };
    if (_setup) exitWith { ["dock.lc.setMin", _min] call EEM_fnc_tr };
    if (_min == 0) exitWith { ["dock.lc.off"] call EEM_fnc_tr };
    // Objects whose mod is not on this PC are parked: a copy saved here lacks them.
    private _mc = [(missionNamespace getVariable ["EEM_missing", createHashMap])] call EEM_fnc_missingCount;
    if ((_mc select 0) == 1) exitWith { ["dock.lc.incomplete1", (_mc select 1)] call EEM_fnc_tr };
    if ((_mc select 0) > 1) exitWith { ["dock.lc.incompleteN", (_mc select 0), (_mc select 1)] call EEM_fnc_tr };
    private _s = call EEM_fnc_localCopyState;
    private _at = _s getOrDefault ["savedAt", -1];
    if (_at < 0) exitWith { ["dock.lc.notSaved"] call EEM_fnc_tr };
    private _am = [diag_tickTime - _at] call EEM_fnc_ageMin;
    if (_am < 0) exitWith { ["dock.lc.notSaved"] call EEM_fnc_tr };
    ["dock.lc.savedAgo", _am] call EEM_fnc_tr
