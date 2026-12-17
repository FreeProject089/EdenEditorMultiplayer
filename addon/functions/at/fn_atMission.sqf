    // Autotest cases AT128-AT134: mission change during a session, the seed of an empty
    // session (host/admin only), the official DLC filter, handler generations, the syncWatch
    // guards and the "extension not loaded" message.
    // Every case that touches session variables runs inside isNil {} (unscheduled, so the
    // frame pump cannot drain a half-built state) and puts every variable back afterwards
    // (AGENTS.md 4.17). Nothing is sent to the server.
    private _names = ["EEM_missionChanged", "EEM_replaceWait", "EEM_resumeVerifyAt", "EEM_missingRetry", "EEM_joined", "EEM_syncLastOk", "EEM_syncVerifyIval", "EEM_syncVerifyAt", "EEM_rebaselinePending", "EEM_baselineFor", "EEM_seedPending", "EEM_seedRefused", "EEM_captureTimer", "EEM_sessionId", "EEM_clientId", "EEM_detached", "EEM_worldFollowAt", "EEM_syncWatchAt", "EEM_inbox", "EEM_restorePending"];
    private _saved = [];
    private _got = [];
    private _want = [];
    private _r = false;
    private _st = createHashMap;
    private _snap = createHashMap;
    private _cl = [];
    private _a = 0;
    private _b = 0;
    private _gen = 0;

    // AT128 - missionHold: held on "new"/"load" and for 20 s after a mission.replace.
    _got = [];
    isNil {
        _saved = [];
        { _saved pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
        missionNamespace setVariable ["EEM_missionChanged", ""];
        missionNamespace setVariable ["EEM_replaceWait", -1];
        _got pushBack (call EEM_fnc_missionHold);
        missionNamespace setVariable ["EEM_missionChanged", "load"];
        _got pushBack (call EEM_fnc_missionHold);
        missionNamespace setVariable ["EEM_missionChanged", "new"];
        _got pushBack (call EEM_fnc_missionHold);
        missionNamespace setVariable ["EEM_missionChanged", ""];
        missionNamespace setVariable ["EEM_replaceWait", diag_tickTime];
        _got pushBack (call EEM_fnc_missionHold);
        missionNamespace setVariable ["EEM_replaceWait", diag_tickTime - 30];
        _got pushBack (call EEM_fnc_missionHold);
        { missionNamespace setVariable [_x select 0, _x select 1]; } forEach _saved;
    };
    _want = [false, true, true, true, false];
    ["AT128.missionHold", (_got isEqualTo _want), format ["got=%1 want=%2", _got, _want]] call EEM_fnc_atCheck;

    // AT129 - official Bohemia DLC is never required content (0.5.0: "jets missing").
    // B_Plane_Fighter_01_F is the Jets DLC F/A-181; B_Soldier_F is base game.
    if (isClass (configFile >> "CfgVehicles" >> "B_Plane_Fighter_01_F")) then {
        _got = [(["Object", "B_Plane_Fighter_01_F"] call EEM_fnc_classMod), (["Object", "B_Soldier_F"] call EEM_fnc_classMod)];
        ["AT129.officialDlc", (_got isEqualTo ["", ""]), format ["got=%1 want=['',''] source=%2", _got, configSourceMod (configFile >> "CfgVehicles" >> "B_Plane_Fighter_01_F")]] call EEM_fnc_atCheck;
    } else {
        ["AT129.officialDlc", false, "B_Plane_Fighter_01_F not in config", "the Jets class is not loaded in this game"] call EEM_fnc_atCheck;
    };

    // AT130 - seed decision on a synthetic session.state: an empty session (rev 0, no ops, no
    // snapshot entities) is seeded by the host or an admin only; an editor, a viewer or a
    // session with content is not, and an editor is flagged to be told (EEM_seedRefused).
    _got = [];
    isNil {
        _saved = [];
        { _saved pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
        missionNamespace setVariable ["EEM_resumeVerifyAt", -1];
        missionNamespace setVariable ["EEM_detached", false];
        missionNamespace setVariable ["EEM_sessionId", "at130_sid"];
        missionNamespace setVariable ["EEM_clientId", "at130_me"];
        _cl = [createHashMapFromArray [["clientId", "at130_me"], ["role", "host"]]];
        // 1: empty session, host -> seed
        missionNamespace setVariable ["EEM_baselineFor", "at130_other"];
        [createHashMapFromArray [["kind", "session.state"], ["revision", 0], ["ops", []], ["clients", _cl]]] call EEM_fnc_onSessionState;
        _got pushBack ((missionNamespace getVariable ["EEM_seedPending", false]) isEqualTo true);
        // 1b: same, editor -> no seed, refused flag set
        missionNamespace setVariable ["EEM_baselineFor", "at130_other"];
        _cl = [createHashMapFromArray [["clientId", "at130_me"], ["role", "editor"]]];
        [createHashMapFromArray [["kind", "session.state"], ["revision", 0], ["ops", []], ["clients", _cl]]] call EEM_fnc_onSessionState;
        _got pushBack ((missionNamespace getVariable ["EEM_seedPending", false]) isEqualTo true);
        _got pushBack ((missionNamespace getVariable ["EEM_seedRefused", false]) isEqualTo true);
        // 1c: role from `you` (admin) wins over clients[]
        missionNamespace setVariable ["EEM_baselineFor", "at130_other"];
        [createHashMapFromArray [["kind", "session.state"], ["revision", 0], ["ops", []], ["clients", _cl], ["you", createHashMapFromArray [["clientId", "at130_me"], ["role", "admin"]]]]] call EEM_fnc_onSessionState;
        _got pushBack ((missionNamespace getVariable ["EEM_seedPending", false]) isEqualTo true);
        // 2: same, viewer -> no seed
        missionNamespace setVariable ["EEM_baselineFor", "at130_other"];
        _cl = [createHashMapFromArray [["clientId", "at130_me"], ["role", "viewer"]]];
        [createHashMapFromArray [["kind", "session.state"], ["revision", 0], ["ops", []], ["clients", _cl]]] call EEM_fnc_onSessionState;
        _got pushBack ((missionNamespace getVariable ["EEM_seedPending", false]) isEqualTo true);
        // 3: rev 0 but a snapshot with one entity -> no seed (restorePending is put back below)
        missionNamespace setVariable ["EEM_baselineFor", "at130_other"];
        _cl = [createHashMapFromArray [["clientId", "at130_me"], ["role", "host"]]];
        _st = createHashMapFromArray [["entities", createHashMapFromArray [["ent_at130", createHashMap]]]];
        _snap = createHashMapFromArray [["revision", 0], ["state", _st]];
        [createHashMapFromArray [["kind", "session.state"], ["revision", 0], ["ops", []], ["snapshot", _snap], ["clients", _cl]]] call EEM_fnc_onSessionState;
        _got pushBack ((missionNamespace getVariable ["EEM_seedPending", false]) isEqualTo true);
        { missionNamespace setVariable [_x select 0, _x select 1]; } forEach _saved;
    };
    _got append [([true, "host"] call EEM_fnc_seedAllowed), ([true, "Admin"] call EEM_fnc_seedAllowed), ([true, "editor"] call EEM_fnc_seedAllowed), ([false, "host"] call EEM_fnc_seedAllowed), ([true, 3] call EEM_fnc_seedAllowed)];
    _want = [true, false, true, true, false, false, true, true, false, false, false];
    ["AT130.seedDecision", (_got isEqualTo _want), format ["got=%1 want=%2 (host, editor, editor refused flag, you=admin, viewer, host with content; seedAllowed host, Admin, editor, not empty, bad role)", _got, _want]] call EEM_fnc_atCheck;

    // AT131 - missionShare outside a session sends nothing and says so. "No session" is set up
    // here (EEM_sessionId is in _names, put back afterwards), so the verdict does not depend on
    // what ran before (the 0.6.0 run skipped it "in a session": fn_atAction's fake one).
    _r = true;
    _a = 0;
    isNil {
        _saved = [];
        { _saved pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
        missionNamespace setVariable ["EEM_sessionId", ""];
        missionNamespace setVariable ["EEM_replaceWait", -1];
        _r = call EEM_fnc_missionShare;
        _a = missionNamespace getVariable ["EEM_replaceWait", -1];
        { missionNamespace setVariable [_x select 0, _x select 1]; } forEach _saved;
    };
    ["AT131.missionShareNoSession", ((_r isEqualTo false) && {(_a isEqualType 0)} && {_a < 0}), format ["returned=%1 replaceWait=%2", _r, _a]] call EEM_fnc_atCheck;

    // AT132 - handler generation: the frame pump runs through the live generation's wrapper, stops
    // while the generation number names another init (what a copy left by an earlier init3DEN
    // sees), and runs again once it is back. Judged on the pump's frame stamp (fn_ehOnce).
    // Scheduled here, so it can wait for frames; uiSleep, because sleep can stand still in Eden
    // (AGENTS.md 4.27). The "_stale" log-once flags the test sets are put back.
    _gen = uiNamespace getVariable ["EEM_ehGen", -1];
    uiSleep 0.3;
    _a = diag_frameNo - (uiNamespace getVariable ["EEM_f_pump", -1000]);
    private _stk132 = ["EEM_h_draw", "EEM_h_hist", "EEM_h_mload", "EEM_h_mnew", "EEM_h_msave", "EEM_h_prev", "EEM_h_prevEnd", "EEM_h_pump", "EEM_h_redo", "EEM_h_sel", "EEM_h_undo"] apply { _x + "_stale" };
    private _stv132 = _stk132 apply { [uiNamespace getVariable _x] };
    private _f132 = [];
    if (_gen isEqualType 0) then {
        uiNamespace setVariable ["EEM_ehGen", _gen + 1000];
        uiSleep 0.05;
        _f132 pushBack (uiNamespace getVariable ["EEM_f_pump", -1]);
        uiSleep 0.3;
        _f132 pushBack (uiNamespace getVariable ["EEM_f_pump", -1]);
        uiNamespace setVariable ["EEM_ehGen", _gen];
        { uiNamespace setVariable [_x, (_stv132 select _forEachIndex) select 0]; } forEach _stk132;
        uiSleep 0.3;
        _f132 pushBack (uiNamespace getVariable ["EEM_f_pump", -1]);
    };
    _b = ((count _f132) == 3) && {((_f132 select 0) == (_f132 select 1))} && {((_f132 select 2) > (_f132 select 1))};
    ["AT132.handlerGeneration", (_gen isEqualType 0) && {(_gen > 0)} && {(_a <= 3)} && {_b}, format ["generation=%1 frames since the pump=%2 pump stamp: other generation %3, back %4", _gen, _a, _f132 select [0, 2], _f132 param [2, -1]]] call EEM_fnc_atCheck;

    // AT133 - syncWatch stays quiet when not joined, detached or held (no verify, no stamp).
    _got = [];
    isNil {
        _saved = [];
        { _saved pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
        missionNamespace setVariable ["EEM_worldFollowAt", -1];
        missionNamespace setVariable ["EEM_replaceWait", -1];
        missionNamespace setVariable ["EEM_syncWatchAt", -100];
        missionNamespace setVariable ["EEM_joined", false];
        _got pushBack (call EEM_fnc_syncWatch);
        missionNamespace setVariable ["EEM_joined", true];
        missionNamespace setVariable ["EEM_detached", true];
        _got pushBack (call EEM_fnc_syncWatch);
        missionNamespace setVariable ["EEM_detached", false];
        missionNamespace setVariable ["EEM_missionChanged", "load"];
        _got pushBack (call EEM_fnc_syncWatch);
        _got pushBack ((missionNamespace getVariable ["EEM_syncWatchAt", -100]) isEqualTo -100);
        { missionNamespace setVariable [_x select 0, _x select 1]; } forEach _saved;
    };
    _want = [false, false, false, true];
    ["AT133.syncWatchGuards", (_got isEqualTo _want), format ["got=%1 want=%2 (not joined, detached, held, untouched stamp)", _got, _want]] call EEM_fnc_atCheck;

    // AT134 - "extension not loaded": blocked (BattlEye) and missing get their own message,
    // loaded or not probed yet get none.
    _got = [(["blocked"] call EEM_fnc_extBlocked), (["missing"] call EEM_fnc_extBlocked), (["ok"] call EEM_fnc_extBlocked), (["unknown"] call EEM_fnc_extBlocked), ([7] call EEM_fnc_extBlocked)];
    _want = [["dock.st.noExt", "dock.next.noExtBattlEye"], ["dock.st.noExt", "dock.next.noExtFile"], [], [], []];
    _r = ((_got isEqualTo _want) && {(([((_want select 0) select 1)] call EEM_fnc_tr) find "BattlEye") >= 0});
    ["AT134.extBlockedMessage", _r, format ["got=%1 want=%2", _got, _want]] call EEM_fnc_atCheck;
    diag_log "[EEM] atMission: AT128-AT134 done";
