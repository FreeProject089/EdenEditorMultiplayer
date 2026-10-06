    params ["_uuid"];
    // O(1): the baseline is keyed by str edenId and the identity map gives the
    // edenId for a uuid. The old version scanned the whole baseline per call and
    // stateDigest called it once per entity (O(N^2) on the frame thread). The scan
    // survives only as a fallback for a uuid the identity map no longer knows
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
            // HashMap forEach: _x = key (edenId string), _y = value (rec array).
            private _rec = _y;
            if ((_rec isEqualType []) && {(count _rec) >= 5} && {((_rec select 0) == _uuid)}) exitWith {
                _found = [_rec select 2, _rec select 4];
            };
        } forEach _base;
    };
    // A parked (missing-content) entity has no Eden entity and no baseline record,
    // but the server folds it and stateDigest must too, or every verify would
    // report a desync for a client that is merely missing a mod. Same shape as
    // the baseline dump: [pos, rot, class, name, description, init], [] = absent.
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
