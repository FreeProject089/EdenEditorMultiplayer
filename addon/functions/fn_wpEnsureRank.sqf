    // Put a waypoint at the route rank the server decided.
    //   [uuid, rank] call EEM_fnc_wpEnsureRank  ->  bool (true = the route is as wanted, or nothing to do)
    // Eden's own reorder is the waypoint attribute "order" (Cfg3DEN >> Waypoint, tooltip
    // STR_3DEN_Waypoint_Attribute_Order_tooltip: "the waypoint will take position of the
    // selected one, pushing all other further down"). It keeps the uuid, attributes and links.
    // Its numbering (0- or 1-based) is not measured, so the value is taken from the waypoint
    // that holds the wanted rank now, then from the lowest value + rank, each read back.
    // The 0.6.0 run failed because the old delete+recreate path wrote every waypoint's old
    // "order" back as a generic attribute, which put the recreated waypoints first again;
    // "order" is no longer a generic attribute (fn_attrSpec, fn_genWrite).
    // Fallback when "order" cannot be read as numbers or does not reorder: delete the route
    // from the first wrong rank and recreate it in the wanted order (create appends). Rebuilt
    // waypoints keep uuid, class, position, x./a. attributes and non-Group links.
    // Capture is suspended and baselines re-read, so nothing is announced. A rank past the end
    // means last. Unregistered waypoints are adopted with a new uuid.
    // Runs inside the history block of the requesting op (applyDispatch), never inside applySingle.
    // On a read-back mismatch after both paths, EEM_wpRebuild is switched off so a wrong
    // assumption cannot rebuild routes on every op.
    params ["_uuid", "_want"];
    if (!(_want isEqualType 0)) exitWith {
        diag_log text format ["[EEM] wpEnsureRank SKIP uuid=%1 (rank is not a number)", _uuid];
        true
    };
    if (!(missionNamespace getVariable ["EEM_wpRebuild", true])) exitWith {
        diag_log text format ["[EEM] wpEnsureRank SKIP uuid=%1 (reorder switched off after a failed read-back)", _uuid];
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
    if (_r < 0) then { _r = 0; };
    if (_r == _cur) exitWith {
        if (missionNamespace getVariable ["EEM_debug", false]) then { diag_log text format ["[EEM] wpEnsureRank uuid=%1 already at %2", _uuid, _r]; };
        true
    };
    private _d = [];
    {
        if (_x != _uuid) then { _d pushBack _x; };
    } forEach _ids;
    _d = (_d select [0, _r]) + [_uuid] + (_d select [_r, 9999]);
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 1];
    // The route as uuids, read from the engine.
    private _readRoute = {
        params ["_g"];
        private _o = [];
        {
            _o pushBack (_x select 0);
        } forEach ([_g] call EEM_fnc_wpOrder);
        _o
    };

    // 1. The "order" attribute.
    private _ordVals = [];
    {
        private _e0 = [_x] call EEM_fnc_edenAny;
        _ordVals pushBack ([_e0, "order", "?"] call EEM_fnc_attrOr);
    } forEach _ids;
    private _numeric = ((count _ordVals) == _n);
    private _low = 1000000000;
    {
        if (!(_x isEqualType 0)) then { _numeric = false; };
        if ((_x isEqualType 0) && {_x < _low}) then { _low = _x; };
    } forEach _ordVals;
    diag_log text format ["[EEM] wpEnsureRank uuid=%1 group=%2 want=%3 from=%4 route=%5 order values=%6 (measured)", _uuid, _gUuid, _r, _cur, _ids, _ordVals];
    private _good = false;
    private _via = "none";
    private _tried = [];
    if (_numeric && {(missionNamespace getVariable ["EEM_wpOrderAttr", true])}) then {
        private _cands = [(_ordVals select _r), (_low + _r), (_low + _r + 1), (_low + _r - 1)];
        {
            private _v = _x;
            if ((!_good) && {(_v >= 0)} && {!(_v in _tried)}) then {
                _tried pushBack _v;
                // Re-resolved every time: a waypoint is a [group, index] pair and a failed
                // try may have moved it, so an old pair could name another waypoint.
                private _wNow = [_uuid] call EEM_fnc_edenAny;
                if ([_wNow] call EEM_fnc_entAlive) then {
                    _wNow set3DENAttribute ["order", _v];
                    private _got = [_grp] call _readRoute;
                    if (_got isEqualTo _d) then {
                        _good = true;
                        _via = format ["order=%1", _v];
                    } else {
                        diag_log text format ["[EEM] wpEnsureRank uuid=%1 order=%2 gave %3 (wanted %4)", _uuid, _v, _got, _d];
                    };
                };
            };
        } forEach _cands;
        if (!_good) then {
            diag_log text format ["[EEM] wpEnsureRank uuid=%1 the order attribute did not reorder (tried %2), falling back to a rebuild", _uuid, _tried];
        };
    } else {
        diag_log text format ["[EEM] wpEnsureRank uuid=%1 order values are not all numbers, rebuild path", _uuid];
    };

    // 2. Fallback: delete from the first wrong rank, recreate in the wanted order.
    private _built = 0;
    private _nRedo = 0;
    private _nLinks = 0;
    if (!_good) then {
        private _now = [_grp] call _readRoute;
        private _q = 0;
        while { (_q < (count _d)) && {(_q < (count _now))} && {((_now select _q) isEqualTo (_d select _q))} } do { _q = _q + 1; };
        private _redo = _d select [_q, 9999];
        _nRedo = count _redo;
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
        _nLinks = count _links;
        private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
        missionNamespace setVariable ["EEM_baseline", _base];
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
        {
            private _fe = [(_x select 1)] call EEM_fnc_edenAny;
            private _te = [(_x select 2)] call EEM_fnc_edenAny;
            if (([_fe] call EEM_fnc_entAlive) && {([_te] call EEM_fnc_entAlive)}) then {
                add3DENConnection [(_x select 0), [_fe], _te];
            } else {
                diag_log text format ["[EEM] wpEnsureRank: link %1 %2 -> %3 not restored (an endpoint is gone)", (_x select 0), (_x select 1), (_x select 2)];
            };
        } forEach _links;
        private _got2 = [_grp] call _readRoute;
        _good = (_got2 isEqualTo _d);
        if (_good) then { _via = format ["rebuild from rank %1", _q]; };
    };

    // Baselines of the whole route (ids are kept by "order", new for rebuilt waypoints). An
    // adopted waypoint gets none: the next capture announces it as a create with its rank.
    {
        if (!(_x in _adopted)) then { [_x, "Waypoint"] call EEM_fnc_baselineSet; };
    } forEach _d;
    private _after = [_grp] call _readRoute;
    diag_log text format ["[EEM] wpEnsureRank uuid=%1 group=%2 want=%3 from=%4 via=%5 rebuilt=%6/%7 links=%8 ok=%9", _uuid, _gUuid, _r, _cur, _via, _built, _nRedo, _nLinks, _good];
    if (!_good) then {
        diag_log text format ["[EEM] wpEnsureRank READ-BACK MISMATCH wanted=%1 got=%2: reorder switched off for this session", _d, _after];
        missionNamespace setVariable ["EEM_wpRebuild", false];
    };
    // Adopt the new order so the reorder detector does not report it as a local edit.
    ["sync"] call EEM_fnc_wpOrderOps;
    _good
