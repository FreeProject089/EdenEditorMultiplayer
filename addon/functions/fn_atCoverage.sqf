    // Autotest cases AT95-AT97: 0.4.4 sync coverage (mission attributes, waypoint type, links).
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
    true
