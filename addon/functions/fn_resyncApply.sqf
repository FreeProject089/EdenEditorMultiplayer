    // RESYNC, step 2: diff the server state against this Eden BY UUID and queue the work.
    //
    //   [msg] call EEM_fnc_resyncApply          UNSCHEDULED (called by drainInbox)
    //
    // msg = sync.full.state {revision, state:{entities, connections}}. Nothing is
    // applied here: the work is queued in EEM_resyncQueue as [type, uuid, payload] and
    // fn_resyncStep applies it in time-sliced pieces through applySingle (the path a
    // remote op takes: one history step each, capture suspended, baseline refreshed per
    // entity, nothing echoed). Order: creates (objects, markers, groups, waypoints),
    // patches, connections, deletes - so a structure exists before it is linked and a
    // delete never removes something a link still needs.
    //
    //   create   the server has it, this Eden does not (a parked class stays parked and the
    //            missing mod is named, exactly like a remote create)
    //   patch    position/rotation, name, description, init, x.* and a.* attributes that
    //            differ (numbers within a tolerance). Only what the server HAS is written.
    //   link     a connection the server has and this Eden lacks, or the reverse when the
    //            server knows both ends
    //   delete   a local entity the server does not have. Never a group (an emptied group
    //            vanishes by itself) and never an entity this client touched in the last 6 s
    //            (its create may still be in flight).
    // The watermark moves to the state revision, so the ops the state already contains
    // are dropped as stale when they arrive.
    params [["_m", createHashMap, [createHashMap]]];
    private _state = _m getOrDefault ["state", nil];
    private _rev = _m getOrDefault ["revision", 0];
    if (isNil "_state") exitWith { diag_log "[EEM] resync: the state has no body, nothing done"; false };
    if (!(_state isEqualType createHashMap)) exitWith { diag_log "[EEM] resync: the state is not a map, nothing done"; false };
    private _ents = _state getOrDefault ["entities", createHashMap];
    if (!(_ents isEqualType createHashMap)) then { _ents = createHashMap; };
    private _conns = _state getOrDefault ["connections", []];
    if (!(_conns isEqualType [])) then { _conns = []; };
    private _allow = missionNamespace getVariable ["EEM_allowInit", false];
    // Buckets by phase: 0 object creates, 1 markers, 2 groups, 3 waypoints, 4 patches,
    // 5 connections, 6 deletes.
    private _b = [[], [], [], [], [], [], []];
    private _alive = createHashMap;
    private _wps = [];
    private _nCreate = 0;
    private _nPatch = 0;
    private _nLink = 0;
    private _nDel = 0;
    {
        private _uuid = _x;
        private _rec = _y;
        if ((_rec isEqualType createHashMap) && {!((_rec getOrDefault ["deleted", false]) isEqualTo true)}) then {
            private _cls = _rec getOrDefault ["class", ""];
            if ((_cls isEqualType "") && {(_cls != "")}) then {
                _alive set [_uuid, true];
                private _kind = _rec getOrDefault ["kind", "Object"];
                private _attrs = _rec getOrDefault ["attrs", createHashMap];
                if (!(_attrs isEqualType createHashMap)) then { _attrs = createHashMap; };
                private _ent = [_uuid] call EEM_fnc_edenAny;
                if (!([_ent] call EEM_fnc_entAlive)) then {
                    private _pl = createHashMap;
                    _pl set ["kind", _kind];
                    _pl set ["class", _cls];
                    _pl set ["position", _rec getOrDefault ["position", [0, 0, 0]]];
                    _pl set ["rotation", _rec getOrDefault ["rotation", [0, 0, 0]]];
                    _pl set ["attrs", _attrs];
                    private _modn = _rec getOrDefault ["mod", ""];
                    if ((_modn isEqualType "") && {(_modn != "")}) then { _pl set ["mod", _modn]; };
                    private _grp = _rec getOrDefault ["group", ""];
                    if ((_grp isEqualType "") && {(_grp != "")}) then { _pl set ["group", _grp]; };
                    private _bi = 0;
                    if (_kind == "Marker") then { _bi = 1; };
                    if (_kind == "Group") then { _bi = 2; };
                    if (_kind == "Waypoint") then { _bi = 3; };
                    if (_kind == "Waypoint") then {
                        // Route order (0.4.5): the server keeps a dense rank per group; sorted below.
                        private _wi = _rec getOrDefault ["wpIndex", 9999];
                        if (!(_wi isEqualType 0)) then { _wi = 9999; };
                        _wps pushBack [_wi, _nCreate, ["entity.create", _uuid, _pl]];
                    } else {
                        (_b select _bi) pushBack ["entity.create", _uuid, _pl];
                    };
                    _nCreate = _nCreate + 1;
                } else {
                    // Present: transform, then each attribute that differs.
                    private _patched = false;
                    private _spos = _rec getOrDefault ["position", []];
                    private _srot = _rec getOrDefault ["rotation", []];
                    if ((_kind != "Group") && {(_spos isEqualType [])} && {((count _spos) == 3)}) then {
                        private _lpos = [_ent, "position", []] call EEM_fnc_attrOr;
                        private _lrot = [_ent, "rotation", []] call EEM_fnc_attrOr;
                        private _dp = true;
                        if ((_lpos isEqualType []) && {((count _lpos) == 3)}) then {
                            _dp = ((abs ((_lpos select 0) - (_spos select 0))) > 0.05) || {((abs ((_lpos select 1) - (_spos select 1))) > 0.05)} || {((abs ((_lpos select 2) - (_spos select 2))) > 0.05)};
                        };
                        if (_dp) then {
                            private _tp = createHashMap;
                            _tp set ["position", _spos];
                            if ((_srot isEqualType []) && {((count _srot) == 3)}) then { _tp set ["rotation", _srot]; };
                            (_b select 4) pushBack ["entity.transform", _uuid, _tp];
                            _patched = true;
                        } else {
                            if ((_srot isEqualType []) && {((count _srot) == 3)} && {(_lrot isEqualType [])} && {((count _lrot) == 3)}) then {
                                if (!([_lrot, _srot] call EEM_fnc_valEq)) then {
                                    private _tr = createHashMap;
                                    _tr set ["position", _spos];
                                    _tr set ["rotation", _srot];
                                    (_b select 4) pushBack ["entity.transform", _uuid, _tr];
                                    _patched = true;
                                };
                            };
                        };
                    };
                    private _lext = createHashMap;
                    private _lgen = createHashMap;
                    private _needExt = false;
                    private _needGen = false;
                    {
                        if ((_x select [0, 2]) == "x.") then { _needExt = true; };
                        if ((_x select [0, 2]) == "a.") then { _needGen = true; };
                    } forEach (keys _attrs);
                    if (_needExt) then { _lext = createHashMapFromArray ([_ent, _kind] call EEM_fnc_extRead); };
                    if (_needGen) then { _lgen = [_ent, _kind, _cls] call EEM_fnc_genRead; };
                    {
                        private _k = _x;
                        private _sv = _y;
                        private _lv = [];
                        private _have = false;
                        private _skip = false;
                        if ((_k select [0, 2]) == "x.") then {
                            private _got = _lext getOrDefault [(_k select [2]), nil];
                            if (!isNil "_got") then { _lv = _got; _have = true; };
                        } else {
                            if ((_k select [0, 2]) == "a.") then {
                                private _got2 = _lgen getOrDefault [(_k select [2]), nil];
                                if (!isNil "_got2") then { _lv = _got2; _have = true; };
                            } else {
                                if (_k in ["name", "description", "init"]) then {
                                    if ((_k == "init") && {!_allow}) then { _skip = true; };
                                    if (!_skip) then {
                                        _lv = [_ent, _k, []] call EEM_fnc_attrOr;
                                        _have = (_lv isEqualType "");
                                    };
                                } else {
                                    _skip = true;
                                };
                            };
                        };
                        if (!_skip) then {
                            private _same = false;
                            if (_have) then { _same = [_lv, _sv] call EEM_fnc_valEq; };
                            if (!_same) then {
                                (_b select 4) pushBack ["entity.attribute", _uuid, createHashMapFromArray [["key", _k], ["value", _sv]]];
                                _patched = true;
                            };
                        };
                    } forEach _attrs;
                    if (_patched) then {
                        _nPatch = _nPatch + 1;
                        // Re-read this entity next capture instead of trusting a stale baseline.
                        (missionNamespace getVariable ["EEM_genBase", createHashMap]) deleteAt _uuid;
                    };
                };
            };
        };
    } forEach _ents;

    // Waypoints go in route order (each carries a unique counter, so the sort never compares the entries).
    _wps sort true;
    {
        (_b select 3) pushBack (_x select 2);
    } forEach _wps;

    // Connections. The server list is [{connection, from, to}]; this Eden list is connKeys.
    private _srv = createHashMap;
    {
        if (_x isEqualType createHashMap) then {
            private _ct = _x getOrDefault ["connection", ""];
            private _cf = _x getOrDefault ["from", ""];
            private _cto = _x getOrDefault ["to", ""];
            if ((_ct isEqualType "") && {(_cf isEqualType "")} && {(_cto isEqualType "")} && {(_ct != "")}) then {
                private _kv = [_ct, _cf, _cto] call EEM_fnc_connKey;
                _srv set [(_kv select 0), [(_kv select 1), (_kv select 2), (_kv select 3)]];
            };
        };
    } forEach _conns;
    private _loc = call EEM_fnc_connKeys;
    {
        if (!(_x in _loc)) then {
            private _t3 = _y;
            (_b select 5) pushBack ["connection.add", "connection", createHashMapFromArray [["connection", (_t3 select 0)], ["from", (_t3 select 1)], ["to", (_t3 select 2)]]];
            _nLink = _nLink + 1;
        };
    } forEach _srv;
    {
        if (!(_x in _srv)) then {
            private _t4 = _y;
            if (((_t4 select 1) in _alive) && {((_t4 select 2) in _alive)}) then {
                (_b select 5) pushBack ["connection.remove", "connection", createHashMapFromArray [["connection", (_t4 select 0)], ["from", (_t4 select 1)], ["to", (_t4 select 2)]]];
                _nLink = _nLink + 1;
            };
        };
    } forEach _loc;

    // Deletes: local entities the server does not have.
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _mine = missionNamespace getVariable ["EEM_myOps", []];
    {
        private _rec = _y;
        if ((_rec isEqualType []) && {((count _rec) >= 5)}) then {
            private _du = _rec select 0;
            if ((_du isEqualType "") && {(_du != "")} && {!(_du in _alive)}) then {
                private _dk = [(_rec select 4)] call EEM_fnc_kindAt;
                private _recent = false;
                {
                    if (((_x getOrDefault ["entityId", ""]) isEqualTo _du) && {(((diag_tickTime * 1000) - (_x getOrDefault ["timestamp", 0])) < 6000)}) then { _recent = true; };
                } forEach _mine;
                if ((_dk != "Group") && {!_recent}) then {
                    (_b select 6) pushBack ["entity.delete", _du, createHashMap];
                    _nDel = _nDel + 1;
                };
            };
        };
    } forEach _base;

    private _q = [];
    { _q append _x; } forEach _b;
    // The watermark: ops up to this revision are inside the state just diffed.
    if (_rev > (missionNamespace getVariable ["EEM_lastApplied", 0])) then {
        missionNamespace setVariable ["EEM_lastApplied", _rev];
        missionNamespace setVariable ["EEM_pendingOps", createHashMap];
    };
    missionNamespace setVariable ["EEM_resyncStats", createHashMapFromArray [["created", _nCreate], ["patched", _nPatch], ["links", _nLink], ["deleted", _nDel], ["rev", _rev]]];
    missionNamespace setVariable ["EEM_resyncQueue", _q];
    diag_log text format ["[EEM] resync: plan rev=%1 create=%2 patch=%3 links=%4 delete=%5 (%6 steps)", _rev, _nCreate, _nPatch, _nLink, _nDel, count _q];
    if ((count _q) == 0) then { [] call EEM_fnc_resyncStep; };
    true
