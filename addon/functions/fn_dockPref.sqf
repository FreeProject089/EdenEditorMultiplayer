    // Toggles one presence / notification preference and saves it through fn_actPrefsSet.
    //   ["peers" | "active" | "toasts" | "mapmembers" | "pingsound" | "unsynced"] call EEM_fnc_dockPref  ->  bool
    params [["_n", "", [""]]];
    private _a = createHashMap;
    private _v = true;
    private _lk = "";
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
    if (_n == "unsynced") then {
        _v = !((profileNamespace getVariable ["EEM_unsyncedNotify", true]) isEqualTo true);
        _a set ["unsyncedNote", _v];
    };
    if ((count _a) == 0) exitWith {
        diag_log text format ["[EEM] dockPref: unknown preference %1", _n];
        false
    };
    private _r = [_a] call EEM_fnc_actPrefsSet;
    diag_log text format ["[EEM] dockPref: %1 -> %2 (ok=%3)", _n, _v, _r getOrDefault ["ok", false]];
    if ((_r getOrDefault ["ok", false]) isEqualTo true) then {
        // One table, name to label: two parallel arrays once lost "unsynced" and the note died on select -1.
        _lk = (createHashMapFromArray [["peers", "dock.set.peers"], ["toasts", "dock.set.toasts"], ["active", "dock.set.active"], ["mapmembers", "dock.set.mapMem"], ["pingsound", "dock.set.pingSnd"], ["unsynced", "dock.set.unsynced"]]) getOrDefault [_n, "dock.set.peers"];
        [(["dock.pref.set", [_lk] call EEM_fnc_tr, [(["dock.pref.off"] call EEM_fnc_tr), (["dock.pref.on"] call EEM_fnc_tr)] select _v] call EEM_fnc_tr)] call EEM_fnc_dockNote;
    } else {
        [(_r getOrDefault ["message", (["act.refused"] call EEM_fnc_tr)]), 2] call EEM_fnc_dockNote;
    };
    [] call EEM_fnc_dockRefresh;
    _r getOrDefault ["ok", false]
