    // Put entities back where the shared mission says after the ground under them changed.
    //   [cells, gridSize] call EEM_fnc_reground    ->  how many were queued. cells: HashMap [gx, gy] -> any,
    //                                                  the terrain grid points about to change. Called
    //                                                  BEFORE the change, while positions still read true
    //   ["tick"] call EEM_fnc_reground             ->  one slice (frame pump), true when it worked
    //   ["slice"]                                      the work itself, inside collect3DENHistory
    // A position is relative to the ground, and the engine does not follow a new terrain height the
    // same way for every kind: after a Deformer import, objects were left under the hill, and the next
    // capture sent those wrong positions to everyone. The queue holds the position each entity must
    // have; the capture and the verify wait until it is empty (fn_captureTick, fn_syncWatch).
    params [["_a", "", ["", createHashMap]], ["_gs", 0, [0]]];
    private _q = missionNamespace getVariable ["EEM_regroundQueue", []];
    if (_a isEqualType createHashMap) exitWith {
        if ((_gs <= 0) || {(count _a) == 0}) exitWith { ["info", "terrain", "nothing to re-place", ["cells", count _a, "grid", _gs]] call EEM_fnc_log; 0 };
        private _done = createHashMap;
        { _done set [_x select 0, true]; } forEach _q;
        private _n0 = count _q;
        {
            private _uuid = _y select 0;
            private _dump = _y select 2;
            private _ent = _y select 3;
            private _k = [_y select 4] call EEM_fnc_kindAt;
            if ((_k != "Group") && {!(_uuid in _done)} && {(_dump isEqualType [])} && {[_ent] call EEM_fnc_entAlive}) then {
                private _base = _dump select 0;
                private _live = [_ent, "position", _base] call EEM_fnc_attrOr;
                if ((_live isEqualType []) && {(count _live) == 2}) then { _live = _live + [0]; };
                if (!((_live isEqualType []) && {(count _live) == 3})) then { _live = _base; };
                private _gx = (_live select 0) / _gs;
                private _gy = (_live select 1) / _gs;
                private _hit = ([floor _gx, floor _gy] in _a) || {[floor _gx, ceil _gy] in _a} || {[ceil _gx, floor _gy] in _a} || {[ceil _gx, ceil _gy] in _a};
                // Moved here and not sent yet: this player's position wins, and still goes out after.
                private _own = (_live vectorDistance _base) > 0.001;
                if (_hit) then { _q pushBack [_uuid, [_base, _live] select _own, _base, _own]; };
            };
        } forEach (missionNamespace getVariable ["EEM_baseline", createHashMap]);
        missionNamespace setVariable ["EEM_regroundQueue", _q];
        private _added = (count _q) - _n0;
        ["info", "terrain", "to re-place", ["cells", count _a, "entities", _added]] call EEM_fnc_log;
        _added
    };
    // Every frame: an empty queue or an apply in progress is normal and says nothing.
    if ((count _q) == 0) exitWith { false };
    if (_a == "tick") exitWith {
        if (canSuspend || {call EEM_fnc_applyBusy}) exitWith { false };
        // One undo step per slice, like a remote op; no shared local (see fn_applySingle on deferral).
        collect3DENHistory { ["slice"] call EEM_fnc_reground; };
        missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
        true
    };
    if (_a != "slice") exitWith { diag_log text format ["[EEM] reground: unknown mode %1, nothing done", _a]; false };
    private _t0 = diag_tickTime;
    private _sel = [];
    if ((missionNamespace getVariable ["EEM_mouseDown", false]) isEqualTo true) then { _sel = (call EEM_fnc_selectedAll) apply { get3DENEntityID _x }; };
    private _later = [];
    private _put = 0;
    private _skip = 0;
    private _bl = missionNamespace getVariable ["EEM_baseline", createHashMap];
    while { ((count _q) > 0) && {((_put + _skip + (count _later)) == 0) || {(diag_tickTime - _t0) < 0.004}} } do {
        private _it = _q deleteAt 0;
        _it params ["_uuid", "_want", "_base", "_own"];
        private _ent = [_uuid] call EEM_fnc_edenAny;
        private _ok = [_ent] call EEM_fnc_entAlive;
        private _rec = [];
        if (_ok) then { _rec = _bl getOrDefault [str (get3DENEntityID _ent), []]; };
        // Deleted, or given another position by the session or this player meanwhile: that one stands.
        if (_ok) then { _ok = ((count _rec) >= 3) && {((_rec select 2) select 0) isEqualTo _base}; };
        if (_ok) then {
            private _live = [_ent, "position", _want] call EEM_fnc_attrOr;
            _ok = (_live isEqualType []) && {(count _live) >= 2} && {(_live distance2D _want) < 0.01};
        };
        // A seated unit goes with its vehicle.
        if (_ok && {_ent isEqualType objNull}) then { _ok = (vehicle _ent) isEqualTo _ent; };
        if (_ok && {(get3DENEntityID _ent) in _sel}) then { _later pushBack _it; } else {
            if (_ok) then {
                // Eden ignores a write of the value it already holds, and here that value can be right
                // while the object is not: a small step away first makes the second write count.
                [_ent, "position", _want vectorAdd [0, 0, 0.01]] call EEM_fnc_setAttrAny;
                [_ent, "position", _want] call EEM_fnc_setAttrAny;
                private _rot = (_rec select 2) select 1;
                private _lr = [_ent, "rotation", _rot] call EEM_fnc_attrOr;
                if (_lr isEqualType 0) then { _lr = [0, 0, _lr]; };
                if ((!(_ent isEqualType [])) && {!([_lr, _rot] call EEM_fnc_valEq)}) then { [_ent, "rotation", _rot] call EEM_fnc_setAttrAny; };
                ["entity", _uuid, _ent] call EEM_fnc_compatRefresh;
                if (!_own) then { [_uuid] call EEM_fnc_baselineSet; };
                _put = _put + 1;
            } else { _skip = _skip + 1; };
        };
    };
    _q append _later;
    missionNamespace setVariable ["EEM_regroundQueue", _q];
    private _tot = missionNamespace getVariable ["EEM_regroundTotals", [0, 0]];
    _tot = [(_tot select 0) + _put, (_tot select 1) + _skip];
    if ((count _q) == 0) then {
        ["info", "terrain", "re-placed", ["entities", _tot select 0, "left alone", _tot select 1]] call EEM_fnc_log;
        _tot = [0, 0];
        // An edit made while the capture waited is sent now.
        missionNamespace setVariable ["EEM_captureTimer", diag_tickTime];
    };
    missionNamespace setVariable ["EEM_regroundTotals", _tot];
    true
