    // Put a waypoint at the route rank the server decided.
    //   [uuid, rank] call EEM_fnc_wpEnsureRank  ->  bool (true = the route is as wanted, or nothing to do)
    // Eden can only append a waypoint to its route, so the tail is deleted and recreated in the
    // wanted order: when moving earlier (a fresh insert) the waypoint stays and what must follow
    // it is rebuilt; when moving later, it is rebuilt along with everything after it.
    // Rebuilt waypoints keep their uuid, class, position, x./a. attributes and non-Group links;
    // capture is suspended and baselines re-read, so nothing is announced. A rank past the end
    // means last. Unregistered waypoints are adopted with a new uuid.
    // Runs inside the history block of the requesting op (applyDispatch), never inside applySingle.
    // The order is read back afterwards; on a mismatch EEM_wpRebuild is switched off so a wrong
    // assumption about Eden's ordering cannot rebuild routes on every op.
    // Unmeasured in the engine: waypoint delete/recreate and the [group, index] order.
    params ["_uuid", "_want"];
    if (!(_want isEqualType 0)) exitWith {
        diag_log text format ["[EEM] wpEnsureRank SKIP uuid=%1 (rank is not a number)", _uuid];
        true
    };
    if (!(missionNamespace getVariable ["EEM_wpRebuild", true])) exitWith {
        diag_log text format ["[EEM] wpEnsureRank SKIP uuid=%1 (rebuild switched off after a failed read-back)", _uuid];
        false
    };
    private _wp = [_uuid] call EEM_fnc_edenAny;
    if (!([_wp] call EEM_fnc_entAlive) || {!(_wp isEqualType [])}) exitWith {
        diag_log text format ["[EEM] wpEnsureRank SKIP uuid=%1 (waypoint unresolved)", _uuid];
        false
    };
    private _grp = _wp select 0;
    private _gUuid = [(get3DENEntityID _grp)] call EEM_fnc_uuidOfEden;
    private _order = [_grp] call EEM_fnc_wpOrder;
    private _ids = [];
    private _adopted = createHashMap;
    {
        private _u0 = _x select 0;
        if (_u0 == "") then {
            _u0 = call EEM_fnc_newUuid;
            _adopted set [_u0, true];
            [_u0, (_x select 1)] call EEM_fnc_registerEntity;
            diag_log text format ["[EEM] wpEnsureRank: unregistered waypoint %1 adopted as %2", (_x select 1), _u0];
        };
        _ids pushBack _u0;
    } forEach _order;
    private _cur = _ids find _uuid;
    if (_cur < 0) exitWith {
        diag_log text format ["[EEM] wpEnsureRank SKIP uuid=%1 (not in the route of its group)", _uuid];
        false
    };
    private _n = count _ids;
    private _r = _want min (_n - 1);
    if (_r == _cur) exitWith {
        if (missionNamespace getVariable ["EEM_debug", false]) then { diag_log text format ["[EEM] wpEnsureRank uuid=%1 already at %2", _uuid, _r]; };
        true
    };
    private _d = [];
    {
        if (_x != _uuid) then { _d pushBack _x; };
    } forEach _ids;
    _d = (_d select [0, _r]) + [_uuid] + (_d select [_r, 9999]);
    private _q = _cur;
    if (_r < _cur) then { _q = _r + 1; };
    private _redo = _d select [_q, 9999];
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 1];
    // Read every waypoint to rebuild before anything is deleted.
    private _recs = [];
    private _redoSet = createHashMap;
    {
        private _u1 = _x;
        _redoSet set [_u1, true];
        private _e1 = [_u1] call EEM_fnc_edenAny;
        private _oldId = get3DENEntityID _e1;
        private _cls = [_e1, "itemClass", "Move"] call EEM_fnc_attrOr;
        private _ps = [_e1, "position", [0, 0, 0]] call EEM_fnc_attrOr;
        private _ext = [_e1, "Waypoint"] call EEM_fnc_extRead;
        private _gen = [_e1, "Waypoint", _cls] call EEM_fnc_genRead;
        _recs pushBack [_u1, _cls, _ps, _ext, _gen, _oldId];
    } forEach _redo;
    // Non-Group links in both directions: an inbound link is not in the waypoint's own
    // get3DENConnections list.
    private _links = [];
    {
        private _t = _y;
        if ((_t select 0) != "Group") then {
            if (((_t select 1) in _redoSet) || {((_t select 2) in _redoSet)}) then { _links pushBack _t; };
        };
    } forEach (call EEM_fnc_connKeys);
    // Delete, then recreate in the wanted order.
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    missionNamespace setVariable ["EEM_baseline", _base];
    private _built = 0;
    {
        private _oid = _x select 5;
        private _ed = get3DENEntity _oid;
        if (!isNil "_ed") then { delete3DENEntities [_ed]; };
        _base deleteAt (str _oid);
    } forEach _recs;
    {
        private _u2 = _x select 0;
        private _w2 = [_grp, (_x select 1), (_x select 2)] call EEM_fnc_createWaypoint;
        if ([_w2] call EEM_fnc_entAlive) then {
            [_u2] call EEM_fnc_forgetEntity;
            [_u2, (get3DENEntityID _w2)] call EEM_fnc_registerEntity;
            {
                [_w2, "Waypoint", (_x select 0), (_x select 1)] call EEM_fnc_extWrite;
            } forEach (_x select 3);
            {
                [_u2, _w2, "Waypoint", _x, _y] call EEM_fnc_genWrite;
            } forEach (_x select 4);
            _built = _built + 1;
        } else {
            diag_log text format ["[EEM] wpEnsureRank: could not recreate waypoint %1 (the group %2 route is now short of it)", _u2, _gUuid];
        };
    } forEach _recs;
    // Links, once every endpoint exists again.
    {
        private _fe = [(_x select 1)] call EEM_fnc_edenAny;
        private _te = [(_x select 2)] call EEM_fnc_edenAny;
        if (([_fe] call EEM_fnc_entAlive) && {([_te] call EEM_fnc_entAlive)}) then {
            add3DENConnection [(_x select 0), [_fe], _te];
        } else {
            diag_log text format ["[EEM] wpEnsureRank: link %1 %2 -> %3 not restored (an endpoint is gone)", (_x select 0), (_x select 1), (_x select 2)];
        };
    } forEach _links;
    // Baselines of what was rebuilt. An adopted waypoint gets none: the next capture announces
    // it as a create with its rank.
    {
        if (!((_x select 0) in _adopted)) then { [(_x select 0), "Waypoint"] call EEM_fnc_baselineSet; };
    } forEach _recs;
    private _after = [];
    {
        _after pushBack (_x select 0);
    } forEach ([_grp] call EEM_fnc_wpOrder);
    private _good = (_after isEqualTo _d);
    diag_log text format ["[EEM] wpEnsureRank uuid=%1 group=%2 want=%3 from=%4 rebuilt=%5/%6 links=%7 ok=%8", _uuid, _gUuid, _r, _cur, _built, count _recs, count _links, _good];
    if (!_good) then {
        diag_log text format ["[EEM] wpEnsureRank READ-BACK MISMATCH wanted=%1 got=%2: rebuilding switched off for this session", _d, _after];
        missionNamespace setVariable ["EEM_wpRebuild", false];
    };
    // Adopt the new order so the reorder detector does not report it as a local edit.
    ["sync"] call EEM_fnc_wpOrderOps;
    _good
