    // This client's per-entity digests: uuid -> djb2 hex of the entity line.
    //   call EEM_fnc_healLocal   ->  HashMap
    // Walks the same set as stateDigest (baseline + parked missing-content entities + wanted groups).
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    // Deduped through a HashMap, as in stateDigest: `in` on an array was quadratic.
    private _seenU = createHashMap;
    {
        private _rec = _y;
        if ((_rec isEqualType []) && {(count _rec) >= 1}) then {
            private _u = _rec select 0;
            if ((_u isEqualType "") && {_u != ""}) then { _seenU set [_u, true]; };
        };
    } forEach _base;
    {
        if ((_x isEqualType "") && {_x != ""}) then { _seenU set [_x, true]; };
    } forEach (keys (missionNamespace getVariable ["EEM_missing", createHashMap]));
    { _seenU set [_x, true]; } forEach (keys (missionNamespace getVariable ["EEM_groupWants", createHashMap]));
    private _uuids = keys _seenU;
    private _out = createHashMap;
    private _ln = "";
    {
        _ln = [_x] call EEM_fnc_healLine;
        if (_ln != "") then { _out set [_x, ([_ln] call EEM_fnc_djb2hex)]; };
    } forEach _uuids;
    _out
