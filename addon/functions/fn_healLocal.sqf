    // This client's per-entity digests: uuid -> djb2 hex of the entity line.
    //
    //   call EEM_fnc_healLocal   ->  HashMap
    //
    // The same entity set stateDigest walks (baseline + parked missing-content
    // entities), so "present here" means the same thing in both.
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _uuids = [];
    {
        private _rec = _y;
        if ((_rec isEqualType []) && {(count _rec) >= 1}) then {
            private _u = _rec select 0;
            if ((_u isEqualType "") && {_u != ""}) then {
                if (!(_u in _uuids)) then { _uuids pushBack _u; };
            };
        };
    } forEach _base;
    {
        if (!(_x in _uuids)) then { _uuids pushBack _x; };
    } forEach (keys (missionNamespace getVariable ["EEM_missing", createHashMap]));
    private _out = createHashMap;
    private _ln = "";
    {
        _ln = [_x] call EEM_fnc_healLine;
        if (_ln != "") then { _out set [_x, ([_ln] call EEM_fnc_djb2hex)]; };
    } forEach _uuids;
    _out
