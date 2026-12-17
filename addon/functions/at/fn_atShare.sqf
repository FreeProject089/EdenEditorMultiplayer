    // Autotest cases AT350-AT359: what a mission maker writes outside the 3D scene (briefing,
    // Intel, Multiplayer, garbage collection, mod mission attributes under the code gate), the
    // editor preferences one player may offer another (fn_eprefItems .. fn_eprefAnswer), and the
    // count watch seeing layers and comments (fn_countSig), and the connection kinds besides Sync.
    // Called unscheduled by fn_atCoverage (isNil): the frame pump cannot capture or send between a
    // change and its check. Nothing is sent: captured ops are only inspected, remote ops are applied
    // here. Every value changed is put back, the mission attributes, this PC's editor preferences
    // and the profile variables of the preferences offer included. Locals declared up front (4.15).
    private _sv = [];
    private _list = [];
    private _miss = [];
    private _perSec = createHashMap;
    private _old = nil;
    private _new = nil;
    private _rb = nil;
    private _ops = [];
    private _hit = [];
    private _bReady = missionNamespace getVariable ["EEM_missionReady", false];
    private _bBase = +(missionNamespace getVariable ["EEM_missionBaseline", createHashMap]);
    private _allow0 = missionNamespace getVariable ["EEM_allowInit", false];
    private _codes = [];
    private _okOn = 0;
    private _offOk = 0;
    private _sec = "";
    private _key = "";
    private _dot = 0;
    private _res = [];
    private _loc = createHashMap;
    private _rows = [];
    private _st = createHashMap;
    private _alt = nil;
    private _w1 = false;
    private _w2 = false;
    private _ro = [];
    private _absent = [];
    private _rw = [];
    private _sig0 = [];
    private _sig1 = [];
    private _sig2 = [];
    private _lid = -1;
    private _cm = objNull;
    private _m = createHashMap;
    private _p = [];
    private _bk = [];
    private _pv = [];
    private _u359 = objNull;
    private _t359 = objNull;
    private _m359 = "";
    private _w359 = [];
    private _profPend = uiNamespace getVariable ["EEM_eprefPending", []];
    private _profRef = profileNamespace getVariable ["EEM_eprefRefused", []];
    private _profBak = profileNamespace getVariable ["EEM_eprefBackups", []];
    private _profOff = profileNamespace getVariable ["EEM_eprefOffersOff", false];
    // Puts the mission baseline back as it was, so the next poll neither sends nor misses anything.
    // A copy each time: captureMission and applyMissionAttr change the live map in place.
    private _baseBack = {
        missionNamespace setVariable ["EEM_missionBaseline", +_bBase];
        missionNamespace setVariable ["EEM_missionReady", _bReady];
    };

    // AT350 - every vanilla section of Cfg3DEN >> Mission a mission maker fills (Attributes >
    // General, Intel, Multiplayer, Garbage collection) is in the synced list, Preferences is not.
    // The names are the briefing and settings, from the 3den.pbo config dump.
    _list = call EEM_fnc_missionAttrList;
    { _perSec set [(_x select 0), (_perSec getOrDefault [(_x select 0), 0]) + 1]; } forEach _list;
    {
        _sv = _x;
        if ((_list findIf { ((_x select 0) == (_sv select 0)) && {(toLower (_x select 1)) == (toLower (_sv select 1))} }) < 0) then { _miss pushBack ((_sv select 0) + "." + (_sv select 1)); };
    } forEach [
        ["Scenario", "IntelBriefingName"], ["Scenario", "Author"], ["Scenario", "OverviewText"], ["Scenario", "OverviewPicture"],
        ["Scenario", "LoadScreen"], ["Scenario", "OnLoadMission"], ["Scenario", "Briefing"], ["Scenario", "Debriefing"],
        ["Intel", "IntelDate"], ["Intel", "IntelTime"], ["Intel", "IntelWeatherForecast"], ["Intel", "IntelWindDirectionForecast"],
        ["Multiplayer", "GameType"], ["Multiplayer", "MaxPlayers"], ["Multiplayer", "IntelOverviewText"], ["Multiplayer", "RespawnTemplates"],
        ["Multiplayer", "ReviveMode"], ["Multiplayer", "ReviveBleedOutDelay"],
        ["GarbageCollection", "MinPlayerDistance"], ["GarbageCollection", "CorpseManagerMode"], ["GarbageCollection", "WreckLimit"], ["GarbageCollection", "DynSimEnabled"]
    ];
    diag_log text format ["[EEM-AT] AT350 measure: %1 mission attributes listed, per section %2", count _list, _perSec];
    ["AT350.briefingSectionsListed", ((count _miss) == 0) && {!("Preferences" in _perSec)}, format ["missing=%1 preferencesListed=%2", _miss, "Preferences" in _perSec]] call EEM_fnc_atCheck;

    // AT351 - a Garbage collection value changed here is captured as a mission.attribute op
    // (section GarbageCollection, the new value). Put back after.
    if (!_bReady) then { call EEM_fnc_captureMission; };
    _old = "GarbageCollection" get3DENMissionAttribute "CorpseLimit";
    if (isNil "_old") then { _old = "nil"; };
    if (!(_old isEqualType 0)) then {
        ["AT351.garbageCaptured", false, format ["CorpseLimit reads %1", _old], "CorpseLimit reads no number in this build"] call EEM_fnc_atCheck;
    } else {
        call EEM_fnc_captureMission;
        _new = _old + 7;
        "GarbageCollection" set3DENMissionAttribute ["CorpseLimit", _new];
        _rb = "GarbageCollection" get3DENMissionAttribute "CorpseLimit";
        if (isNil "_rb") then { _rb = "nil"; };
        _ops = call EEM_fnc_captureMission;
        _hit = _ops select { (((_x get "payload") getOrDefault ["section", ""]) == "GarbageCollection") && {(((_x get "payload") getOrDefault ["key", ""]) == "CorpseLimit")} && {(((_x get "payload") getOrDefault ["value", -1]) isEqualTo _new)} };
        "GarbageCollection" set3DENMissionAttribute ["CorpseLimit", _old];
        if (!(_rb isEqualTo _new)) then {
            ["AT351.garbageCaptured", false, format ["wrote %1, reads %2", _new, _rb], "set3DENMissionAttribute did not keep the value in this unsaved mission (AGENTS.md 4.9)"] call EEM_fnc_atCheck;
        } else {
            ["AT351.garbageCaptured", (count _hit) == 1, format ["ops=%1 matching=%2", count _ops, count _hit]] call EEM_fnc_atCheck;
        };
    };
    call _baseBack;

    // AT352 - a remote Multiplayer value (revive mode, summary text) is written here and reads back.
    _old = "Multiplayer" get3DENMissionAttribute "IntelOverviewText";
    if (isNil "_old") then { _old = ""; };
    [createHashMapFromArray [["section", "Multiplayer"], ["key", "IntelOverviewText"], ["value", "EEM AT352"]]] call EEM_fnc_applyMissionAttr;
    _rb = "Multiplayer" get3DENMissionAttribute "IntelOverviewText";
    if (isNil "_rb") then { _rb = "nil"; };
    _sv = "Multiplayer" get3DENMissionAttribute "ReviveMode";
    if (isNil "_sv") then { _sv = "nil"; };
    _res = [_rb];
    if (_sv isEqualType 0) then {
        _new = [1, 0] select (_sv == 1);
        [createHashMapFromArray [["section", "Multiplayer"], ["key", "ReviveMode"], ["value", _new]]] call EEM_fnc_applyMissionAttr;
        _rb = "Multiplayer" get3DENMissionAttribute "ReviveMode";
        if (isNil "_rb") then { _rb = "nil"; };
        _res pushBack (_rb isEqualTo _new);
        "Multiplayer" set3DENMissionAttribute ["ReviveMode", _sv];
    } else {
        _res pushBack true;
    };
    "Multiplayer" set3DENMissionAttribute ["IntelOverviewText", _old];
    call _baseBack;
    if (!((_res select 0) isEqualTo "EEM AT352")) then {
        ["AT352.multiplayerApplied", false, format ["summary reads %1", _res select 0], "set3DENMissionAttribute did not keep the value in this unsaved mission (AGENTS.md 4.9)"] call EEM_fnc_atCheck;
    } else {
        ["AT352.multiplayerApplied", (_res select 1) isEqualTo true, format ["summary %1, revive mode was %2, written back %3", _res select 0, _sv, _res select 1]] call EEM_fnc_atCheck;
    };

    // AT353 - the code-editor mission attributes (3den Enhanced's event handler fields and the like:
    // 53 were refused on a PC with script sharing off on 2026-12-14) pass the gate with allow init
    // code on, and are all refused with it off.
    _codes = keys (missionNamespace getVariable ["EEM_missionCodeAttrs", createHashMap]);
    missionNamespace setVariable ["EEM_allowInit", true];
    {
        _dot = _x find ".";
        _sec = _x select [0, _dot];
        _key = _x select [_dot + 1];
        if ([_key, "hint 'EEM AT353'", _sec] call EEM_fnc_attrAllowed) then { _okOn = _okOn + 1; };
    } forEach _codes;
    missionNamespace setVariable ["EEM_allowInit", false];
    {
        _dot = _x find ".";
        _sec = _x select [0, _dot];
        _key = _x select [_dot + 1];
        if (!([_key, "hint 'EEM AT353'", _sec] call EEM_fnc_attrAllowed)) then { _offOk = _offOk + 1; };
    } forEach _codes;
    missionNamespace setVariable ["EEM_allowInit", _allow0];
    diag_log text format ["[EEM-AT] AT353 measure: %1 code-editor mission attributes, %2 with 'enh_' in the name", count _codes, count (_codes select { (_x find "enh_") >= 0 })];
    if ((count _codes) == 0) then {
        ["AT353.codeAttrsPassWithInit", false, "no code-editor mission attribute found", "the config walk found no code-editor mission attribute"] call EEM_fnc_atCheck;
    } else {
        ["AT353.codeAttrsPassWithInit", (_okOn == (count _codes)) && {_offOk == (count _codes)}, format ["%1 attributes: %2 pass with allow init on, %3 refused with it off", count _codes, _okOn, _offOk]] call EEM_fnc_atCheck;
    };

    // AT354 - with allow init code on, a remote code attribute of the mission (Scenario Init) is written.
    _old = "Scenario" get3DENMissionAttribute "Init";
    if (isNil "_old") then { _old = ""; };
    missionNamespace setVariable ["EEM_allowInit", true];
    [createHashMapFromArray [["section", "Scenario"], ["key", "Init"], ["value", "// EEM AT354"]]] call EEM_fnc_applyMissionAttr;
    missionNamespace setVariable ["EEM_allowInit", _allow0];
    _rb = "Scenario" get3DENMissionAttribute "Init";
    if (isNil "_rb") then { _rb = "nil"; };
    "Scenario" set3DENMissionAttribute ["Init", _old];
    call _baseBack;
    if (_rb isEqualTo "// EEM AT354") then {
        ["AT354.codeAttrAppliedWithInit", true, "Scenario Init written and read back"] call EEM_fnc_atCheck;
    } else {
        // Tell a refusal from an engine that keeps nothing unsaved (4.9): write it directly once.
        "Scenario" set3DENMissionAttribute ["Init", "// EEM AT354 direct"];
        _sv = "Scenario" get3DENMissionAttribute "Init";
        if (isNil "_sv") then { _sv = "nil"; };
        "Scenario" set3DENMissionAttribute ["Init", _old];
        ["AT354.codeAttrAppliedWithInit", false, format ["reads %1, a direct write reads %2", _rb, _sv], (["", "set3DENMissionAttribute did not keep a direct write either (AGENTS.md 4.9)"] select (!(_sv isEqualTo "// EEM AT354 direct")))] call EEM_fnc_atCheck;
    };

    // AT355 - every editor preference EEM may carry is measured: read, write another value, read
    // back, put the first value back (AGENTS.md 4.20). One that reads but does not write fails here
    // and must leave fn_eprefItems. The log line lists each item's verdict for the docs.
    _loc = call EEM_fnc_eprefRead;
    {
        _key = _x select 0;
        _old = _loc getOrDefault [_key, nil];
        if (isNil "_old") then {
            _absent pushBack _key;
        } else {
            _alt = _old;
            if ((_x select 1) == "grid") then { _alt = [_old * 2, _old / 2] select (_old >= 16); };
            if ((_x select 1) == "toggle") then { _alt = 1 - _old; };
            if (((_x select 1) == "pref") && {_old isEqualType true}) then { _alt = !_old; };
            if (((_x select 1) == "pref") && {_old isEqualType 0}) then { _alt = [1, 2] select (_old == 1); };
            // A grid step must leave its grid switch as it was (fn_eprefWrite puts it back when Eden's
            // onGridChange forced it on): the switch is read around the two writes and logged.
            _sec = ["", "MoveGridToggle", "RotateGridToggle", "ScaleGridToggle"] select ((["gridT", "gridR", "gridS"] find _key) + 1);
            _sig0 = -9;
            if (_sec != "") then { _sig0 = get3DENActionState _sec; };
            _w1 = [_key, _alt] call EEM_fnc_eprefWrite;
            _w2 = [_key, _old] call EEM_fnc_eprefWrite;
            _sig1 = -9;
            if (_sec != "") then { _sig1 = get3DENActionState _sec; };
            if (_sec != "") then { diag_log text format ["[EEM-AT] AT355 measure: %1 switch %2 before %3, after %4", _key, _sec, _sig0, _sig1]; };
            if (_w1 && {_w2} && {_sig0 isEqualTo _sig1}) then { _rw pushBack _key; } else { _ro pushBack [_key, _w1, _w2, _sig0, _sig1]; };
        };
    } forEach (call EEM_fnc_eprefItems);
    diag_log text format ["[EEM-AT] AT355 measure: read and write %1; read only, not put back or switch moved [id, wrote, putBack, switchBefore, switchAfter] %2; not readable %3", _rw, _ro, _absent];
    if ((count _rw) == 0) then {
        ["AT355.editorPrefsReadWrite", false, format ["absent=%1 failed=%2", _absent, _ro], (["", "no editor preference reads here (Eden toolbar not set up)"] select ((count _ro) == 0))] call EEM_fnc_atCheck;
    } else {
        ["AT355.editorPrefsReadWrite", ((count _ro) == 0) && {"gridT" in _rw}, format ["rw=%1 failed=%2 absent=%3", count _rw, _ro, _absent]] call EEM_fnc_atCheck;
    };

    // AT356 - the change list of an offer (pure): only known items, of the right shape and type,
    // that differ from this PC's value; junk and unknown ids never reach the screen.
    _rows = [createHashMapFromArray [["gridT", 1], ["gridTOn", 1], ["gridS", 1], ["camATL", false]], [["gridT", 0.5], ["gridTOn", 1], ["camATL", true], ["bogus", 3], ["gridR", 15], "junk", ["gridS", -1]]] call EEM_fnc_eprefDiff;
    ["AT356.offerDiff", _rows isEqualTo [["gridT", 1, 0.5], ["camATL", false, true]], format ["rows=%1", _rows]] call EEM_fnc_atCheck;

    // AT357 - an offer through the client's dispatch: waits without writing anything, Accept writes
    // and keeps a backup, Put my preferences back restores, Not now and Never are not asked again,
    // muted offers are dropped. Profile variables and the grid step are put back at the end.
    _old = (call EEM_fnc_eprefRead) getOrDefault ["gridT", nil];
    if (isNil "_old") then {
        { [_x, false, "gridT reads nothing", "the move grid step reads nothing here (see AT355)"] call EEM_fnc_atCheck; } forEach ["AT357a.offerWaits", "AT357b.acceptWritesAndBacksUp", "AT357c.restorePutsBack", "AT357d.refusedNotAskedAgain", "AT357e.mutedDropped"];
    } else {
        profileNamespace setVariable ["EEM_eprefOffersOff", false];
        profileNamespace setVariable ["EEM_eprefRefused", []];
        profileNamespace setVariable ["EEM_eprefBackups", []];
        uiNamespace setVariable ["EEM_eprefPending", []];
        _alt = [_old * 2, _old / 2] select (_old >= 16);
        _m = createHashMapFromArray [["v", 1], ["kind", "prefs.state"], ["clientId", "at357peer"], ["name", "AT357 peer"], ["items", [["gridT", _alt]]]];
        [_m] call EEM_fnc_dispatchMsg;
        _p = uiNamespace getVariable ["EEM_eprefPending", []];
        _rb = (call EEM_fnc_eprefRead) getOrDefault ["gridT", -1];
        ["AT357a.offerWaits", ((count _p) >= 4) && {_rb isEqualTo _old}, format ["pending=%1 gridT=%2 (was %3)", (count _p) >= 4, _rb, _old]] call EEM_fnc_atCheck;
        ["accept"] call EEM_fnc_eprefAnswer;
        _rb = (call EEM_fnc_eprefRead) getOrDefault ["gridT", -1];
        _bk = profileNamespace getVariable ["EEM_eprefBackups", []];
        _pv = (_bk param [0, []]) param [2, []];
        ["AT357b.acceptWritesAndBacksUp", ((abs (_rb - _alt)) < 0.001) && {(count _bk) == 1} && {((_bk select 0) param [1, ""]) == "AT357 peer"} && {(_pv findIf { (_x select 0) == "gridT" }) >= 0}, format ["gridT=%1 want %2 backups=%3", _rb, _alt, _bk]] call EEM_fnc_atCheck;
        ["restore"] call EEM_fnc_eprefAnswer;
        _rb = (call EEM_fnc_eprefRead) getOrDefault ["gridT", -1];
        ["AT357c.restorePutsBack", ((abs (_rb - _old)) < 0.001) && {(count (profileNamespace getVariable ["EEM_eprefBackups", []])) == 0}, format ["gridT=%1 want %2", _rb, _old]] call EEM_fnc_atCheck;
        // Not now: the same offer is dropped next time. Never: a different offer from that player too.
        [_m] call EEM_fnc_dispatchMsg;
        ["later"] call EEM_fnc_eprefAnswer;
        [_m] call EEM_fnc_dispatchMsg;
        _res = [(count (uiNamespace getVariable ["EEM_eprefPending", []])) == 0];
        _m set ["items", [["gridT", _old + 0.25]]];
        [_m] call EEM_fnc_dispatchMsg;
        _res pushBack ((count (uiNamespace getVariable ["EEM_eprefPending", []])) >= 4);
        ["never"] call EEM_fnc_eprefAnswer;
        _m set ["items", [["gridT", _old + 0.5]]];
        [_m] call EEM_fnc_dispatchMsg;
        _res pushBack ((count (uiNamespace getVariable ["EEM_eprefPending", []])) == 0);
        ["AT357d.refusedNotAskedAgain", _res isEqualTo [true, true, true], format ["sameAfterNotNowDropped, otherOfferWaits, afterNeverDropped = %1", _res]] call EEM_fnc_atCheck;
        // Muted: a fresh player's offer is dropped without a notice.
        profileNamespace setVariable ["EEM_eprefOffersOff", true];
        _m set ["clientId", "at357other"];
        _m set ["name", "AT357 other"];
        [_m] call EEM_fnc_dispatchMsg;
        _rb = (call EEM_fnc_eprefRead) getOrDefault ["gridT", -1];
        ["AT357e.mutedDropped", ((count (uiNamespace getVariable ["EEM_eprefPending", []])) == 0) && {(abs (_rb - _old)) < 0.001}, format ["gridT=%1 (was %2)", _rb, _old]] call EEM_fnc_atCheck;
        ["gridT", _old] call EEM_fnc_eprefWrite;
    };
    uiNamespace setVariable ["EEM_eprefPending", _profPend];
    profileNamespace setVariable ["EEM_eprefRefused", _profRef];
    profileNamespace setVariable ["EEM_eprefBackups", _profBak];
    profileNamespace setVariable ["EEM_eprefOffersOff", _profOff];
    saveProfileNamespace;

    // AT358 - the count watch's signature changes when a layer is added and comes back when it is
    // removed, so a tool that does that with no history entry still arms the capture.
    _sig0 = call EEM_fnc_countSig;
    _lid = (-1) add3DENLayer "EEM AT358";
    if (isNil "_lid") then { _lid = -1; };
    if (!(_lid isEqualType 0)) then { _lid = -1; };
    _sig1 = call EEM_fnc_countSig;
    if (_lid >= 0) then { remove3DENLayer _lid; };
    _sig2 = call EEM_fnc_countSig;
    if (_lid < 0) then {
        ["AT358a.countWatchLayer", false, "add3DENLayer returned no id", "this build did not create the test layer"] call EEM_fnc_atCheck;
    } else {
        ["AT358a.countWatchLayer", ((count _sig1) == 8) && {!((_sig1 select 6) isEqualTo (_sig0 select 6))} && {_sig2 isEqualTo _sig0}, format ["before %1, with the layer %2, after %3", _sig0, _sig1, _sig2]] call EEM_fnc_atCheck;
    };
    // AT358b - the same for an editor comment (index 7).
    _sig0 = call EEM_fnc_countSig;
    _cm = create3DENEntity ["Comment", "", ([358] call EEM_fnc_atPos)];
    if (isNil "_cm") then { _cm = -1; };
    _sig1 = call EEM_fnc_countSig;
    if ((_cm isEqualType 0) && {_cm >= 0}) then { delete3DENEntities [_cm]; };
    _sig2 = call EEM_fnc_countSig;
    if (!((_cm isEqualType 0) && {_cm >= 0})) then {
        ["AT358b.countWatchComment", false, format ["create3DENEntity Comment gave %1", _cm], "this build did not create the test comment"] call EEM_fnc_atCheck;
    } else {
        ["AT358b.countWatchComment", (!((_sig1 select 7) isEqualTo (_sig0 select 7))) && {_sig2 isEqualTo _sig0}, format ["before %1, with the comment %2, after %3", _sig0, _sig1, _sig2]] call EEM_fnc_atCheck;
    };

    // AT359 - the other Eden connection kinds (protocol.md): TriggerOwner (trigger to unit),
    // RandomStart (unit to marker) and WaypointActivation (waypoint to trigger) are captured by
    // connKeys, like Sync in AT316. Judged only when Eden holds the link (the case is the capture,
    // not add3DENConnection); the direction Eden stores is logged for the docs.
    _p = [];
    _sv = [359] call EEM_fnc_atPos;
    _u359 = create3DENEntity ["Object", "B_Soldier_F", _sv];
    if (isNil "_u359") then { _u359 = objNull; };
    _t359 = create3DENEntity ["Trigger", "EmptyDetector", [(_sv select 0) + 6, (_sv select 1), 0]];
    if (isNil "_t359") then { _t359 = objNull; };
    _m359 = create3DENEntity ["Marker", "mil_dot", [(_sv select 0), (_sv select 1) + 6, 0]];
    if (isNil "_m359") then { _m359 = ""; };
    if (!(_m359 isEqualType "")) then { _m359 = ""; };
    _w359 = [];
    if (!isNull _u359) then {
        _w359 = (group _u359) create3DENEntity ["Waypoint", "Move", [(_sv select 0) + 6, (_sv select 1) + 6, 0]];
        if (isNil "_w359") then { _w359 = []; };
    };
    if ((isNull _u359) || {isNull _t359} || {_m359 == ""} || {(count _w359) != 2}) then {
        { ["AT359" + _x, false, format ["unit %1 trigger %2 marker '%3' waypoint %4", !isNull _u359, !isNull _t359, _m359, _w359], "this build did not create the test unit, trigger, marker or waypoint"] call EEM_fnc_atCheck; } forEach ["a.triggerOwner", "b.randomStart", "c.waypointActivation"];
    } else {
        call EEM_fnc_snapshotLocal;
        add3DENConnection ["TriggerOwner", [_t359], _u359];
        add3DENConnection ["RandomStart", [_u359], _m359];
        add3DENConnection ["WaypointActivation", [_w359], _t359];
        diag_log text format ["[EEM-AT] AT359 measure: trigger %1 unit %2 waypoint %3", get3DENConnections _t359, get3DENConnections _u359, get3DENConnections _w359];
        _res = (call EEM_fnc_connKeys) apply { _y select 0 };
        {
            _key = _x select 1;
            _p = [(_x select 2), (_x select 3)];
            _w1 = ((_p findIf { ((get3DENConnections _x) findIf { (_x select 0) == _key }) >= 0 }) >= 0);
            [(_x select 0), _key in _res, format ["%1 in connKeys=%2, held by Eden=%3, kinds captured %4", _key, _key in _res, _w1, _res], (["Eden did not keep this link (see the AT359 measure line)", ""] select _w1)] call EEM_fnc_atCheck;
        } forEach [["AT359a.triggerOwner", "TriggerOwner", _t359, _u359], ["AT359b.randomStart", "RandomStart", _u359, _u359], ["AT359c.waypointActivation", "WaypointActivation", _w359, _t359]];
    };
    _p = [];
    { if ([_x] call EEM_fnc_entAlive) then { _p pushBack _x; }; } forEach [_w359, _t359, _u359];
    if (_m359 != "") then { if (_m359 in (all3DENEntities select 5)) then { _p pushBack _m359; }; };
    if ((count _p) > 0) then { delete3DENEntities _p; };
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
    call EEM_fnc_connRebase;
    true
