    // The baseline dump of one uuid, as stateDigest folds it.
    //   [uuid] call EEM_fnc_dumpOfUuid  ->  [dump, kindIndex], or [] when unknown
    params ["_uuid"];
    // Direct lookup through the identity map; stateDigest calls this per entity, so
    // the full scan below is only a fallback for a uuid the map has forgotten
    // (an entity deleted by undo, asked about by redo).
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _found = [];
    private _edenId = _u2e getOrDefault [_uuid, nil];
    if (!isNil "_edenId") then {
        private _r = _base getOrDefault [str _edenId, nil];
        if (!isNil "_r") then {
            if ((_r isEqualType []) && {(count _r) >= 5} && {((_r select 0) == _uuid)}) then {
                _found = [_r select 2, _r select 4];
            };
        };
    };
    if ((count _found) == 0) then {
        {
            private _rec = _y;
            if ((_rec isEqualType []) && {(count _rec) >= 5} && {((_rec select 0) == _uuid)}) exitWith {
                _found = [_rec select 2, _rec select 4];
            };
        } forEach _base;
    };
    // A parked (missing-content) entity has no baseline record, but the server folds
    // it, so stateDigest must too or a missing mod would read as a desync.
    // Same shape as the baseline dump: [pos, rot, class, name, description, init].
    if ((count _found) == 0) then {
        private _miss = missionNamespace getVariable ["EEM_missing", createHashMap];
        private _mrec = _miss getOrDefault [_uuid, nil];
        if (!isNil "_mrec") then {
            private _mat = _mrec getOrDefault ["attrs", createHashMap];
            private _mci = (missionNamespace getVariable ["EEM_kindsList", ["Object", "Group", "Trigger", "Logic", "Waypoint", "Marker", "Layer"]]) find (_mrec getOrDefault ["kind", "Object"]);
            if (_mci < 0) then { _mci = 0; };
            _found = [[_mrec getOrDefault ["position", [0, 0, 0]], _mrec getOrDefault ["rotation", [0, 0, 0]], _mrec getOrDefault ["class", ""], _mat getOrDefault ["name", []], _mat getOrDefault ["description", []], _mat getOrDefault ["init", []]], _mci];
        };
    };
    _found
