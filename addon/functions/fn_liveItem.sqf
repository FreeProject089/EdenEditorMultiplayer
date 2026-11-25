    // Position and box of the ghost of one streamed object.
    //   [uuid, pos, rot, meta] call EEM_fnc_liveItem  ->  [posAGL, corners, realPos]
    //       meta     per-ghost cache: uuid -> [realPos or [], bounding box [lo, hi] or []]
    //       corners  8 AGL points, x-major then y then z (the order EEM_boxEdges assumes), or []
    //       realPos  where the local entity is, for the line to the ghost, or []
    // Runs per live.state frame (<= 10 Hz), not per draw frame. The local entity is
    // only read: a live frame never moves it, only the committed op does.
    params [["_uuid", "", [""]], ["_pos", [], [[]]], ["_rot", [], [[]]], ["_meta", createHashMap, [createHashMap]]];
    if ((count _pos) != 3) exitWith { [] };
    private _m = _meta getOrDefault [_uuid, nil];
    if (isNil "_m") then {
        _m = [[], []];
        private _ent = [_uuid] call EEM_fnc_edenOfUuid;
        if ((!isNull _ent) && {_ent isEqualType objNull}) then {
            private _cls = typeOf _ent;
            private _cache = missionNamespace getVariable ["EEM_bbCache", createHashMap];
            missionNamespace setVariable ["EEM_bbCache", _cache];
            private _bb = _cache getOrDefault [_cls, nil];
            if (isNil "_bb") then {
                private _raw = boundingBoxReal _ent;
                _bb = [_raw select 0, _raw select 1];
                _cache set [_cls, _bb];
            };
            _m = [(getPosATL _ent), _bb];
        };
        _meta set [_uuid, _m];
    };
    private _bbx = _m select 1;
    private _corners = [];
    if ((count _bbx) == 2) then {
        private _yaw = 0;
        if ((count _rot) == 3) then { _yaw = _rot select 2; };
        private _c = cos _yaw;
        private _s = sin _yaw;
        private _lo = _bbx select 0;
        private _hi = _bbx select 1;
        for "_xi" from 0 to 1 do {
            for "_yi" from 0 to 1 do {
                for "_zi" from 0 to 1 do {
                    private _mx = _lo select 0;
                    if (_xi == 1) then { _mx = _hi select 0; };
                    private _my = _lo select 1;
                    if (_yi == 1) then { _my = _hi select 1; };
                    private _mz = _lo select 2;
                    if (_zi == 1) then { _mz = _hi select 2; };
                    _corners pushBack [(_pos select 0) + (_mx * _c) + (_my * _s), (_pos select 1) - (_mx * _s) + (_my * _c), (_pos select 2) + _mz];
                };
            };
        };
    };
    [_pos, _corners, (_m select 0)]
