    // Resync step 2: diff the server state against this Eden by uuid and queue the work
    // in EEM_resyncQueue as [type, uuid, payload]; fn_resyncStep applies it.
    //   [sync.full.state msg] call EEM_fnc_resyncApply  ->  true (false: no usable state)
    // Unscheduled, from drainInbox.
    // Order: creates (objects, markers, groups, waypoints), patches, connections, deletes,
    // so a structure exists before it is linked and a delete never removes a link target.
    //   create   the server has it, this Eden does not (missing mods park, as for a remote create)
    //   patch    transform and name/description/init/x.*/a.* values that differ; only what
    //            the server has is written
    //   link     a connection missing here, or a local one the server lacks when both ends exist there
    //   delete   a local entity the server lacks; never a group (an empty group vanishes by
    //            itself), never one this client touched in the last 6 s (create in flight)
    // The revision watermark moves to the state revision so ops it contains arrive as stale.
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
    // Buckets: 0 object creates, 1 markers, 2 groups, 3 waypoints, 4 patches,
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
        // Layers and editor comments (class "") go through fn_lcApply: a create when this client
        // has no such uuid, else a patch of each synced field that differs from its baseline.
        // No delete here: a local layer / comment the server lacks is left alone (not lost work).
        private _lcK = "";
        if (_rec isEqualType createHashMap) then { _lcK = _rec getOrDefault ["kind", ""]; };
        if ((_lcK in ["Layer", "Comment"]) && {!((_rec getOrDefault ["deleted", false]) isEqualTo true)}) then {
            private _lcA = _rec getOrDefault ["attrs", createHashMap];
            if (!(_lcA isEqualType createHashMap)) then { _lcA = createHashMap; };
            private _lcKey = (missionNamespace getVariable ["EEM_lcU2K", createHashMap]) getOrDefault [_uuid, ""];
            if (_lcKey == "") then {
                (_b select 0) pushBack ["entity.create", _uuid, createHashMapFromArray [["kind", _lcK], ["class", ""], ["position", _rec getOrDefault ["position", [0, 0, 0]]], ["rotation", [0, 0, 0]], ["attrs", _lcA]]];
                _nCreate = _nCreate + 1;
            } else {
                private _lcF = ((missionNamespace getVariable ["EEM_lcBase", createHashMap]) getOrDefault [_lcKey, ["", createHashMap]]) select 1;
                {
                    if ((_x in _lcF) && {!((_lcF get _x) isEqualTo _y)}) then {
                        (_b select 4) pushBack ["entity.attribute", _uuid, createHashMapFromArray [["key", _x], ["value", _y]]];
                        _nPatch = _nPatch + 1;
                    };
                } forEach _lcA;
                private _lcP = _rec getOrDefault ["position", []];
                if ((_lcK == "Comment") && {(_lcP isEqualType [])} && {((count _lcP) == 3)} && {!((_lcF getOrDefault ["position", _lcP]) isEqualTo _lcP)}) then {
                    (_b select 4) pushBack ["entity.transform", _uuid, createHashMapFromArray [["position", _lcP], ["rotation", [0, 0, 0]]]];
                    _nPatch = _nPatch + 1;
                };
            };
        };
        if ((_rec isEqualType createHashMap) && {!(_lcK in ["Layer", "Comment"])} && {!((_rec getOrDefault ["deleted", false]) isEqualTo true)}) then {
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
                        // The server keeps a dense route rank per group; sorted below.
                        private _wi = _rec getOrDefault ["wpIndex", 9999];
                        if (!(_wi isEqualType 0)) then { _wi = 9999; };
                        _wps pushBack [_wi, _nCreate, ["entity.create", _uuid, _pl]];
                    } else {
                        (_b select _bi) pushBack ["entity.create", _uuid, _pl];
                    };
                    _nCreate = _nCreate + 1;
                } else {
                    // Present here: patch the transform, then each attribute that differs.
                    private _patched = false;
                    private _spos = _rec getOrDefault ["position", []];
                    private _srot = _rec getOrDefault ["rotation", []];
                    if ((_kind != "Group") && {(_spos isEqualType [])} && {((count _spos) == 3)}) then {
                        private _lpos = [_ent, "position", []] call EEM_fnc_attrOr;
                        private _lrot = [_ent, "rotation", []] call EEM_fnc_attrOr;
                        if (_lrot isEqualType 0) then { _lrot = [0, 0, _lrot]; };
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

    // Route order; the unique counter keeps the sort from comparing the payload maps.
    _wps sort true;
    {
        (_b select 3) pushBack (_x select 2);
    } forEach _wps;

    // Server connections are [{connection, from, to}]; local ones come from connKeys.
    private _srv = createHashMap;
    {
        if (_x isEqualType createHashMap) then {
            private _ct = _x getOrDefault ["connection", ""];
            private _cf = _x getOrDefault ["from", ""];
            private _cto = _x getOrDefault ["to", ""];
            // Not the links of deleted entities: the state keeps them, Eden dropped them with the entity.
            if ((_ct isEqualType "") && {(_cf isEqualType "")} && {(_cto isEqualType "")} && {(_ct != "")} && {_cf in _alive} && {_cto in _alive}) then {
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

    // Entities are about to be deleted: a copy is kept first (fn_safetyCopy).
    if (_nDel > 0) then { ["resync"] call EEM_fnc_safetyCopy; };
    private _q = [];
    { _q append _x; } forEach _b;
    // Ops up to this revision are already in the state just diffed.
    if (_rev > (missionNamespace getVariable ["EEM_lastApplied", 0])) then {
        missionNamespace setVariable ["EEM_lastApplied", _rev];
        missionNamespace setVariable ["EEM_pendingOps", createHashMap];
    };
    missionNamespace setVariable ["EEM_resyncStats", createHashMapFromArray [["created", _nCreate], ["patched", _nPatch], ["links", _nLink], ["deleted", _nDel], ["rev", _rev]]];
    missionNamespace setVariable ["EEM_resyncQueue", _q];
    diag_log text format ["[EEM] resync: plan rev=%1 create=%2 patch=%3 links=%4 delete=%5 (%6 steps)", _rev, _nCreate, _nPatch, _nLink, _nDel, count _q];
    if ((count _q) == 0) then { [] call EEM_fnc_resyncStep; };
    true
