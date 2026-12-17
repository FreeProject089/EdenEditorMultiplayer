    // Autotest cases AT300-AT311: the fixes for the two-PC run of 2026-12-02 (vehicle group
    // links, merge bulk resolution, layer tombstones, code sync state, environment preview,
    // group cap, safety copy restore), then the intent's saved mission, Save As with no session,
    // create round trips for a trigger, a marker and a module, and the Eden id spaces.
    // Nothing is sent to a server.
    // AT300: only a Group link from a vehicle is derived; a person, a null and other link
    // types are not.
    private _d1 = ["Sync", objNull] call EEM_fnc_connDerived;
    private _d2 = ["Group", objNull] call EEM_fnc_connDerived;
    private _d3 = ["Group", grpNull] call EEM_fnc_connDerived;
    ["AT300.connDerivedGuards", (_d1 isEqualTo false) && {(_d2 isEqualTo false)} && {(_d3 isEqualTo false)}, format ["sync=%1 nullObj=%2 group=%3", _d1, _d2, _d3]] call EEM_fnc_atCheck;

    // AT301: a refused merge leaves counts per kind for the UI.
    private _mf = createHashMapFromArray [["kind", "branch.mergeFailed"], ["from", "test"], ["into", "main"], ["conflicts", [
        createHashMapFromArray [["kind", "entity"], ["ekind", "Object"], ["text", "a"]],
        createHashMapFromArray [["kind", "entity"], ["ekind", "Object"], ["text", "b"]],
        createHashMapFromArray [["kind", "entity"], ["ekind", "Group"], ["text", "c"]],
        createHashMapFromArray [["kind", "mission"], ["text", "d"]]
    ]]];
    private _prevNote = uiNamespace getVariable ["EEM_mergeConflicts", nil];
    private _note = [_mf] call EEM_fnc_mergeConflictsNote;
    private _bk = _note get "byKind";
    ["AT301.mergeConflictsNote", ((_note get "total") == 4) && {(_bk getOrDefault ["Object", 0]) == 2} && {(_bk getOrDefault ["Group", 0]) == 1} && {(_bk getOrDefault ["mission", 0]) == 1}, format ["total=%1 byKind=%2", _note get "total", _bk]] call EEM_fnc_atCheck;
    if (isNil "_prevNote") then { uiNamespace setVariable ["EEM_mergeConflicts", nil]; } else { uiNamespace setVariable ["EEM_mergeConflicts", _prevNote]; };

    // AT302: bulk resolution refuses a side that is neither ours nor theirs (nothing sent).
    private _bad = ["test", "main", "both", []] call EEM_fnc_mergeResolve;
    ["AT302.mergeResolveSide", (_bad isEqualType createHashMap) && {(_bad getOrDefault ["ok", true]) isEqualTo false}, format ["result=%1", _bad]] call EEM_fnc_atCheck;

    // AT303: a layer id removed by a restore is tombstoned for 3 s, other ids are not.
    private _lg = uiNamespace getVariable ["EEM_layersGone", createHashMap];
    _lg set [999999, diag_tickTime];
    uiNamespace setVariable ["EEM_layersGone", _lg];
    private _g1 = [999999] call EEM_fnc_layerGone;
    private _g2 = [999998] call EEM_fnc_layerGone;
    private _g3 = ["x"] call EEM_fnc_layerGone;
    _lg deleteAt 999999;
    ["AT303.layerGone", (_g1 isEqualTo true) && {(_g2 isEqualTo false)} && {(_g3 isEqualTo false)}, format ["gone=%1 other=%2 string=%3", _g1, _g2, _g3]] call EEM_fnc_atCheck;

    // AT304: the code sync state the UI reads has its six fields and a note only when off.
    private _ai = missionNamespace getVariable ["EEM_allowInit", false];
    missionNamespace setVariable ["EEM_allowInit", false];
    private _i0 = call EEM_fnc_codeSyncInfo;
    missionNamespace setVariable ["EEM_allowInit", true];
    private _i1 = call EEM_fnc_codeSyncInfo;
    missionNamespace setVariable ["EEM_allowInit", _ai];
    ["AT304.codeSyncInfo", ((count _i0) >= 6) && {(_i0 select 0) isEqualTo false} && {(_i0 select 5) != ""} && {(_i1 select 0) isEqualTo true} && {(_i1 select 5) == ""}, format ["off=%1 on=%2", _i0, _i1]] call EEM_fnc_atCheck;

    // AT305: the environment preview ignores keys it does not know and badly typed values.
    private _e1 = ["IntelNoSuchKey", 1] call EEM_fnc_envPreview;
    private _e2 = ["IntelRainStart", "wet"] call EEM_fnc_envPreview;
    private _e3 = ["IntelDate", [2035, "x", 1]] call EEM_fnc_envPreview;
    ["AT305.envPreviewGuards", (_e1 isEqualTo false) && {(_e2 isEqualTo false)} && {(_e3 isEqualTo false)}, format ["unknown=%1 rain=%2 date=%3", _e1, _e2, _e3]] call EEM_fnc_atCheck;

    // AT306: the group budget counts a new Eden group on its side, and only there. allGroups
    // holding Eden's own groups is what the budget relies on.
    private _gb0 = call EEM_fnc_groupBudget;
    private _u306 = objNull;
    isNil { _u306 = create3DENEntity ["Object", "B_Soldier_F", [300] call EEM_fnc_atPos]; };
    private _gb1 = call EEM_fnc_groupBudget;
    if (isNull _u306) then {
        ["AT306.groupBudget", false, "create3DENEntity returned nothing", "no test soldier could be created"] call EEM_fnc_atCheck;
    } else {
        isNil { delete3DENEntities [_u306]; };
        private _want306 = _gb0 apply { if ((_x select 0) == "West") then { [_x select 0, (_x select 1) + 1] } else { _x } };
        ["AT306.groupBudget", (_gb1 isEqualTo _want306), format ["before=%1 after one BLUFOR soldier=%2", _gb0, _gb1]] call EEM_fnc_atCheck;
    };

    // AT307: a safety copy is put back as new entities: the copy for this terrain creates its
    // object, an id that does not exist and a copy made on another terrain create nothing.
    // The profile list is put back without saving the profile.
    // AT307b: a copy whose terrain name differs from worldName only by case is this terrain, for
    // the restore as for the panel list (fn_safetyHere; the restore once compared with case).
    private _sv307 = profileNamespace getVariable ["EEM_safetyCopies", nil];
    private _p307 = [301] call EEM_fnc_atPos;
    private _row307 = [0, "Object", "B_Soldier_F", _p307, [0, 0, 0], "", "", "", []];
    private _row307c = [0, "Object", "B_Soldier_F", [302] call EEM_fnc_atPos, [0, 0, 0], "", "", "", []];
    private _wc307 = toUpper worldName;
    if (_wc307 isEqualTo worldName) then { _wc307 = toLower worldName; };
    profileNamespace setVariable ["EEM_safetyCopies", [
        ["at307", 0, "test", worldName, "at307", 1, [_row307]],
        ["at307w", 0, "test", "EEM_noSuchWorld", "at307", 1, [_row307]],
        ["at307c", 0, "test", _wc307, "at307", 1, [_row307c]]
    ]];
    private _o307 = all3DENEntities select 0;
    private _n307 = -1;
    private _nNone = -1;
    private _nWorld = -1;
    private _nCase = -1;
    private _here307 = [];
    isNil {
        _n307 = ["at307"] call EEM_fnc_safetyRestore;
        _nNone = ["safe-none"] call EEM_fnc_safetyRestore;
        _nWorld = ["at307w"] call EEM_fnc_safetyRestore;
        _here307 = ((((["safety.list", createHashMap] call EEM_fnc_panelAct) getOrDefault ["data", createHashMap]) getOrDefault ["copies", []]) select { (_x getOrDefault ["id", ""]) in ["at307w", "at307c"] }) apply { [_x getOrDefault ["id", ""], _x getOrDefault ["here", "missing"]] };
    };
    private _o307c = all3DENEntities select 0;
    isNil { _nCase = ["at307c"] call EEM_fnc_safetyRestore; };
    private _newC307 = (all3DENEntities select 0) select { !(_x in _o307c) };
    private _new307 = _o307c select { !(_x in _o307) };
    private _ok307 = (_n307 == 1) && {(_nNone == 0)} && {(_nWorld == 0)} && {((count _new307) == 1)} && {((typeOf (_new307 select 0)) == "B_Soldier_F")} && {(((getPosATL (_new307 select 0)) distance2D _p307) < 1)};
    ["AT307.safetyRestore", _ok307, format ["restored=%1 unknown id=%2 other terrain=%3 new objects=%4", _n307, _nNone, _nWorld, _new307 apply { typeOf _x }]] call EEM_fnc_atCheck;
    if (_wc307 isEqualTo worldName) then {
        ["AT307b.safetyWorldCase", false, format ["worldName %1 has no letter case to change", worldName], "this terrain name has no letters"] call EEM_fnc_atCheck;
    } else {
        ["AT307b.safetyWorldCase", (_nCase == 1) && {((count _newC307) == 1)} && {((count _here307) == 2)} && {((_here307 findIf { _x isEqualTo ["at307c", true] }) >= 0)} && {((_here307 findIf { _x isEqualTo ["at307w", false] }) >= 0)}, format ["copy world %1 on %2: restored=%3 new=%4 panel here=%5", _wc307, worldName, _nCase, count _newC307, _here307]] call EEM_fnc_atCheck;
    };
    if ((count _newC307) > 0) then { isNil { delete3DENEntities _newC307; }; };
    if ((count _new307) > 0) then { isNil { delete3DENEntities _new307; }; };
    if (isNil "_sv307") then { profileNamespace setVariable ["EEM_safetyCopies", nil]; } else { profileNamespace setVariable ["EEM_safetyCopies", _sv307]; };

    // AT309: the intent's saved mission (launcher fields mission / missionProfile) is read, sets
    // the terrain, plans an open, and is never a folder EEM may overwrite.
    private _ip = ["{""role"":""solo"",""mission"":""Longshot.Altis"",""missionProfile"":""John%20Doe""}"] call EEM_fnc_intentParse;
    private _ipBad = ["{""mission"":""..\\x.Altis""}"] call EEM_fnc_intentParse;
    private _p1 = ["Longshot.Altis", "longshot", "Altis"] call EEM_fnc_intentMissionPlan;
    private _p2 = ["Longshot.Altis", "tempMissionSP", "Altis"] call EEM_fnc_intentMissionPlan;
    private _p3 = ["Longshot.Altis", "Longshot", "Stratis"] call EEM_fnc_intentMissionPlan;
    private _p4 = ["", "x", "Altis"] call EEM_fnc_intentMissionPlan;
    private _keyWas = uiNamespace getVariable ["EEM_intentMissionKey", "-"];
    uiNamespace setVariable ["EEM_intentMissionKey", "longshot.altis"];
    private _hostWas = missionNamespace getVariable ["EEM_mfHost", false];
    missionNamespace setVariable ["EEM_mfHost", true];
    private _own = ["Longshot", "Altis"] call EEM_fnc_localCopyOwned;
    missionNamespace setVariable ["EEM_mfHost", _hostWas];
    uiNamespace setVariable ["EEM_intentMissionKey", _keyWas];
    private _ok129 = ((_ip getOrDefault ["mission", ""]) isEqualTo "Longshot.Altis") && {(_ip getOrDefault ["missionProfile", ""]) isEqualTo "John%20Doe"} && {(_ip getOrDefault ["world", ""]) isEqualTo "Altis"} && {!("mission" in _ipBad)} && {[_p1, _p2, _p3, _p4] isEqualTo ["loaded", "open", "otherWorld", "none"]} && {_own isEqualTo false};
    ["AT309.intentMission", _ok129, format ["parsed=%1 bad=%2 plans=%3 ownedAsHost=%4", _ip getOrDefault ["mission", ""], _ipBad getOrDefault ["mission", ""], [_p1, _p2, _p3, _p4], _own]] call EEM_fnc_atCheck;

    // AT308: "save a copy on this PC" with no session saves nothing and asks nothing.
    private _tg = call EEM_fnc_localCopyTarget;
    if ((_tg select 0) == "") then {
        private _sn = call EEM_fnc_localCopySaveNow;
        ["AT308.localCopySaveNowNoSession", _sn isEqualTo "skip", format ["action=%1", _sn]] call EEM_fnc_atCheck;
    } else {
        ["AT308.localCopySaveNowNoSession", false, format ["target=%1", _tg], "a session is live, Save As would open"] call EEM_fnc_atCheck;
    };
    // AT310: a trigger, a marker and a module placed in Eden each give one entity.create of their
    // kind with a 3-vector rotation (a scalar made the server refuse the trigger), and that same
    // payload applied under a new uuid makes a second entity with the same attributes.
    private _rt130 = {
        params ["_k", "_cls", "_ci", "_sets", "_chk"];
        private _cam = getPosATL get3DENCamera;
        private _p = [(_cam select 0) + 30, (_cam select 1) + 30, 0];
        private _e = create3DENEntity [_k, _cls, _p];
        if (isNil "_e") exitWith { [false, format ["%1: create3DENEntity returned nothing", _k]] };
        if (!([_e] call EEM_fnc_entAlive)) exitWith { [false, format ["%1: create3DENEntity returned a dead entity", _k]] };
        { _e set3DENAttribute _x; } forEach _sets;
        private _rawRot = [_e, "rotation", "nothing"] call EEM_fnc_attrOr;
        diag_log text format ["[EEM-AT] AT310 %1 raw rotation=%2 type=%3 edenId=%4", _k, _rawRot, typeName _rawRot, get3DENEntityID _e];
        private _h = [_e, _ci] call EEM_fnc_hashAny;
        private _u1 = call EEM_fnc_newUuid;
        private _op = ["entity.create", [_u1, _h select 0, _h select 1, _e, _ci]] call EEM_fnc_makeCreateOp;
        private _pl = _op get "payload";
        private _rot = _pl getOrDefault ["rotation", []];
        private _vec = (_rot isEqualType []) && {(count _rot) == 3} && {({_x isEqualType 0} count _rot) == 3};
        private _pl2 = +_pl;
        _pl2 set ["position", (_pl getOrDefault ["position", _p]) vectorAdd [8, 0, 0]];
        private _u2 = call EEM_fnc_newUuid;
        private _d0 = missionNamespace getVariable ["EEM_applyDepth", 0];
        missionNamespace setVariable ["EEM_applyDepth", _d0 + 1];
        [_u2, _pl2] call EEM_fnc_applyCreate;
        missionNamespace setVariable ["EEM_applyDepth", _d0];
        missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.5];
        private _e2 = [_u2] call EEM_fnc_edenAny;
        private _alive = [_e2] call EEM_fnc_entAlive;
        private _diff = [];
        if (_alive) then {
            {
                private _a = [_e, _x, []] call EEM_fnc_attrOr;
                private _b = [_e2, _x, []] call EEM_fnc_attrOr;
                if (!(_a isEqualTo _b)) then { _diff pushBack [_x, _a, _b]; };
            } forEach _chk;
        };
        private _del = [_e];
        if (_alive) then { _del pushBack _e2; };
        delete3DENEntities _del;
        [_u2] call EEM_fnc_forgetEntity;
        private _okK = ((_pl getOrDefault ["kind", ""]) isEqualTo _k);
        private _codeK = (keys (_pl getOrDefault ["attrs", createHashMap])) select {[_x] call EEM_fnc_isCodeKey};
        if ("init" in (keys _pl)) then { _codeK pushBack "init"; };
        private _okC = ((count _codeK) == 0) || {(missionNamespace getVariable ["EEM_allowInit", false]) isEqualTo true};
        [(_okK && {_vec} && {_alive} && {_okC} && {(count _diff) == 0}), format ["kind=%1 class=%2 rot=%3 attrs=%4 copy=%5 diff=%6 codeKeys=%7", _pl getOrDefault ["kind", ""], _pl getOrDefault ["class", ""], _rot, keys (_pl getOrDefault ["attrs", createHashMap]), _alive, _diff, _codeK]]
    };
    private _r130a = ["Trigger", "EmptyDetector", 2, [["rotation", 30], ["size3", [60, 30, -1]], ["IsRectangle", true], ["ActivationBy", "WEST"], ["activationType", 1], ["timeout", [5, 10, 20]], ["text", "EEM AT310"]], ["size3", "IsRectangle", "ActivationBy", "activationType", "timeout", "text", "rotation"]] call _rt130;
    ["AT310a.triggerCreateRoundTrip", _r130a select 0, _r130a select 1] call EEM_fnc_atCheck;
    private _r130b = ["Marker", "mil_dot", 5, [["rotation", 30], ["text", "EEM AT310"]], ["text", "markerType", "rotation"]] call _rt130;
    ["AT310b.markerCreateRoundTrip", _r130b select 0, _r130b select 1] call EEM_fnc_atCheck;
    private _r130c = ["Logic", "Logic", 3, [["rotation", [0, 0, 30]]], ["rotation"]] call _rt130;
    ["AT310c.moduleCreateRoundTrip", _r130c select 0, _r130c select 1] call EEM_fnc_atCheck;
    // AT310d: a trigger whose only non-default attributes are code still gives a create with code
    // sync off; the code keys are left out of it (the server refuses a whole op that carries code).
    private _ai130 = missionNamespace getVariable ["EEM_allowInit", false];
    missionNamespace setVariable ["EEM_allowInit", false];
    private _r130d = ["Trigger", "EmptyDetector", 2, [["condition", "true && {true}"], ["onActivation", "systemChat str 130"]], ["rotation", "size3"]] call _rt130;
    missionNamespace setVariable ["EEM_allowInit", _ai130];
    ["AT310d.codeOnlyTriggerCreate", _r130d select 0, _r130d select 1] call EEM_fnc_atCheck;

    // AT311: Eden id spaces per category, measured and logged; one id used by two categories
    // would make fn_snapshotLocal keep them apart (COLLISION line).
    private _all131 = all3DENEntities;
    private _seen131 = createHashMap;
    private _dup131 = [];
    private _rng131 = [];
    for "_ci" from 0 to ((count _all131) - 1) do {
        private _ids = [];
        private _lst = _all131 select _ci;
        if (_lst isEqualType []) then {
            {
                private _id = -1;
                if (_x isEqualType 0) then { _id = _x; } else { _id = get3DENEntityID _x; };
                if (_id isEqualType 0) then {
                    _ids pushBack _id;
                    private _was = _seen131 getOrDefault [_id, -1];
                    if ((_was >= 0) && {_was != _ci}) then { _dup131 pushBack [_id, _was, _ci]; };
                    _seen131 set [_id, _ci];
                };
            } forEach _lst;
        };
        if ((count _ids) > 0) then { _rng131 pushBack [_ci, count _ids, selectMin _ids, selectMax _ids]; } else { _rng131 pushBack [_ci, 0]; };
    };
    diag_log text format ["[EEM-AT] AT311 Eden id spaces [catIndex, count, min, max]: %1 shared=%2", _rng131, _dup131];
    ["AT311.edenIdSpaces", (count _dup131) == 0, format ["spaces=%1 shared=%2", _rng131, _dup131]] call EEM_fnc_atCheck;
    true
