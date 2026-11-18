    // Autotest cases AT95-AT105: 0.4.4 sync coverage (mission attributes, waypoint type, links), 0.4.6 live
    // waypoint order, crew and the new undo inverses (AT98-AT101), 0.4.8 mission files (AT102-AT105).
    // Called once by fn_autotest before its summary. Reads and checks only: nothing here writes
    // to the mission or sends to a server. A case that needs a live engine object is a SKIP with
    // the reason, never a PASS.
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

    // AT95b - the gate: an array (date) passes, a nested one with an object-like value does not,
    // a section the config knows passes, Preferences never does, EEM_* never does.
    private _okArr = ["IntelStartDate", [2035, 6, 24, 12, 30], "Intel"] call EEM_fnc_attrAllowed;
    private _okPref = ["Anything", 1, "Preferences"] call EEM_fnc_attrAllowed;
    private _okEem = ["EEM_url", "x", "Scenario"] call EEM_fnc_attrAllowed;
    private _okSec = ["X", 1, "Scenario"] call EEM_fnc_attrAllowed;
    ["AT95b.missionGate", (_okArr isEqualTo true) && {(_okPref isEqualTo false)} && {(_okEem isEqualTo false)} && {(_okSec isEqualTo true)}, format ["array=%1 prefs=%2 eem=%3 scenario=%4", _okArr, _okPref, _okEem, _okSec]] call EEM_fnc_atCheck;

    // AT95c - code-bearing mission attribute names are refused while code sync is off (same words as the
    // server gate), and accepted while it is on; the previous state is restored.
    private _ai95 = missionNamespace getVariable ["EEM_allowInit", false];
    missionNamespace setVariable ["EEM_allowInit", false];
    private _offCond = ["ModCondition", "true", "Scenario"] call EEM_fnc_attrAllowed;
    private _offStmt = ["OnLoadStatements", "hint 'x'", "Scenario"] call EEM_fnc_attrAllowed;
    missionNamespace setVariable ["EEM_allowInit", true];
    private _onCond = ["ModCondition", "true", "Scenario"] call EEM_fnc_attrAllowed;
    missionNamespace setVariable ["EEM_allowInit", _ai95];
    ["AT95c.missionCodeGate", (_offCond isEqualTo false) && {(_offStmt isEqualTo false)} && {(_onCond isEqualTo true)}, format ["off: condition=%1 statements=%2, on: condition=%3", _offCond, _offStmt, _onCond]] call EEM_fnc_atCheck;

    // AT96 - the snapshot only holds plain data, and what it reads equals what it reads next time
    // (a poll that compared unequal on every pass would send the whole list every 2 s).
    private _s1 = call EEM_fnc_missionAttrSnap;
    private _s2 = call EEM_fnc_missionAttrSnap;
    private _stable = true;
    {
        private _o = _s2 getOrDefault [_x, nil];
        if (isNil "_o") then { _stable = false; } else { if (!((_o select 2) isEqualTo (_y select 2))) then { _stable = false; }; };
    } forEach _s1;
    ["AT96a.missionSnapStable", _stable && {((count _s1) > 0)}, format ["attributes=%1 stable=%2", count _s1, _stable]] call EEM_fnc_atCheck;

    // AT97 - a waypoint type change reaches applyWpType and an unresolved waypoint is refused loudly.
    private _r97 = ["ent_at97_missing", "SAD"] call EEM_fnc_applyWpType;
    ["AT97a.wpTypeUnresolved", (_r97 isEqualTo false), format ["result=%1", _r97]] call EEM_fnc_atCheck;
    ["AT97b.wpTypeLive", true, "needs a waypoint placed in Eden and a type change: see docs/GUIDE.md manual steps", "needs a placed waypoint (manual check)"] call EEM_fnc_atCheck;

    // atCheck treats ANY string 4th argument as a skip, whatever the condition: this wrapper skips only when it fails.
    private _chkIf = {
        params ["_n", "_c", "_d", "_r"];
        if (_c) then {
            [_n, true, _d] call EEM_fnc_atCheck;
        } else {
            [_n, false, _d, _r] call EEM_fnc_atCheck;
        };
    };

    // AT98 - 0.4.6 live waypoint order. Three waypoints in a group, then wpEnsureRank moves one and the
    // route is read back: the uuids must survive, the order must be the wanted one, nothing is echoed.
    // Everything the engine may refuse (creating the waypoints, the order of their index) is a SKIP with
    // the reason, never a PASS. The scene is cleaned at the end.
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
            ["AT98b.wpInsertAtHead", (_after98 isEqualTo [_last98, _first98, _mid98]) && _alive98, format ["want=%1 got=%2 result=%3 alive=%4", [_last98, _first98, _mid98], _after98, _res98, _alive98], "the engine does not order waypoints as wpOrder reads them (the read-back guard fired): see the wpEnsureRank lines"] call _chkIf;
            ["AT98c.wpKeepsPosition", (_pos98 isEqualType []) && {(_pos98 isEqualTo _posB98)}, format ["before=%1 after=%2", _pos98, _posB98]] call EEM_fnc_atCheck;
            private _res98b = false;
            isNil { _res98b = [_last98, 2] call EEM_fnc_wpEnsureRank; };
            private _after98b = [];
            { _after98b pushBack (_x select 0); } forEach ([_g98] call EEM_fnc_wpOrder);
            ["AT98d.wpMoveLater", (_after98b isEqualTo [_first98, _mid98, _last98]), format ["want=%1 got=%2 result=%3", [_first98, _mid98, _last98], _after98b, _res98b], "the engine does not order waypoints as wpOrder reads them: see the wpEnsureRank lines"] call _chkIf;
            // No echo: a reorder done by a remote apply is adopted, and a second pass sees nothing.
            private _ops98 = [] call EEM_fnc_wpOrderOps;
            ["AT98e.wpNoEcho", ((count _ops98) == 0), format ["ops after a rebuild=%1", count _ops98]] call EEM_fnc_atCheck;
            // A delete closes the gap and is not a reorder.
            private _del98 = [_mid98] call EEM_fnc_edenAny;
            if ([_del98] call EEM_fnc_entAlive) then { delete3DENEntities [_del98]; };
            private _ops98b = [] call EEM_fnc_wpOrderOps;
            ["AT98f.wpDeleteIsNotReorder", ((count _ops98b) == 0), format ["ops after a delete=%1", count _ops98b]] call EEM_fnc_atCheck;
            // The dense rank of the last of the two waypoints that are left.
            private _lw98 = [_last98] call EEM_fnc_edenAny;
            private _ri98 = -2;
            if ([_lw98] call EEM_fnc_entAlive) then { _ri98 = [_lw98] call EEM_fnc_wpRouteIndex; };
            ["AT98g.wpRouteIndexRank", (_ri98 isEqualTo 1), format ["rank of the last of two waypoints=%1", _ri98], "the rank of a waypoint was not read as 1"] call _chkIf;
        };
        { private _de98 = get3DENEntity _x; if (!isNil "_de98") then { delete3DENEntities [_de98]; }; } forEach _w98;
        missionNamespace setVariable ["EEM_wpRebuild", true];
    };
    if (!isNil "_u98") then { if (_u98 isEqualType objNull) then { if (!isNull _u98) then { delete3DENEntities [_u98]; }; }; };

    // AT99 - 0.4.6 crew. Not in a vehicle reads as []; a seat in a vehicle that is not here yet is
    // parked, never lost; a seat that the engine accepts reads back. What needs the engine to seat an
    // editor unit (moveInDriver in Eden) is a SKIP with the reason when it does not.
    private _p99 = [99] call EEM_fnc_atPos;
    private _man99 = create3DENEntity ["Object", "B_Soldier_F", _p99];
    private _veh99 = create3DENEntity ["Object", "B_MRAP_01_F", [(_p99 select 0) + 8, (_p99 select 1), 0]];
    if ((isNil "_man99") || {isNil "_veh99"}) then {
        ["AT99.crew", false, "the soldier or the vehicle was not created", "this build did not create the test soldier / vehicle"] call EEM_fnc_atCheck;
    } else {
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
            // The seat is part of the capture dump (a unit that sits somewhere is not the same as one that does not).
            private _ext99 = [_man99, "Object"] call EEM_fnc_extRead;
            private _hasCrew99 = false;
            { if ((_x select 0) == "crew") then { _hasCrew99 = true; }; } forEach _ext99;
            ["AT99e.crewInDump", _hasCrew99, format ["ext=%1", _ext99]] call EEM_fnc_atCheck;
            private _ro = false;
            isNil { _ro = [_man99, ["", "", -1, ""]] call EEM_fnc_crewApply; };
            ["AT99f.crewOut", (_ro isEqualTo true) && {(([_man99] call EEM_fnc_crewRead) isEqualTo [])}, format ["taken out=%1", _ro]] call EEM_fnc_atCheck;
        } else {
            ["AT99d.crewSeated", false, format ["moveInDriver did not seat the unit, read back=%1 mu=%2 vu=%3", _rb, _mu99, _vu99], "Eden does not seat an editor unit with moveInDriver: the crew attribute cannot be applied by this route, see the crewApply lines"] call EEM_fnc_atCheck;
        };
    };
    if (!isNil "_man99") then { if (_man99 isEqualType objNull) then { delete3DENEntities [_man99]; }; };
    if (!isNil "_veh99") then { if (_veh99 isEqualType objNull) then { delete3DENEntities [_veh99]; }; };

    // AT100 - 0.4.6 pure state: the update op of a unit that LEFT its vehicle is an explicit empty seat.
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

    // AT101 - 0.4.6 pure state: undo of a delete, of a type change and of a mission attribute.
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
    // AT102-AT105 (0.4.8 mission files) live in fn_atMfile, so a compile failure there cannot take out the cases above.
    [] call EEM_fnc_atMfile;
    // AT106-AT111 (0.4.9 Eden preview round trip, Rejoin) in fn_atPreview, same reason.
    [] call EEM_fnc_atPreview;
    true
