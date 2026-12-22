    // Autotest cases AT95-AT101: mission attributes, waypoint type and order, crew, undo
    // inverses; then, at the bottom, every later block in its own function (mission files,
    // preview, launch, review, digest, sync gaps, layers, dock UI, two-PC, mod compat, save
    // model, unsynced, logging). Nothing is sent to a server. A case that needs a live engine
    // object is a SKIP with the reason, never a PASS.
    private _list = call EEM_fnc_missionAttrList;
    private _snap0 = call EEM_fnc_missionAttrSnap;
    private _live = missionNamespace getVariable ["EEM_missionAttrLive", []];
    private _hasDate = false;
    private _hasEnv = false;
    {
        if (((_x select 0) == "Intel") && {((toLower (_x select 1)) in ["inteldate", "inteltime"])}) then { _hasDate = true; };
        if (((_x select 0) == "Intel") && {((toLower (_x select 1)) in ["intelweatherstart", "intelfogstart", "intelwindstart"])}) then { _hasEnv = true; };
    } forEach _live;
    ["AT95a.missionListAnswered", _hasDate && _hasEnv && {((count _list) >= 60)}, format ["candidates=%1 answered=%2 date/time=%3 weather/fog/wind=%4", count _list, count _live, _hasDate, _hasEnv]] call EEM_fnc_atCheck;

    // AT95b: the gate. An array (date) passes, a nested one with an object-like value does
    // not; a known section passes; Preferences and EEM_* never do.
    private _okArr = ["IntelStartDate", [2035, 6, 24, 12, 30], "Intel"] call EEM_fnc_attrAllowed;
    private _okPref = ["Anything", 1, "Preferences"] call EEM_fnc_attrAllowed;
    private _okEem = ["EEM_url", "x", "Scenario"] call EEM_fnc_attrAllowed;
    private _okSec = ["X", 1, "Scenario"] call EEM_fnc_attrAllowed;
    ["AT95b.missionGate", (_okArr isEqualTo true) && {(_okPref isEqualTo false)} && {(_okEem isEqualTo false)} && {(_okSec isEqualTo true)}, format ["array=%1 prefs=%2 eem=%3 scenario=%4", _okArr, _okPref, _okEem, _okSec]] call EEM_fnc_atCheck;

    // AT95c: code-like mission attribute names are refused with code sync off and accepted
    // with it on; the previous state is restored.
    private _ai95 = missionNamespace getVariable ["EEM_allowInit", false];
    missionNamespace setVariable ["EEM_allowInit", false];
    private _offCond = ["ModCondition", "true", "Scenario"] call EEM_fnc_attrAllowed;
    private _offStmt = ["OnLoadStatements", "hint 'x'", "Scenario"] call EEM_fnc_attrAllowed;
    missionNamespace setVariable ["EEM_allowInit", true];
    private _onCond = ["ModCondition", "true", "Scenario"] call EEM_fnc_attrAllowed;
    missionNamespace setVariable ["EEM_allowInit", _ai95];
    ["AT95c.missionCodeGate", (_offCond isEqualTo false) && {(_offStmt isEqualTo false)} && {(_onCond isEqualTo true)}, format ["off: condition=%1 statements=%2, on: condition=%3", _offCond, _offStmt, _onCond]] call EEM_fnc_atCheck;

    // AT96: the snapshot holds plain data and is stable between reads (otherwise the 2 s
    // poll would resend the whole list every time).
    private _s1 = call EEM_fnc_missionAttrSnap;
    private _s2 = call EEM_fnc_missionAttrSnap;
    private _stable = true;
    {
        private _o = _s2 getOrDefault [_x, nil];
        if (isNil "_o") then { _stable = false; } else { if (!((_o select 2) isEqualTo (_y select 2))) then { _stable = false; }; };
    } forEach _s1;
    ["AT96a.missionSnapStable", _stable && {((count _s1) > 0)}, format ["attributes=%1 stable=%2", count _s1, _stable]] call EEM_fnc_atCheck;

    // AT97: a waypoint type change on an unresolved waypoint is refused.
    private _r97 = ["ent_at97_missing", "SAD"] call EEM_fnc_applyWpType;
    ["AT97a.wpTypeUnresolved", (_r97 isEqualTo false), format ["result=%1", _r97]] call EEM_fnc_atCheck;
    // AT97b (on a live waypoint) runs in the AT98 block, which has one.

    // AT98: waypoint order. wpEnsureRank moves one of three waypoints; uuids must survive,
    // the order must match and nothing is echoed. Whatever the engine refuses is a SKIP.
    // The scene is cleaned at the end.
    private _p98 = [98] call EEM_fnc_atPos;
    private _u98 = create3DENEntity ["Object", "B_Soldier_F", _p98];
    private _g98 = grpNull;
    if (!isNil "_u98") then { if (_u98 isEqualType objNull) then { if (!isNull _u98) then { _g98 = group _u98; }; }; };
    private _w98 = [];
    if (!isNull _g98) then {
        for "_i98" from 0 to 2 do {
            private _wn98 = [_g98, "Move", [(_p98 select 0) + (_i98 * 5), (_p98 select 1) + 20, 0]] call EEM_fnc_createWaypoint;
            if ([_wn98] call EEM_fnc_entAlive) then { _w98 pushBack (get3DENEntityID _wn98); };
        };
    };
    if ((count _w98) < 3) then {
        ["AT98.wpOrder", false, format ["created %1 of 3 waypoints (group=%2)", count _w98, _g98], "this build did not create the 3 test waypoints, see the createWaypoint lines"] call EEM_fnc_atCheck;
    } else {
        call EEM_fnc_snapshotLocal;
        ["sync"] call EEM_fnc_wpOrderOps;
        private _ord98 = [_g98] call EEM_fnc_wpOrder;
        private _uu98 = [];
        { _uu98 pushBack (_x select 0); } forEach _ord98;
        private _okReg98 = ((count _uu98) == 3);
        { if (_x == "") then { _okReg98 = false; }; } forEach _uu98;
        ["AT98a.wpOrderRead", _okReg98, format ["route=%1 raw ids=%2", _uu98, _w98]] call EEM_fnc_atCheck;
        // Measurement for the lead: per waypoint, in all3DENEntities enumeration order, the
        // uuid, the [group, index] index and the "order" attribute.
        private _meas98 = {
            params ["_tag"];
            private _rows = [];
            {
                if ((_x isEqualType []) && {((count _x) == 2)} && {((_x select 0) isEqualTo _g98)}) then {
                    _rows pushBack [([(get3DENEntityID _x)] call EEM_fnc_uuidOfEden), (_x select 1), ([_x, "order", "?"] call EEM_fnc_attrOr)];
                };
            } forEach (all3DENEntities select 4);
            diag_log text format ["[EEM-AT] AT98 measure %1: [uuid, pairIndex, order] in enumeration order = %2", _tag, _rows];
        };
        ["before"] call _meas98;
        if (_okReg98) then {
            private _first98 = _uu98 select 0;
            private _mid98 = _uu98 select 1;
            private _last98 = _uu98 select 2;
            private _pos98 = [([_last98] call EEM_fnc_edenAny), "position", []] call EEM_fnc_attrOr;
            private _res98 = false;
            isNil { _res98 = [_last98, 0] call EEM_fnc_wpEnsureRank; };
            private _after98 = [];
            { _after98 pushBack (_x select 0); } forEach ([_g98] call EEM_fnc_wpOrder);
            private _posB98 = [([_last98] call EEM_fnc_edenAny), "position", []] call EEM_fnc_attrOr;
            private _alive98 = ([([_first98] call EEM_fnc_edenAny)] call EEM_fnc_entAlive) && {([([_mid98] call EEM_fnc_edenAny)] call EEM_fnc_entAlive)} && {([([_last98] call EEM_fnc_edenAny)] call EEM_fnc_entAlive)};
            ["after head"] call _meas98;
            // A FAIL, not a SKIP: the reorder primitive ("order", then the rebuild) is the
            // product's, and AT98d/e below mean nothing without it.
            ["AT98b.wpInsertAtHead", (_res98 isEqualTo true) && {(_after98 isEqualTo [_last98, _first98, _mid98])} && _alive98, format ["want=%1 got=%2 result=%3 alive=%4", [_last98, _first98, _mid98], _after98, _res98, _alive98]] call EEM_fnc_atCheck;
            ["AT98c.wpKeepsPosition", (_pos98 isEqualType []) && {(_pos98 isEqualTo _posB98)}, format ["before=%1 after=%2", _pos98, _posB98]] call EEM_fnc_atCheck;
            private _res98b = false;
            isNil { _res98b = [_last98, 2] call EEM_fnc_wpEnsureRank; };
            private _after98b = [];
            { _after98b pushBack (_x select 0); } forEach ([_g98] call EEM_fnc_wpOrder);
            ["after later"] call _meas98;
            // Only meaningful after a real move from the head (AT98b): the 0.6.0 run passed it
            // with the reorder switched off and nothing moved.
            if (_res98 isEqualTo true) then {
                ["AT98d.wpMoveLater", (_res98b isEqualTo true) && {(_after98b isEqualTo [_first98, _mid98, _last98])}, format ["want=%1 got=%2 result=%3", [_first98, _mid98, _last98], _after98b, _res98b]] call EEM_fnc_atCheck;
            } else {
                ["AT98d.wpMoveLater", false, format ["got=%1 result=%2", _after98b, _res98b], "AT98b did not reorder, so there is nothing to move back"] call EEM_fnc_atCheck;
            };
            // No echo: a reorder done by a remote apply is adopted; a second pass sees nothing.
            private _ops98 = [] call EEM_fnc_wpOrderOps;
            if ((_res98 isEqualTo true) || {(_res98b isEqualTo true)}) then {
                ["AT98e.wpNoEcho", ((count _ops98) == 0), format ["ops after a reorder=%1", count _ops98]] call EEM_fnc_atCheck;
            } else {
                ["AT98e.wpNoEcho", false, format ["ops=%1", count _ops98], "no reorder happened, an echo cannot be judged"] call EEM_fnc_atCheck;
            };
            // A local reorder through Eden's own "order" attribute is detected and sent as
            // wpIndex ops (what the Attributes dialog Order combo does).
            ["sync"] call EEM_fnc_wpOrderOps;
            private _wl98 = [_last98] call EEM_fnc_edenAny;
            private _ov98 = [_wl98, "order", "?"] call EEM_fnc_attrOr;
            private _of98 = [([_first98] call EEM_fnc_edenAny), "order", "?"] call EEM_fnc_attrOr;
            if ((_ov98 isEqualType 0) && {(_of98 isEqualType 0)} && {([_wl98] call EEM_fnc_entAlive)}) then {
                _wl98 set3DENAttribute ["order", _of98];
                private _ops98h = [] call EEM_fnc_wpOrderOps;
                private _hit98h = false;
                {
                    if (((_x getOrDefault ["entityId", ""]) isEqualTo _last98) && {(((_x getOrDefault ["payload", createHashMap]) getOrDefault ["wpIndex", -1]) isEqualTo 0)}) then { _hit98h = true; };
                } forEach _ops98h;
                ["AT98h.localOrderEmits", _hit98h, format ["order %1 -> %2 ops=%3", _ov98, _of98, count _ops98h]] call EEM_fnc_atCheck;
                ["after local"] call _meas98;
            } else {
                ["AT98h.localOrderEmits", false, format ["order values last=%1 first=%2", _ov98, _of98], "the order attribute is not readable as a number here"] call EEM_fnc_atCheck;
            };
            // A delete closes the gap and is not a reorder.
            private _del98 = [_mid98] call EEM_fnc_edenAny;
            if ([_del98] call EEM_fnc_entAlive) then { delete3DENEntities [_del98]; };
            private _ops98b = [] call EEM_fnc_wpOrderOps;
            ["AT98f.wpDeleteIsNotReorder", ((count _ops98b) == 0), format ["ops after a delete=%1", count _ops98b]] call EEM_fnc_atCheck;
            // The dense rank of the last of the two waypoints that are left (AT98h may have
            // put another one first, so the last one is read from the route).
            private _left98 = [_g98] call EEM_fnc_wpOrder;
            private _lu98 = "";
            if ((count _left98) > 0) then { _lu98 = (_left98 select ((count _left98) - 1)) select 0; };
            private _lw98 = [_lu98] call EEM_fnc_edenAny;
            private _ri98 = -2;
            if ([_lw98] call EEM_fnc_entAlive) then { _ri98 = [_lw98] call EEM_fnc_wpRouteIndex; };
            ["AT98g.wpRouteIndexRank", (_ri98 isEqualTo 1) && {((count _left98) == 2)}, format ["rank of the last of %2 waypoints=%1", _ri98, count _left98]] call EEM_fnc_atCheck;
            // AT97b: a remote type change on a live waypoint reads back, and the uuid still
            // resolves to a waypoint after it (Eden may rebuild the [group, index] handle).
            // The type comes from CfgWaypoints (categories, then waypoint classes): "Hold" if this
            // build has it, else the first class other than the current "Move".
            private _wn97 = [];
            { { _wn97 pushBack (configName _x); } forEach ("true" configClasses _x); } forEach ("true" configClasses (configFile >> "CfgWaypoints"));
            private _ty97 = "Hold";
            if (!(_ty97 in _wn97)) then { _ty97 = (_wn97 select { _x != "Move" }) param [0, "Hold"]; };
            private _r97b = false;
            isNil { _r97b = [_lu98, _ty97] call EEM_fnc_applyWpType; };
            private _wt97 = [_lu98] call EEM_fnc_edenAny;
            private _ct97 = "";
            if ([_wt97] call EEM_fnc_entAlive) then { _ct97 = [_wt97, "itemClass", ""] call EEM_fnc_attrOr; };
            ["AT97b.wpTypeLive", (_r97b isEqualTo true) && {(_ct97 isEqualTo _ty97)}, format ["uuid=%1 type=%4 result=%2 type read through the uuid=%3", _lu98, _r97b, _ct97, _ty97]] call EEM_fnc_atCheck;
        };
        // Every waypoint of the test group, rebuilt ones included (new Eden ids).
        private _wl98c = (all3DENEntities select 4) select { (_x isEqualType []) && {((count _x) == 2)} && {((_x select 0) isEqualTo _g98)} };
        if ((count _wl98c) > 0) then { delete3DENEntities _wl98c; };
        missionNamespace setVariable ["EEM_wpRebuild", true];
    };
    if (!isNil "_u98") then { if (_u98 isEqualType objNull) then { if (!isNull _u98) then { delete3DENEntities [_u98]; }; }; };

    // AT99: crew. No vehicle reads as []; a seat in a vehicle not here yet is parked; an
    // accepted seat reads back. SKIP if the engine will not seat an Eden unit.
    private _p99 = [99] call EEM_fnc_atPos;
    private _man99 = create3DENEntity ["Object", "B_Soldier_F", _p99];
    // Empty (4th argument): the 0.6.0 run created it with a driver of its own, so
    // moveInDriver measured a taken seat, not the engine.
    private _veh99 = create3DENEntity ["Object", "B_MRAP_01_F", [(_p99 select 0) + 8, (_p99 select 1), 0], true];
    if ((isNil "_man99") || {isNil "_veh99"}) then {
        ["AT99.crew", false, "the soldier or the vehicle was not created", "this build did not create the test soldier / vehicle"] call EEM_fnc_atCheck;
    } else {
        diag_log text format ["[EEM-AT] AT99 measure: fullCrew of the empty test vehicle = %1", (fullCrew [_veh99, "", true]) apply { [(_x select 1), (_x select 2), (_x select 3), !isNull (_x select 0)] }];
        call EEM_fnc_snapshotLocal;
        private _mu99 = [(get3DENEntityID _man99)] call EEM_fnc_uuidOfEden;
        private _vu99 = [(get3DENEntityID _veh99)] call EEM_fnc_uuidOfEden;
        private _r0 = [_man99] call EEM_fnc_crewRead;
        ["AT99a.crewReadOutside", (_r0 isEqualTo []), format ["crew of a unit outside = %1", _r0]] call EEM_fnc_atCheck;
        private _np0 = count (missionNamespace getVariable ["EEM_parkedCrew", []]);
        private _rp = false;
        isNil { _rp = [_man99, ["ent_at99_missing", "driver", -1, ""]] call EEM_fnc_crewApply; };
        private _np1 = count (missionNamespace getVariable ["EEM_parkedCrew", []]);
        ["AT99b.crewParked", (_rp isEqualTo false) && {(_np1 == (_np0 + 1))}, format ["parked %1 -> %2 result=%3", _np0, _np1, _rp]] call EEM_fnc_atCheck;
        missionNamespace setVariable ["EEM_parkedCrew", []];
        private _bad = [_man99, ["x", "y"]] call EEM_fnc_crewApply;
        ["AT99c.crewRefusesShape", (_bad isEqualTo false), format ["result=%1", _bad]] call EEM_fnc_atCheck;
        private _ra = false;
        isNil { _ra = [_man99, [_vu99, "driver", -1, ""]] call EEM_fnc_crewApply; };
        private _rb = [_man99] call EEM_fnc_crewRead;
        if (_ra isEqualTo true) then {
            ["AT99d.crewSeated", (_rb isEqualTo [_vu99, "driver", -1, ""]), format ["read back=%1", _rb]] call EEM_fnc_atCheck;
            // The seat is part of the capture dump.
            private _ext99 = [_man99, "Object"] call EEM_fnc_extRead;
            private _hasCrew99 = false;
            { if ((_x select 0) == "crew") then { _hasCrew99 = true; }; } forEach _ext99;
            ["AT99e.crewInDump", _hasCrew99, format ["ext=%1", _ext99]] call EEM_fnc_atCheck;
            private _ro = false;
            isNil { _ro = [_man99, ["", "", -1, ""]] call EEM_fnc_crewApply; };
            ["AT99f.crewOut", (_ro isEqualTo true) && {(([_man99] call EEM_fnc_crewRead) isEqualTo [])}, format ["taken out=%1", _ro]] call EEM_fnc_atCheck;
        } else {
            // A FAIL now: the seat is free, so a refusal is the engine's answer to moveInDriver
            // on an editor unit, which is the product's only crew route.
            ["AT99d.crewSeated", false, format ["moveInDriver did not seat the unit in a free driver seat, read back=%1 mu=%2 vu=%3", _rb, _mu99, _vu99]] call EEM_fnc_atCheck;
        };
        // AT99g: a vehicle created by a remote op comes without a crew of its own (the
        // sender's crew arrives as its own units), and no unregistered unit is left behind.
        private _ug99 = call EEM_fnc_newUuid;
        private _pg99 = createHashMapFromArray [["kind", "Object"], ["class", "B_MRAP_01_F"], ["position", [(_p99 select 0) + 16, (_p99 select 1), 0]], ["attrs", createHashMap]];
        private _objs0 = count (all3DENEntities select 0);
        isNil { [_ug99, _pg99] call EEM_fnc_applyCreate; };
        private _rv99 = [_ug99] call EEM_fnc_edenAny;
        private _cr99 = -1;
        if ([_rv99] call EEM_fnc_entAlive) then { _cr99 = count (crew _rv99); };
        private _objs1 = count (all3DENEntities select 0);
        ["AT99g.remoteVehicleNoOwnCrew", (_cr99 == 0) && {(_objs1 == (_objs0 + 1))}, format ["crew=%1 objects %2 -> %3", _cr99, _objs0, _objs1]] call EEM_fnc_atCheck;
        // AT99h: a seat held by a crew unit Eden added on its own is freed for the sender's unit.
        if ((_cr99 == 0) && {([_man99] call EEM_fnc_entAlive)}) then {
            private _ph99 = create3DENEntity ["Object", "B_MRAP_01_F", [(_p99 select 0) + 24, (_p99 select 1), 0]];
            private _hasDrv99 = false;
            if (!isNil "_ph99") then { { if (((toLower (_x select 1)) == "driver") && {!isNull (_x select 0)}) then { _hasDrv99 = true; }; } forEach (fullCrew [_ph99, "", true]); };
            if (_hasDrv99) then {
                private _uph99 = call EEM_fnc_newUuid;
                isNil { [_uph99, (get3DENEntityID _ph99)] call EEM_fnc_registerEntity; };
                private _rh99 = false;
                isNil { _rh99 = [_man99, [_uph99, "driver", -1, ""]] call EEM_fnc_crewApply; };
                [_uph99] call EEM_fnc_forgetEntity;
                ["AT99h.takenSeatFreed", (_rh99 isEqualTo true) && {(((fullCrew [_ph99, "driver", false]) apply { _x select 0 }) isEqualTo [_man99])}, format ["result=%1 driver=%2 (AT99d seated=%3)", _rh99, (fullCrew [_ph99, "driver", false]) apply { _x select 0 }, _ra]] call EEM_fnc_atCheck;
            } else {
                ["AT99h.takenSeatFreed", false, "the crewed test vehicle came without a driver", "Eden placed this vehicle without a crew here"] call EEM_fnc_atCheck;
            };
            if (!isNil "_ph99") then {
                private _phc99 = (crew _ph99) select { !(_x isEqualTo _man99) };
                if ((count _phc99) > 0) then { delete3DENEntities _phc99; };
                if ([_man99] call EEM_fnc_entAlive) then { moveOut _man99; };
                delete3DENEntities [_ph99];
            };
        };
        if ([_rv99] call EEM_fnc_entAlive) then { delete3DENEntities [_rv99]; };
        [_ug99] call EEM_fnc_forgetEntity;
    };
    if (!isNil "_man99") then { if (_man99 isEqualType objNull) then { delete3DENEntities [_man99]; }; };
    if (!isNil "_veh99") then { if (_veh99 isEqualType objNull) then { delete3DENEntities [_veh99]; }; };

    // AT100: a unit that left its vehicle produces an explicit empty seat.
    private _dumpA = [[0, 0, 0], [0, 0, 0], "B_Soldier_F", [], [], [], [["crew", ["ent_v", "driver", -1, ""]]]];
    private _dumpB = [[0, 0, 0], [0, 0, 0], "B_Soldier_F", [], [], [], []];
    private _recA = ["ent_at100", "a", _dumpA, objNull, 0];
    private _recB = ["ent_at100", "b", _dumpB, objNull, 0];
    private _ops100 = ["t", _recA, _recB] call EEM_fnc_makeUpdateOps;
    private _k100 = "";
    private _v100 = [];
    if ((count _ops100) == 1) then {
        _k100 = ((_ops100 select 0) get "payload") getOrDefault ["key", ""];
        _v100 = ((_ops100 select 0) get "payload") getOrDefault ["value", []];
    };
    ["AT100a.crewLeftVehicleOp", (_k100 == "x.crew") && {(_v100 isEqualTo ["", "", -1, ""])}, format ["ops=%1 key=%2 value=%3", count _ops100, _k100, _v100]] call EEM_fnc_atCheck;
    private _ops100b = ["t", _recB, _recA] call EEM_fnc_makeUpdateOps;
    private _k100b = "";
    if ((count _ops100b) == 1) then { _k100b = ((_ops100b select 0) get "payload") getOrDefault ["key", ""]; };
    ["AT100b.crewEnteredVehicleOp", (_k100b == "x.crew"), format ["ops=%1 key=%2", count _ops100b, _k100b]] call EEM_fnc_atCheck;

    // AT101: undo of a delete, a type change and a mission attribute.
    private _pm101 = missionNamespace getVariable ["EEM_myPreimages", createHashMap];
    missionNamespace setVariable ["EEM_myPreimages", _pm101];
    private _dd = createHashMap;
    _dd set ["operationId", "at101_del"];
    _dd set ["type", "entity.delete"];
    _dd set ["entityId", "ent_at101"];
    _dd set ["payload", createHashMap];
    _pm101 set ["at101_del", [[[1, 2, 3], [0, 0, 90], "Move", [], [], [], [["completionRadius", 20]]], 4, [["Loadout", [1, 2]]], "grp_at101", 3]];
    private _inv101 = [_dd] call EEM_fnc_invertOp;
    private _ipl101 = createHashMap;
    private _ia101 = createHashMap;
    if (!isNil "_inv101") then {
        _ipl101 = _inv101 getOrDefault ["payload", createHashMap];
        _ia101 = _ipl101 getOrDefault ["attrs", createHashMap];
    };
    ["AT101a.undoDeleteKeepsWaypointPlace", (!isNil "_inv101") && {((_ipl101 getOrDefault ["group", ""]) == "grp_at101")} && {((_ipl101 getOrDefault ["wpIndex", -1]) == 3)} && {((_ipl101 getOrDefault ["kind", ""]) == "Waypoint")}, format ["payload group=%1 wpIndex=%2 kind=%3", _ipl101 getOrDefault ["group", ""], _ipl101 getOrDefault ["wpIndex", -1], _ipl101 getOrDefault ["kind", ""]]] call EEM_fnc_atCheck;
    ["AT101b.undoDeleteKeepsAttributes", ((_ia101 getOrDefault ["a.Loadout", []]) isEqualTo [1, 2]) && {((_ia101 getOrDefault ["x.completionRadius", 0]) == 20)}, format ["attrs=%1", _ia101]] call EEM_fnc_atCheck;
    private _tt = createHashMap;
    _tt set ["operationId", "at101_type"];
    _tt set ["type", "entity.type"];
    _tt set ["entityId", "ent_at101"];
    _tt set ["payload", createHashMapFromArray [["waypointType", "SAD"]]];
    _pm101 set ["at101_type", [[0, 0, 0], [0, 0, 0], "Move", [], [], [], []]];
    private _it101 = [_tt] call EEM_fnc_invertOp;
    private _itp101 = createHashMap;
    if (!isNil "_it101") then { _itp101 = _it101 getOrDefault ["payload", createHashMap]; };
    ["AT101c.undoWaypointType", (!isNil "_it101") && {((_itp101 getOrDefault ["waypointType", ""]) == "Move")}, format ["inverse payload=%1", _itp101]] call EEM_fnc_atCheck;
    private _ma = createHashMap;
    _ma set ["operationId", "at101_mis"];
    _ma set ["type", "mission.attribute"];
    _ma set ["entityId", "mission"];
    _ma set ["payload", createHashMapFromArray [["section", "Intel"], ["key", "IntelTimeOfChanges"], ["value", 0.7]]];
    _pm101 set ["at101_mis", ["m", 0.25]];
    private _im101 = [_ma] call EEM_fnc_invertOp;
    private _imp101 = createHashMap;
    if (!isNil "_im101") then { _imp101 = _im101 getOrDefault ["payload", createHashMap]; };
    ["AT101d.undoMissionAttribute", (!isNil "_im101") && {((_imp101 getOrDefault ["value", 0]) == 0.25)} && {((_imp101 getOrDefault ["key", ""]) == "IntelTimeOfChanges")}, format ["inverse payload=%1", _imp101]] call EEM_fnc_atCheck;
    _pm101 deleteAt "at101_del";
    _pm101 deleteAt "at101_type";
    _pm101 deleteAt "at101_mis";
    // Separate functions, so a compile failure there cannot take out the cases above.
    [] call EEM_fnc_atMfile;
    [] call EEM_fnc_atPreview;
    [] call EEM_fnc_atLaunch;
    [] call EEM_fnc_atAddons;
    [] call EEM_fnc_atReview;
    [] call EEM_fnc_atDigest;
    [] call EEM_fnc_atSyncGaps;
    [] call EEM_fnc_atSecurity;
    [] call EEM_fnc_atConsole;
    [] call EEM_fnc_atInput;
    [] call EEM_fnc_atAccess;
    // Unscheduled: the frame pump's capture must not run between an engine change and the
    // capture the case inspects (it would send the test layer / comment, and the case would miss it).
    isNil { [] call EEM_fnc_atLayers; };
    [] call EEM_fnc_atUi;
    [] call EEM_fnc_atTwoPc;
    [] call EEM_fnc_atMove;
    // Unscheduled, like atLayers: nothing may be captured between a change and its check.
    isNil { [] call EEM_fnc_atRestore; };
    isNil { [] call EEM_fnc_atSafety; };
    [] call EEM_fnc_atCompat;
    [] call EEM_fnc_atSaveModel;
    // Unscheduled, like atLayers: the pump must not capture the test objects between a change and its check.
    isNil { [] call EEM_fnc_atUnsynced; };
    // Unscheduled: the pump must not add a frame to the measure between a synthetic frame and its check.
    isNil { [] call EEM_fnc_atLogging; };
    // Unscheduled: no capture between a mission attribute or editor preference change and its check.
    isNil { [] call EEM_fnc_atShare; };
    true
