    // Autotest cases AT106-AT111: 0.4.9 Eden preview round trip and Rejoin. Called by
    // fn_atCoverage, in a function of its own (every local declared at the top, assigned below)
    // so that a form the preprocessor refuses here can only take these cases out.
    //
    // What an autotest CAN prove in-engine: the map control is not in the mission namespace, the
    // mirror writes what a resume needs, the restore keeps a matching identity and drops a
    // mismatched one, the decision is inert in a normal Eden, Rejoin finds the session, and the
    // extension answers "state". What it CANNOT: a real Play / return to Eden (the autotest runs
    // inside the Eden it would destroy). That needs a manual run: see docs/TESTING.md.
    // Nothing here sends to a server; every variable a case writes is put back.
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

    // AT106 - the map control is never a mission namespace variable (Eden's serialization warning).
    _mc = missionNamespace getVariable "EEM_mapCtrl";
    _ok = isNil "_mc";
    ["AT106.mapCtrlNotInMission", _ok, format ["missionNamespace EEM_mapCtrl nil=%1, uiNamespace control=%2", _ok, !isNull (uiNamespace getVariable ["EEM_mapCtrl", controlNull])]] call EEM_fnc_atCheck;

    // AT107 - the mirror holds what a resume needs, and the SAME identity map (no copy).
    [true] call EEM_fnc_previewMirror;
    _r = uiNamespace getVariable ["EEM_resume", createHashMap];
    _ok = (_r isEqualType createHashMap) && {((_r getOrDefault ["sid", "?"]) isEqualTo (missionNamespace getVariable ["EEM_sessionId", ""]))};
    if (_ok) then { _ok = ((_r getOrDefault ["lastApplied", -1]) isEqualTo (missionNamespace getVariable ["EEM_lastApplied", 0])); };
    if (_ok) then { _ok = ((_r getOrDefault ["u2e", 0]) isEqualTo (missionNamespace getVariable ["EEM_uuidToEden", createHashMap])); };
    if (_ok) then { _ok = ((_r getOrDefault ["world", ""]) isEqualTo worldName); };
    ["AT107.previewMirror", _ok, format ["sid=%1 lastApplied=%2 identities=%3 world=%4", _r getOrDefault ["sid", "?"], _r getOrDefault ["lastApplied", -1], count (_r getOrDefault ["u2e", createHashMap]), _r getOrDefault ["world", ""]]] call EEM_fnc_atCheck;

    // AT108 - restore: an identity whose class matches the baseline is kept, a mismatched one is
    // dropped. Every variable previewRestore writes is saved first and put back after.
    { _keep pushBack [_x, missionNamespace getVariable _x]; } forEach _names;
    _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    // An identity WITH a baseline record (an id without one is dropped by design).
    { if ((_uuid == "") && {((count ((missionNamespace getVariable ["EEM_baseline", createHashMap]) getOrDefault [str _y, []])) >= 3)}) then { _uuid = _x; _id = _y; }; } forEach _u2e;
    if (_uuid == "") then {
        ["AT108a.restoreKeepsMatching", false, "no registered entity with a baseline record in this scene", "the scene has no EEM identity with a baseline record"] call EEM_fnc_atCheck;
        ["AT108b.restoreDropsMismatched", false, "no registered entity with a baseline record in this scene", "the scene has no EEM identity with a baseline record"] call EEM_fnc_atCheck;
    } else {
        _fake = createHashMap;
        { _fake set [_x, _y]; } forEach _r;
        _fu = createHashMap;
        _fu set [_uuid, _id];
        _fb = createHashMap;
        _fb set [str _id, (missionNamespace getVariable ["EEM_baseline", createHashMap]) getOrDefault [str _id, []]];
        _fake set ["u2e", _fu];
        _fake set ["base", _fb];
        _n = [_fake] call EEM_fnc_previewRestore;
        ["AT108a.restoreKeepsMatching", (_n == 1), format ["uuid=%1 edenId=%2 kept=%3", _uuid, _id, _n]] call EEM_fnc_atCheck;
        _fb = createHashMap;
        _fb set [str _id, [_uuid, "", [[0, 0, 0], [0, 0, 0], "EEM_AT108_NotAClass", "", "", ""], objNull, 0]];
        _fake set ["base", _fb];
        _n = [_fake] call EEM_fnc_previewRestore;
        ["AT108b.restoreDropsMismatched", (_n == 0), format ["uuid=%1 edenId=%2 kept=%3 (want 0)", _uuid, _id, _n]] call EEM_fnc_atCheck;
    };
    { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _keep;

    // AT109 - in a normal Eden (runtime marker set, no preview seen) the decision does nothing:
    // it is called at the top of every dock click.
    if ((uiNamespace getVariable ["EEM_previewActive", false]) isEqualTo true) then {
        ["AT109.previewResumeInert", false, "a preview flag is up", "EEM_previewActive is set in this run"] call EEM_fnc_atCheck;
    } else {
        _res = ["at109"] call EEM_fnc_previewResume;
        ["AT109.previewResumeInert", (_res isEqualTo false) && {((missionNamespace getVariable ["EEM_edenInitAt", -1]) >= 0)}, format ["returned=%1 marker=%2", _res, missionNamespace getVariable ["EEM_edenInitAt", -1]]] call EEM_fnc_atCheck;
    };

    // AT110 - Rejoin finds the session of this Eden, and never one that was left on purpose.
    _sid = missionNamespace getVariable ["EEM_sessionId", ""];
    if (_sid == "") then {
        ["AT110.lastSession", false, "not in a session", "this run is not in a session"] call EEM_fnc_atCheck;
    } else {
        _ls = [] call EEM_fnc_lastSession;
        _ok = ((_ls getOrDefault ["sid", ""]) isEqualTo _sid) && {((_ls getOrDefault ["from", ""]) isEqualTo "eden")};
        _left = uiNamespace getVariable ["EEM_leftSid", ""];
        uiNamespace setVariable ["EEM_leftSid", _sid];
        if (_ok) then { _ok = ((count ([] call EEM_fnc_lastSession)) == 0); };
        uiNamespace setVariable ["EEM_leftSid", _left];
        ["AT110.lastSession", _ok, format ["sid=%1 found=%2 from=%3", _sid, _ls getOrDefault ["sid", ""], _ls getOrDefault ["from", ""]]] call EEM_fnc_atCheck;
    };

    // AT111 - the extension reports its socket without being touched.
    _st = [] call EEM_fnc_previewExtState;
    ["AT111.extSocketState", (_st in ["up", "down", "stopped", "unknown"]), format ["state=%1", _st]] call EEM_fnc_atCheck;
    true
