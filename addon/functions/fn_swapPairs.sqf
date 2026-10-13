    // Which (deleted, created) record pairs are ONE class swap? Eden replaces the
    // object when its class changes (AT52, 2026-10-06: the old id stops resolving),
    // so a local swap reads as a delete of the old id plus a create of a new one.
    // A pair is: same category, both objects (or logics), same position (< 0.5 m),
    // both classes non-empty strings and different. Each record is used once.
    //   [createdRecs, deletedRecs] call EEM_fnc_swapPairs -> [[deletedIdx, createdIdx], ...]
    params ["_cRecs", "_dRecs"];
    private _out = [];
    private _used = [];
    {
        private _ci = _forEachIndex;
        private _c = _x;
        private _cd = _c select 2;
        private _ck = "";
        if ((count _c) >= 5) then { _ck = [(_c select 4)] call EEM_fnc_kindAt; };
        if (((_ck == "Object") || {_ck == "Logic"}) && {(_c select 3) isEqualType objNull}) then {
            private _di = -1;
            {
                private _dd = _x select 2;
                if ((_di < 0) && {!(_forEachIndex in _used)} && {((_x select 4) == (_c select 4))}) then {
                    if (((_dd select 2) isEqualType "") && {((_cd select 2) isEqualType "")} && {((_dd select 2) != "")} && {((_dd select 2) != (_cd select 2))}) then {
                        if (((_dd select 0) distance (_cd select 0)) < 0.5) then { _di = _forEachIndex; };
                    };
                };
            } forEach _dRecs;
            if (_di >= 0) then {
                _used pushBack _di;
                _out pushBack [_di, _ci];
            };
        };
    } forEach _cRecs;
    _out
