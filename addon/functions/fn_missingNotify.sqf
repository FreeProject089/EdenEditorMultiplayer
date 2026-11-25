    // Tell the user that content is missing: one line per mod, the three largest.
    //   call EEM_fnc_missingNotify      from the pump, every frame; cheap
    // Only after a change and at most every 3 s, or a join parking 800 objects raises 800 toasts.
    if (!(missionNamespace getVariable ["EEM_missingDirty", false])) exitWith { false };
    if ((diag_tickTime - (missionNamespace getVariable ["EEM_missingNotifyAt", -10])) < 3) exitWith { false };
    missionNamespace setVariable ["EEM_missingDirty", false];
    missionNamespace setVariable ["EEM_missingNotifyAt", diag_tickTime];
    private _s = call EEM_fnc_missingSummary;
    missionNamespace setVariable ["EEM_missingCount", _s get "total"];
    if ((_s get "total") == 0) exitWith { false };
    if (!(missionNamespace getVariable ["EEM_toasts", true])) exitWith { false };
    private _by = _s get "byMod";
    private _n = 0;
    {
        if (_n < 3) then {
            private _mn = _x get "mod";
            if (_mn == "") then { _mn = "?"; };
            private _t = ["act.missing", (_x get "count"), _mn] call EEM_fnc_tr;
            diag_log text format ["[EEM] missing content: %1", _t];
            if (is3DEN) then { [_t, 1] call BIS_fnc_3DENNotification; };
        };
        _n = _n + 1;
    } forEach _by;
    true
