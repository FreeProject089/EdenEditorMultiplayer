    // Autotest cases AT450-AT452 (0.7.1): the safety copy keeps groups, routes, seats and links, says
    //   when it is cut, and does not let the Arma profile grow without end.
    // Called unscheduled from fn_atCoverage (isNil). The whole test mission is copied and put back for
    // real, then every entity made here is deleted and the player's own copies are put back.
    private _svC = +(profileNamespace getVariable ["EEM_safetyCopies", []]);
    private _svQ = profileNamespace getVariable ["EEM_safetySeq", 0];
    private _svL = uiNamespace getVariable ["EEM_safetyLast", nil];
    private _svG = uiNamespace getVariable ["EEM_safetyLastSig", nil];
    private _svM = missionNamespace getVariable ["EEM_safetyMax", nil];
    private _svB = missionNamespace getVariable ["EEM_captureSuspendUntil", 0];
    private _flat = { private _o = []; { if (_forEachIndex <= 5) then { _o append _x; }; } forEach all3DENEntities; _o };
    private _start = call _flat;
    private _p = [450] call EEM_fnc_atPos;
    private _at = { [(_p select 0) + (_this select 0), (_p select 1) + (_this select 1), 0] };
    private _mk = {
        params ["_k", "_c", "_o"];
        private _e = create3DENEntity [_k, _c, _o call _at, true];
        if (isNil "_e") then { _e = objNull; };
        _e
    };
    private _u1 = ["Object", "B_Soldier_F", [0, 0]] call _mk;
    private _u2 = ["Object", "B_Soldier_TL_F", [3, 0]] call _mk;
    private _u3 = ["Object", "B_crew_F", [6, 0]] call _mk;
    private _veh = ["Object", "B_MRAP_01_F", [15, 0]] call _mk;
    private _trg = ["Trigger", "EmptyDetector", [0, 9]] call _mk;
    if (((([_u1, _u2, _u3, _veh, _trg] findIf { isNull _x })) >= 0)) then {
        { [_x, false, "create3DENEntity returned nothing", "this build did not create the test entities"] call EEM_fnc_atCheck; } forEach ["AT450.copyKeepsGroups", "AT451.copySaysCut", "AT452.copiesBounded"];
    } else {
        // Led by the second soldier made, so a restore that takes the first one is caught.
        private _g = [_u2] call EEM_fnc_unitGroup;
        add3DENConnection ["Group", [_u1, _u3], _g];
        _g selectLeader _u2;
        _u3 moveInDriver _veh;
        private _w1 = [_g, "Move", [0, 40] call _at] call EEM_fnc_createWaypoint;
        private _w2 = [_g, "Hold", [0, 80] call _at] call EEM_fnc_createWaypoint;
        _w2 set3DENAttribute ["completionRadius", 37];
        add3DENConnection ["Sync", [_u1], _trg];
        // What a scene around _p looks like, whatever its ids: the same reading before and after.
        private _read = {
            params ["_pool"];
            private _men = _pool select { (_x isEqualType objNull) && {_x isKindOf "CAManBase"} && {(typeOf _x) in ["B_Soldier_F", "B_Soldier_TL_F", "B_crew_F"]} && {((([_x, "position", [0, 0, 0]] call EEM_fnc_attrOr) distance2D _p) < 25) || {!isNull (objectParent _x)}} };
            private _tl = _men param [_men findIf { (typeOf _x) == "B_Soldier_TL_F" }, objNull];
            if (isNull _tl) exitWith { ["no team leader"] };
            private _gr = [_tl] call EEM_fnc_unitGroup;
            private _cls = (units _gr) apply { typeOf _x };
            _cls sort true;
            private _crew = (units _gr) select { (typeOf _x) == "B_crew_F" };
            private _seat = "";
            if ((count _crew) > 0) then { _seat = typeOf (objectParent (_crew select 0)); };
            private _route = ([_gr] call EEM_fnc_wpOrder) apply {
                private _w = ([_x select 1] call EEM_fnc_resolveAny) select 1;
                private _wp = [_w, "position", [0, 0, 0]] call EEM_fnc_attrOr;
                [[_w, "itemClass", ""] call EEM_fnc_attrOr, round ((_wp select 1) - (_p select 1)), [_w, "completionRadius", -1] call EEM_fnc_attrOr]
            };
            private _sync = 0;
            {
                if ((typeOf _x) == "B_Soldier_F") then { _sync = _sync + ({ ((_x select 0) isEqualTo "Sync") && {(_x select 1) isEqualType objNull} && {(_x select 1) isKindOf "EmptyDetector"} && {(_x select 1) in _pool} } count (get3DENConnections _x)); };
            } forEach (units _gr);
            [_cls, typeOf (leader _gr), _seat, _route, _sync]
        };
        private _before = [call _flat] call _read;

        // AT450 - the copy put back gives the same group, leader, route, driver and link.
        uiNamespace setVariable ["EEM_safetyLastSig", nil];
        private _id = ["manual"] call EEM_fnc_safetyCopy;
        private _have = call _flat;
        private _n = [_id] call EEM_fnc_safetyRestore;
        private _new = (call _flat) select { !(_x in _have) };
        private _after = [_new] call _read;
        ["AT450.copyKeepsGroups", (_n > 0) && {_after isEqualTo _before} && {(count (_before param [0, []])) == 3} && {(count (_before param [3, []])) == 2} && {(_before param [4, 0]) == 1}, format ["copy=%1, %2 put back; before %3, after %4", _id, _n, _before, _after]] call EEM_fnc_atCheck;
        delete3DENEntities (_new select { [_x] call EEM_fnc_entAlive });

        // AT451 - a copy cut short holds what it says, points at nothing it left out, and still goes back.
        missionNamespace setVariable ["EEM_safetyMax", 1];
        uiNamespace setVariable ["EEM_safetyLastSig", nil];
        private _id2 = ["manual"] call EEM_fnc_safetyCopy;
        private _row = (profileNamespace getVariable ["EEM_safetyCopies", []]) select -1;
        (_row param [7, []]) params [["_gs", []], ["_ws", []], ["_ss", []], ["_ls", []]];
        private _stray = (_gs findIf { ((_x select 0) findIf { _x > 0 }) >= 0 }) >= 0;
        _have = call _flat;
        private _n2 = [_id2] call EEM_fnc_safetyRestore;
        _new = (call _flat) select { !(_x in _have) };
        ["AT451.copySaysCut", (_id2 != "") && {(_row select 5) == 1} && {(count (_row select 6)) == 1} && {!_stray} && {(count _ss) == 0} && {(count _ls) == 0} && {_n2 == 1}, format ["records=%1 groups=%2 waypoints=%3 seats=%4 links=%5 put back=%6", count (_row select 6), count _gs, count _ws, count _ss, count _ls, _n2]] call EEM_fnc_atCheck;
        delete3DENEntities (_new select { [_x] call EEM_fnc_entAlive });

        // AT452 - 20000 records in all: the oldest copy goes though there are only four, the newest stays.
        profileNamespace setVariable ["EEM_safetyCopies", ["at452a", "at452b", "at452c"] apply { [_x, "", "test", worldName, "", 9000, []] }];
        uiNamespace setVariable ["EEM_safetyLastSig", nil];
        private _id3 = ["manual"] call EEM_fnc_safetyCopy;
        private _left = (profileNamespace getVariable ["EEM_safetyCopies", []]) apply { _x select 0 };
        ["AT452.copiesBounded", _left isEqualTo ["at452b", "at452c", _id3], format ["left: %1", _left]] call EEM_fnc_atCheck;
    };
    private _mine = (call _flat) select { !(_x in _start) && {[_x] call EEM_fnc_entAlive} };
    if ((count _mine) > 0) then { delete3DENEntities _mine; };
    missionNamespace setVariable ["EEM_safetyMax", if (isNil "_svM") then { nil } else { _svM }];
    profileNamespace setVariable ["EEM_safetyCopies", _svC];
    profileNamespace setVariable ["EEM_safetySeq", _svQ];
    saveProfileNamespace;
    uiNamespace setVariable ["EEM_safetyLast", if (isNil "_svL") then { nil } else { _svL }];
    uiNamespace setVariable ["EEM_safetyLastSig", if (isNil "_svG") then { nil } else { _svG }];
    missionNamespace setVariable ["EEM_captureSuspendUntil", _svB];
    // A fresh baseline, so nothing made here is announced later.
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    call EEM_fnc_connRebase;
    true
