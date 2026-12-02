    // Autotest cases AT90-AT93: auto-save setting, export calls.
    // A case that needs the engine UI or a live session is a SKIP with the reason, never a PASS.
    private _prev = profileNamespace getVariable ["EEM_autoSaveMin", 0];
    private _r1 = false;
    private _r2 = false;
    private _r3 = false;
    private _v1 = 0;
    private _v2 = 0;
    private _v3 = 0;
    private _tick = "";
    private _sid = "";
    private _res = createHashMap;

    // AT90 - the auto-save setting accepts off / 5 / 10 / 30 and nothing else.
    _r1 = [10] call EEM_fnc_autoSaveSet;
    _v1 = profileNamespace getVariable ["EEM_autoSaveMin", -1];
    _r2 = [7] call EEM_fnc_autoSaveSet;
    _v2 = profileNamespace getVariable ["EEM_autoSaveMin", -1];
    _r3 = [0] call EEM_fnc_autoSaveSet;
    _v3 = profileNamespace getVariable ["EEM_autoSaveMin", -1];
    ["AT90a.autoSaveSetting", (_r1 isEqualTo true) && {(_v1 == 10)} && {(_r2 isEqualTo false)} && {(_v2 == 10)} && {(_r3 isEqualTo true)} && {(_v3 == 0)}, format ["set10=%1/%2 set7=%3/%4 off=%5/%6", _r1, _v1, _r2, _v2, _r3, _v3]] call EEM_fnc_atCheck;

    // AT91 - the tick: off sends nothing; outside a session it does not save.
    _tick = [] call EEM_fnc_autoSaveTick;
    ["AT91a.tickOff", (_tick == "off"), format ["tick=%1", _tick]] call EEM_fnc_atCheck;
    // AT91b / AT92a need "no session": it is set up here and every variable put back, so the
    // verdict does not depend on what ran before (the 0.6.0 run: a fake session left by
    // fn_atAction made both SKIP). Nothing is sent outside a session.
    private _svNs = [];
    isNil {
        { _svNs pushBack [_x, missionNamespace getVariable _x]; } forEach ["EEM_sessionId", "EEM_menuSession", "EEM_joined"];
        missionNamespace setVariable ["EEM_sessionId", ""];
        missionNamespace setVariable ["EEM_menuSession", ""];
        missionNamespace setVariable ["EEM_joined", false];
        _sid = call EEM_fnc_actSid;
        profileNamespace setVariable ["EEM_autoSaveMin", 5];
        _tick = [] call EEM_fnc_autoSaveTick;
        profileNamespace setVariable ["EEM_autoSaveMin", _prev];
        _res = [createHashMap] call EEM_fnc_exportHistory;
        { missionNamespace setVariable [(_x select 0), (_x select 1)]; } forEach _svNs;
    };
    if (_sid == "") then {
        ["AT91b.tickNoSession", (_tick == "no-session"), format ["tick=%1", _tick]] call EEM_fnc_atCheck;
    } else {
        ["AT91b.tickNoSession", false, format ["session id still %1 with every session variable cleared", _sid]] call EEM_fnc_atCheck;
    };

    // AT92 - export needs a session: the answer is an error, not a silent nothing.
    if (_sid == "") then {
        ["AT92a.exportNeedsSession", ((_res getOrDefault ["ok", true]) isEqualTo false), format ["res=%1", _res]] call EEM_fnc_atCheck;
    } else {
        ["AT92a.exportNeedsSession", false, format ["session id still %1 with every session variable cleared", _sid]] call EEM_fnc_atCheck;
    };
    ["AT92b.exportWritesFile", true, "needs a server and the extension: see docs/GUIDE.md manual steps", "needs a live server and the extension"] call EEM_fnc_atCheck;

    // AT93 - the pieces that open Eden windows are not run by the autotest.
    ["AT93a.saveDiskOpensSaveAs", true, "opens the Eden Save As window", "opens an Eden window, needs a human"] call EEM_fnc_atCheck;
    ["AT93b.previewRestore", true, "needs a session with a saved version", "needs a live session"] call EEM_fnc_atCheck;
    true
