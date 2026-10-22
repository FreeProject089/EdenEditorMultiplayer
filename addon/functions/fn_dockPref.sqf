    // Flip one presence / notification preference and persist it (profileNamespace).
    //
    //   ["peers"]    draw the other users at all            (EEM_showPeers, default ON)
    //   ["active"]   show others ONLY while they edit       (EEM_presenceActiveOnly, default OFF)
    //   ["toasts"]   "Alice moved 3 objects" notifications  (EEM_toasts, default ON)
    //
    // The write goes through fn_actPrefsSet, the one place that validates and saves.
    params [["_n", "", [""]]];
    private _a = createHashMap;
    private _v = true;
    if (_n == "peers") then {
        _v = !(missionNamespace getVariable ["EEM_showPeers", true]);
        _a set ["showPeers", _v];
    };
    if (_n == "toasts") then {
        _v = !(missionNamespace getVariable ["EEM_toasts", true]);
        _a set ["toasts", _v];
    };
    if (_n == "active") then {
        _v = !(missionNamespace getVariable ["EEM_presenceActiveOnly", false]);
        _a set ["activeOnly", _v];
    };
    if (_n == "mapmembers") then {
        _v = !(missionNamespace getVariable ["EEM_mapMembers", true]);
        _a set ["mapMembers", _v];
    };
    if (_n == "pingsound") then {
        _v = !(missionNamespace getVariable ["EEM_pingSound", true]);
        _a set ["pingSound", _v];
    };
    if ((count _a) == 0) exitWith {
        diag_log text format ["[EEM] dockPref: unknown preference %1", _n];
        false
    };
    private _r = [_a] call EEM_fnc_actPrefsSet;
    diag_log text format ["[EEM] dockPref: %1 -> %2 (ok=%3)", _n, _v, _r getOrDefault ["ok", false]];
    [] call EEM_fnc_dockRefresh;
    _r getOrDefault ["ok", false]
