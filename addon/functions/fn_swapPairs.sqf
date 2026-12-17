    // Find (deleted, created) record pairs that are one class swap.
    //   [createdRecs, deletedRecs] call EEM_fnc_swapPairs -> [[deletedIdx, createdIdx], ...]
    // Eden replaces the object when its class changes (the old id stops resolving), so a
    // swap reads as a delete plus a create. A pair has the same category, both objects or
    // logics (or both markers), positions within 0.5 m, and two different non-empty classes.
    // Each record is used once.
    params ["_cRecs", "_dRecs"];
    private _out = [];
    private _used = [];
    {
        private _ci = _forEachIndex;
        private _c = _x;
        private _cd = _c select 2;
        private _ck = "";
        if ((count _c) >= 5) then { _ck = [(_c select 4)] call EEM_fnc_kindAt; };
        // A marker (a string) whose icon changes may come back as a new marker at the same place
        // (fn_markerSetClass recreates it): same rule, so its uuid and undo history are kept.
        private _shapeOk = (((_ck == "Object") || {_ck == "Logic"}) && {(_c select 3) isEqualType objNull}) || {((_ck == "Marker") && {(_c select 3) isEqualType ""})};
        if (_shapeOk) then {
            private _di = -1;
            {
                private _dd = _x select 2;
                if ((_di < 0) && {!(_forEachIndex in _used)} && {((_x select 4) == (_c select 4))}) then {
                    if (((_dd select 2) isEqualType "") && {((_cd select 2) isEqualType "")} && {((_dd select 2) != "")} && {((_dd select 2) != (_cd select 2))}) then {
                        if (((_dd select 0) distance (_cd select 0)) < 0.5) then { _di = _forEachIndex; };
                        // A marker's name is unique and fn_markerSetClass gives the new marker the old
                        // name: same name = same marker, wherever its position reads. In run 4
                        // (11:28), AT158a saw the 0.5 m rule alone leave the recreate as delete + create.
                        if ((_di < 0) && {_ck == "Marker"} && {((_x select 3) isEqualType "")} && {((_x select 3) isEqualTo (_c select 3))}) then { _di = _forEachIndex; };
                    };
                };
            } forEach _dRecs;
            if (_di >= 0) then {
                _used pushBack _di;
                _out pushBack [_di, _ci];
            };
            // A marker with a deleted marker in the same window that was not paired: say why.
            if ((_di < 0) && {_ck == "Marker"}) then {
                {
                    if ((_x select 4) == (_c select 4)) then {
                        diag_log text format ["[EEM] swapPairs: marker %1 (%2 at %3) not paired with deleted %4 (%5 at %6), distance %7", _c select 3, _cd select 2, _cd select 0, _x select 3, (_x select 2) select 2, (_x select 2) select 0, ((_x select 2) select 0) distance (_cd select 0)];
                    };
                } forEach _dRecs;
            };
        };
    } forEach _cRecs;
    _out
