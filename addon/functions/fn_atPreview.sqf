    // Autotest cases AT106-AT111: Eden preview round trip and Rejoin (AGENTS.md §4.26).
    // A separate function with locals declared up front, so a refused form only loses these
    // cases (§4.15). A real Play / return cannot run inside the autotest: see docs/TESTING.md.
    // Nothing is sent to a server; every variable a case writes is restored.
    private _ok = false;
    private _r = createHashMap;
    private _u2e = createHashMap;
    private _sid = "";
    private _id = -1;
    private _uuid = "";
    private _fake = createHashMap;
    private _fu = createHashMap;
    private _fb = createHashMap;
    private _keep = [];
    private _names = ["EEM_uuidToEden", "EEM_edenToUuid", "EEM_sessionId", "EEM_menuSession", "EEM_lastApplied", "EEM_branch", "EEM_sessionTitle", "EEM_resumeToken", "EEM_resumeSid", "EEM_resumeCid", "EEM_baselineFor", "EEM_rebaselinePending", "EEM_missingRetry", "EEM_selDirty", "EEM_menuUrl"];
    private _n = 0;
    private _ls = createHashMap;
    private _left = "";
    private _st = "";
    private _res = true;
    private _mc = nil;
    private _bl = createHashMap;
    private _rk = "";
    private _e108 = objNull;
    private _h108 = [];
    private _g108 = grpNull;

    // AT106 - a control in missionNamespace triggers Eden's serialization warning.
    _mc = missionNamespace getVariable "EEM_mapCtrl";
    _ok = isNil "_mc";
    ["AT106.mapCtrlNotInMission", _ok, format ["missionNamespace EEM_mapCtrl nil=%1, uiNamespace control=%2", _ok, !isNull (uiNamespace getVariable ["EEM_mapCtrl", controlNull])]] call EEM_fnc_atCheck;

    // AT107 - the mirror holds what a resume needs, sharing the identity map rather than a copy.
    [true] call EEM_fnc_previewMirror;
    _r = uiNamespace getVariable ["EEM_resume", createHashMap];
    _ok = (_r isEqualType createHashMap) && {((_r getOrDefault ["sid", "?"]) isEqualTo (missionNamespace getVariable ["EEM_sessionId", ""]))};
    if (_ok) then { _ok = ((_r getOrDefault ["lastApplied", -1]) isEqualTo (missionNamespace getVariable ["EEM_lastApplied", 0])); };
    if (_ok) then { _ok = ((_r getOrDefault ["u2e", 0]) isEqualTo (missionNamespace getVariable ["EEM_uuidToEden", createHashMap])); };
    if (_ok) then { _ok = ((_r getOrDefault ["world", ""]) isEqualTo worldName); };
    ["AT107.previewMirror", _ok, format ["sid=%1 lastApplied=%2 identities=%3 world=%4", _r getOrDefault ["sid", "?"], _r getOrDefault ["lastApplied", -1], count (_r getOrDefault ["u2e", createHashMap]), _r getOrDefault ["world", ""]]] call EEM_fnc_atCheck;

    // AT108 - restore keeps an identity whose class matches the baseline and drops a mismatch.
    // Every variable previewRestore writes is saved first and restored after.
    { _keep pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
    // The case makes its own entity: the third 0.6.0 run (10:28) found no registered entity with a
    // baseline record in the scene and skipped both cases, so the keep / drop rule went untested.
    // One soldier, a uuid, its baseline record built the way snapshotLocal builds it (hashAny),
    // both cases, then the soldier, its group and its uuid are removed.
    _e108 = create3DENEntity ["Object", "B_Soldier_F", [108] call EEM_fnc_atPos];
    if (isNil "_e108") then { _e108 = objNull; };
    if (isNull _e108) then {
        ["AT108a.restoreKeepsMatching", false, "create3DENEntity B_Soldier_F returned nothing", "this build did not create the test soldier"] call EEM_fnc_atCheck;
        ["AT108b.restoreDropsMismatched", false, "no test soldier", "this build did not create the test soldier"] call EEM_fnc_atCheck;
    } else {
        _uuid = call EEM_fnc_newUuid;
        _id = get3DENEntityID _e108;
        [_uuid, _id] call EEM_fnc_registerEntity;
        _h108 = [_e108, 0] call EEM_fnc_hashAny;
        _fake = createHashMap;
        { _fake set [_x, _y]; } forEach _r;
        _fu = createHashMap;
        _fu set [_uuid, _id];
        _fb = createHashMap;
        _fb set [str _id, [_uuid, (_h108 select 0), (_h108 select 1), _e108, 0]];
        _fake set ["u2e", _fu];
        _fake set ["base", _fb];
        _fake set ["world", worldName];
        _n = [_fake] call EEM_fnc_previewRestore;
        ["AT108a.restoreKeepsMatching", (_n == 1), format ["uuid=%1 edenId=%2 kept=%3 (want 1)", _uuid, _id, _n]] call EEM_fnc_atCheck;
        _fb = createHashMap;
        _fb set [str _id, [_uuid, "", [[0, 0, 0], [0, 0, 0], "EEM_AT108_NotAClass", [], [], []], objNull, 0]];
        _fake set ["base", _fb];
        _n = [_fake] call EEM_fnc_previewRestore;
        ["AT108b.restoreDropsMismatched", (_n == 0), format ["uuid=%1 edenId=%2 kept=%3 (want 0)", _uuid, _id, _n]] call EEM_fnc_atCheck;
    };
    { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _keep;
    if (_uuid != "") then { [_uuid] call EEM_fnc_forgetEntity; };
    if (!isNull _e108) then {
        _g108 = group _e108;
        delete3DENEntities [_e108];
        if (!isNull _g108) then { if ((count (units _g108)) == 0) then { delete3DENEntities [_g108]; }; };
    };

    // AT109 - outside a preview, previewResume must do nothing: it runs on every dock click.
    if ((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true) then {
        ["AT109.previewResumeInert", false, "a preview flag is up", "EEM_previewActive is set in this run"] call EEM_fnc_atCheck;
    } else {
        _res = ["at109"] call EEM_fnc_previewResume;
        ["AT109.previewResumeInert", (_res isEqualTo false) && {((missionNamespace getVariable ["EEM_edenInitAt", -1]) >= 0)}, format ["returned=%1 marker=%2", _res, missionNamespace getVariable ["EEM_edenInitAt", -1]]] call EEM_fnc_atCheck;
    };

    // AT110 - Rejoin finds this Eden's session, but never one that was left on purpose. The case
    // sets up its own session id and puts every variable back (the 0.6.0 run only reached it
    // through fn_atAction's leaked fake session).
    _sid = "sess_at110";
    _ls = createHashMap;
    _ok = false;
    isNil {
        private _sv110 = [];
        { _sv110 pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
        _left = uiNamespace getVariable ["EEM_leftSid", ""];
        missionNamespace setVariable ["EEM_sessionId", _sid];
        uiNamespace setVariable ["EEM_leftSid", ""];
        _ls = [] call EEM_fnc_lastSession;
        _ok = ((_ls getOrDefault ["sid", ""]) isEqualTo _sid) && {((_ls getOrDefault ["from", ""]) isEqualTo "eden")};
        uiNamespace setVariable ["EEM_leftSid", _sid];
        if (_ok) then { _ok = ((count ([] call EEM_fnc_lastSession)) == 0); };
        uiNamespace setVariable ["EEM_leftSid", _left];
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _sv110;
    };
    ["AT110.lastSession", _ok, format ["sid=%1 found=%2 from=%3", _sid, _ls getOrDefault ["sid", ""], _ls getOrDefault ["from", ""]]] call EEM_fnc_atCheck;

    // AT111 - the extension reports its socket state without changing it.
    _st = [] call EEM_fnc_previewExtState;
    ["AT111.extSocketState", (_st in ["up", "down", "stopped", "unknown"]), format ["state=%1", _st]] call EEM_fnc_atCheck;
    true
