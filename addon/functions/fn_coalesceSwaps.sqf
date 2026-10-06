    // Turn "delete old id + create new id at the same place with another class"
    // (what a local class swap looks like after Eden replaced the object) into ONE
    // entity.type op for the EXISTING uuid, which is moved onto the new Eden id.
    // Mutates _ops, _now and _base in place; returns the number of swaps merged.
    //   [ops, now, base, createdKeys, deletedRecs] call EEM_fnc_coalesceSwaps
    params ["_ops", "_now", "_base", "_cKeys", "_dRecs"];
    private _n = 0;
    if (((count _cKeys) == 0) || {((count _dRecs) == 0)}) exitWith { _n };
    private _cRecs = [];
    { _cRecs pushBack (_now get _x); } forEach _cKeys;
    private _pairs = [_cRecs, _dRecs] call EEM_fnc_swapPairs;
    {
        private _d = _dRecs select (_x select 0);
        private _cKey = _cKeys select (_x select 1);
        private _c = _cRecs select (_x select 1);
        private _oldU = _d select 0;
        private _newU = _c select 0;
        for "_i" from ((count _ops) - 1) to 0 step -1 do {
            private _o = _ops select _i;
            private _oe = _o getOrDefault ["entityId", ""];
            private _ot = _o getOrDefault ["type", ""];
            if (((_oe == _oldU) && {_ot == "entity.delete"}) || {((_oe == _newU) && {_ot == "entity.create"})}) then { _ops deleteAt _i; };
        };
        [_oldU] call EEM_fnc_forgetEntity;
        [_newU] call EEM_fnc_forgetEntity;
        [_oldU, (get3DENEntityID (_c select 3))] call EEM_fnc_registerEntity;
        private _nr = [_oldU, (_c select 1), (_c select 2), (_c select 3), (_c select 4)];
        _now set [_cKey, _nr];
        _base set [_cKey, _nr];
        _ops append (["swap", _d, _nr] call EEM_fnc_makeUpdateOps);
        _n = _n + 1;
        diag_log text format ["[EEM] captureDiff: class swap %1 -> %2 coalesced into one entity.type for uuid=%3 (new Eden id %4)", (_d select 2) select 2, (_c select 2) select 2, _oldU, get3DENEntityID (_c select 3)];
    } forEach _pairs;
    _n
