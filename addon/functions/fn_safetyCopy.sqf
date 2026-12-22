    // Keep a copy of everything in this Eden before EEM replaces it (restore, join, branch
    // switch, resync). Steam report: "took a bunch of snapshots, deleted markers, then deleted
    // all of my triggers"; user report: joining a session restored an empty version and the
    // member's 61 entities were gone. Every copy is a new entry, never overwritten; the 5
    // newest are kept in the Arma profile (outside every mission folder).
    //   [why] call EEM_fnc_safetyCopy  ->  copy id ("" when the scene is empty)
    //   why: "restore", "resync", "move" (Eden is about to leave for the session's terrain), or "manual" (the dock's Copy now, which says nothing in the chat)
    // profileNamespace EEM_safetyCopies: [[id, time, why, world, mission, count, records], ...]
    // record: [catIndex, kind, class, position, rotation, name, init, layer, ext]
    // An eighth field since 0.7.1, absent from older copies: [groups, waypoints, seats, links]
    //   group    [[member record, ...], leader record, ext]     waypoint [group, class, position, ext], in route order
    //   seat     [unit record, vehicle record, role, cargo index, turret path]
    //   link     [type, from, to], an end being "e<record>", "w<waypoint>" or "g<group>"
    // By place in the copy, not by uuid: a copy can be made outside any session.
    // At most EEM_safetyMax records (10000): the copies live in the Arma profile, which the game
    // reads and writes whole. A copy that is cut says so. Put back with [id] call EEM_fnc_safetyRestore.
    params [["_why", "restore", [""]]];
    if (!is3DEN) exitWith { "" };
    private _all = all3DENEntities;
    private _recs = [];
    private _max = missionNamespace getVariable ["EEM_safetyMax", 10000];
    private _total = 0;
    // Eden id (text) -> the end of a link in this copy.
    private _at = createHashMap;
    private _men = [];
    // Code (trigger conditions, statements) is read for this local copy whatever the session's
    // code sync: nothing here is sent. Asked per read (fn_hashAny's third argument), never by
    // turning the global gate on: a frame handled while it was on would have run shared code.
    for "_ci" from 0 to ((count _all) - 1) do {
        private _list = _all select _ci;
        private _kind = [_ci] call EEM_fnc_kindAt;
        if ((_list isEqualType []) && {_kind in ["Object", "Trigger", "Logic", "Marker"]}) then {
            {
                private _ok = (_x isEqualType objNull) || {(_x isEqualType "") && {_x != ""}};
                if ((_x isEqualType objNull) && {isNull _x}) then { _ok = false; };
                if (_ok) then {
                    _total = _total + 1;
                    if ((count _recs) < _max) then {
                        _at set [str (get3DENEntityID _x), "e" + (str (count _recs))];
                        if ((_x isEqualType objNull) && {_x isKindOf "CAManBase"}) then { _men pushBack [_x, count _recs]; };
                        private _h = [_x, _ci, true] call EEM_fnc_hashAny;
                        private _d = _h select 1;
                        private _lay = "";
                        if (_x isEqualType objNull) then { _lay = [_x] call EEM_fnc_layerPath; };
                        _recs pushBack [_ci, _kind, _d select 2, _d select 0, _d select 1, _d select 3, _d select 5, _lay, _d select 6];
                    };
                };
            } forEach _list;
        };
    };
    if ((count _recs) == 0) exitWith {
        diag_log text format ["[EEM] safetyCopy(%1): the scene is empty, nothing kept", _why];
        ""
    };
    // The record of an entity, -1 when it is not in the copy.
    private _recOf = {
        private _r = _at getOrDefault [str (get3DENEntityID _this), ""];
        if ((_r select [0, 1]) != "e") exitWith { -1 };
        parseNumber (_r select [1])
    };
    private _groups = [];
    private _wps = [];
    // The route of each group, by its Eden id. Read in one pass: fn_wpOrder reads every waypoint of
    // the mission for one group.
    private _routes = createHashMap;
    {
        if ((_x isEqualType []) && {(count _x) == 2}) then { (_routes getOrDefault [str (get3DENEntityID (_x select 0)), [], true]) pushBack [_x select 1, get3DENEntityID _x]; };
    } forEach (_all select 4);
    {
        private _g = _x;
        private _mem = ((units _g) apply { if (_x isKindOf "CAManBase") then { _x call _recOf } else { -1 } }) select { _x >= 0 };
        if ((count _mem) > 0) then {
            private _gi = count _groups;
            _at set [str (get3DENEntityID _g), "g" + (str _gi)];
            // The leader is a place in this copy, not the uuid extRead gives.
            private _gx = ([_g, "Group", true] call EEM_fnc_extRead) select { (_x select 0) != "leader" };
            _groups pushBack [_mem, (leader _g) call _recOf, _gx];
            private _route = _routes getOrDefault [str (get3DENEntityID _g), []];
            _route sort true;
            {
                private _w = ([_x select 1] call EEM_fnc_resolveAny) select 1;
                if (_w isEqualType []) then {
                    private _wd = ([_w, 4, true] call EEM_fnc_hashAny) select 1;
                    _at set [str (_x select 1), "w" + (str (count _wps))];
                    _wps pushBack [_gi, _wd select 2, _wd select 0, _wd select 6];
                };
            } forEach _route;
        };
    } forEach ((_all select 1) select { (_x isEqualType grpNull) && {!isNull _x} });
    private _seats = [];
    {
        _x params ["_man", "_mi"];
        private _veh = objectParent _man;
        if (!isNull _veh) then {
            private _vi = _veh call _recOf;
            private _fc = fullCrew [_veh, "", false];
            private _fi = _fc findIf { (_x select 0) isEqualTo _man };
            if ((_vi >= 0) && {_fi >= 0}) then { _seats pushBack [_mi, _vi, (_fc select _fi) select 1, (_fc select _fi) select 2, (_fc select _fi) select 3]; };
        };
    } forEach _men;
    // "Group" links are the groups above. Sync shows at both of its ends: kept once.
    private _links = createHashMap;
    {
        _x params ["_fid", "_list"];
        private _from = _at getOrDefault [str _fid, ""];
        {
            if ((_from != "") && {(_x isEqualType [])} && {(count _x) >= 2} && {!((_x select 0) isEqualTo "Group")}) then {
                private _te = ([_x select 1] call EEM_fnc_resolveAny) select 1;
                private _to = "";
                if ([_te] call EEM_fnc_entAlive) then { _to = _at getOrDefault [str (get3DENEntityID _te), ""]; };
                if (_to != "") then {
                    private _kv = [_x select 0, _from, _to] call EEM_fnc_connKey;
                    _links set [_kv select 0, _kv select [1, 3]];
                };
            };
        } forEach _list;
    } forEach (call EEM_fnc_connRaw);
    private _more = [_groups, _wps, _seats, values _links];
    private _copies = profileNamespace getVariable ["EEM_safetyCopies", []];
    if (!(_copies isEqualType [])) then { _copies = []; };
    // The same scene kept less than 2 min ago (repeated branch switches): not kept twice.
    private _last = uiNamespace getVariable ["EEM_safetyLastSig", []];
    // Over every record (position, class, name, init lengths): a move, an add, a delete or a
    // class change between two restores makes a new copy.
    private _sum = 0;
    {
        private _rp = _x select 3;
        if ((_rp isEqualType []) && {(count _rp) == 3} && {({_x isEqualType 0} count _rp) == 3}) then { _sum = _sum + (_rp select 0) + ((_rp select 1) * 3) + ((_rp select 2) * 7); };
        _sum = _sum + (count str (_x select 2)) + ((count str (_x select 5)) * 11) + ((count str (_x select 6)) * 13);
    } forEach _recs;
    // Groups, routes, seats and links as they are: a regroup or a moved waypoint makes a new copy.
    private _sig = [missionName, worldName, count _recs, _sum, hashValue (str _more)];
    if (((count _last) == 2) && {((_last select 0) isEqualTo _sig)} && {(diag_tickTime - (_last select 1)) < 120}) exitWith {
        diag_log text format ["[EEM] safetyCopy(%1): same scene as the copy of %2 s ago, not kept twice", _why, round (diag_tickTime - (_last select 1))];
        ""
    };
    uiNamespace setVariable ["EEM_safetyLastSig", [_sig, diag_tickTime]];
    private _n = (profileNamespace getVariable ["EEM_safetySeq", 0]) + 1;
    profileNamespace setVariable ["EEM_safetySeq", _n];
    private _lt = systemTime;
    private _ts = format ["%1-%2-%3 %4:%5:%6", _lt select 0, _lt select 1, _lt select 2, _lt select 3, _lt select 4, _lt select 5];
    private _id = format ["safe%1", _n];
    _copies pushBack [_id, _ts, _why, worldName, missionName, count _recs, _recs, _more];
    // The 5 newest, and 20000 records in all; the newest always stays.
    private _held = 0;
    private _cut = 0;
    for "_ri" from ((count _copies) - 1) to 0 step -1 do {
        _held = _held + ((_copies select _ri) param [5, 0, [0]]);
        if ((_cut == 0) && {_ri < ((count _copies) - 1)} && {(_held > 20000) || {((count _copies) - _ri) > 5}}) then { _cut = _ri + 1; };
    };
    if (_cut > 0) then { _copies deleteRange [0, _cut]; };
    profileNamespace setVariable ["EEM_safetyCopies", _copies];
    saveProfileNamespace;
    uiNamespace setVariable ["EEM_safetyLast", [_id, count _recs, _ts, _why]];
    diag_log text format ["[EEM] safetyCopy(%1): %2 kept %3 of %6 entities, %7 groups, %8 waypoints, %9 links of '%4' (%5) in the Arma profile", _why, _id, count _recs, missionName, worldName, _total, count _groups, count _wps, count _links];
    if (_total > (count _recs)) then { systemChat (["msg.safetyCut", _id, count _recs, _total] call EEM_fnc_tr); };
    if (_why != "manual") then { systemChat (["msg.safetyCopy", _id, count _recs] call EEM_fnc_tr); };
    _id
