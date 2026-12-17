    // What the game adds to a problem report (docs/dev/diagnostics.md, "Bundle"), as JSON text.
    //   ["parts"] call EEM_fnc_diagState    ->  [[name, json], ...] for eem/<name>.json
    //   ["names"] call EEM_fnc_diagState    ->  people's names to mask in every file, one per line (never written)
    //   ["secrets"] call EEM_fnc_diagState  ->  join codes to mask in every file, one per line (never written)
    // No session id, join code, password, URL credential or mission content here: the state part
    // says whether a session exists, not which one. The extension masks the rest again.
    if ((count _this) < 1) exitWith { diag_log "[EEM] warn diag state-needs-mode"; [] };
    private _m = _this select 0;
    private _names = [];
    private _peers = createHashMap;
    private _st = createHashMap;
    private _ring = createHashMap;
    private _rows = [];
    private _r = createHashMap;
    private _perf = createHashMap;
    private _sheets = createHashMap;
    private _mods = [];
    private _dir = "";
    private _tgt = "";
    private _md = "";
    private _ext = "";
    private _uns = "";
    private _out = [];
    private _e = [];
    if (_m == "names") exitWith {
        _names = [profileName, profileNameSteam, profileNamespace getVariable ["EEM_displayName", ""]];
        _peers = missionNamespace getVariable ["EEM_peerNames", createHashMap];
        if (_peers isEqualType createHashMap) then { { _names pushBack _y; } forEach _peers; };
        // The other names the server listed for the members (lobby.state people, host and admins).
        _names append (["names"] call EEM_fnc_people);
        _names = _names select { (_x isEqualType "") && {(count _x) >= 4} };
        _names = _names arrayIntersect _names;
        _names joinString (toString [10])
    };
    // Join codes and the stored resume token this game holds: masked in every file with their encodings, never written (extension rpPrepareLits).
    if (_m == "secrets") exitWith {
        _e = [] call EEM_fnc_lastSession;
        // ...and the identity secret of the server this game talks to (fn_idSecret).
        _out = [missionNamespace getVariable ["EEM_joinCode", ""], _e getOrDefault ["token", ""], ["get"] call EEM_fnc_idSecret];
        // ...and an invite waiting for a join, or the one just made for a friend (fn_allow).
        _out pushBack (["next"] call EEM_fnc_allow);
        _out pushBack ((uiNamespace getVariable ["EEM_allowShown", []]) param [3, ""]);
        _out = _out select { (_x isEqualType "") && {(count _x) >= 4} };
        _out = _out arrayIntersect _out;
        _out joinString (toString [10])
    };
    if (_m != "parts") exitWith { diag_log text format ["[EEM] warn diag state-unknown-mode mode=%1", _m]; [] };
    _st set ["addon", getText (configFile >> "CfgPatches" >> "EEM" >> "versionStr")];
    _st set ["eden", is3DEN];
    _st set ["world", worldName];
    _st set ["connected", (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true];
    _st set ["joined", (missionNamespace getVariable ["EEM_joined", false]) isEqualTo true];
    _st set ["inSession", (missionNamespace getVariable ["EEM_sessionId", ""]) isNotEqualTo ""];
    _st set ["role", missionNamespace getVariable ["EEM_myRole", ""]];
    _st set ["branch", missionNamespace getVariable ["EEM_branch", "main"]];
    _st set ["revision", missionNamespace getVariable ["EEM_lastApplied", 0]];
    _st set ["members", count (missionNamespace getVariable ["EEM_peerNames", createHashMap])];
    _st set ["extState", missionNamespace getVariable ["EEM_extState", "unknown"]];
    _st set ["uptimeS", round diag_tickTime];
    _st set ["frame", diag_frameNo];
    _st set ["entities", count (missionNamespace getVariable ["EEM_baseline", createHashMap])];
    _st set ["inbox", count (missionNamespace getVariable ["EEM_inbox", []])];
    _st set ["applyQueue", count (missionNamespace getVariable ["EEM_applyQueue", []])];
    _st set ["logDebug", (uiNamespace getVariable ["EEM_logDebug", false]) isEqualTo true];
    _st set ["autoSaveMin", profileNamespace getVariable ["EEM_autoSaveMin", 0]];
    _st set ["presenceActiveOnly", profileNamespace getVariable ["EEM_presenceActiveOnly", false]];
    _st set ["dockSide", profileNamespace getVariable ["EEM_dockSide", "left"]];
    _st set ["language", language];
    _out pushBack ["state", [_st] call EEM_fnc_diagJson];
    // Error ring, newest first. A fn_log row is [level, component, message, first, last, count,
    // context, lastTick]; the tick (index 7) only orders the rows and is not exported.
    _ring = uiNamespace getVariable ["EEM_errRing", createHashMap];
    _rows = [];
    // Sorted on [time, key] pairs only: sort compares element by element, and two plain types sort safely.
    { _rows pushBack [_y select 7, _x]; } forEach _ring;
    _rows sort false;
    _rows = _rows apply {
        _e = _ring get (_x select 1);
        _r = createHashMap;
        _r set ["level", _e select 0];
        _r set ["comp", _e select 1];
        _r set ["msg", _e select 2];
        _r set ["first", _e select 3];
        _r set ["last", _e select 4];
        _r set ["count", _e select 5];
        _r set ["ctx", _e select 6];
        _r
    };
    _out pushBack ["errors", [_rows] call EEM_fnc_diagJson];
    // Counters, flat: <group>.<reason> from fn_diagCount, log.<level> from fn_log.
    _r = +(uiNamespace getVariable ["EEM_diagCounts", createHashMap]);
    { _r set ["log." + _x, _y]; } forEach (uiNamespace getVariable ["EEM_logCounts", createHashMap]);
    _out pushBack ["counters", [_r] call EEM_fnc_diagJson];
    // Perf: the minute windows, the per-step totals of the session, the last capture.
    _perf set ["windows", uiNamespace getVariable ["EEM_perfHist", []]];
    _r = createHashMap;
    { _r set [_x, createHashMapFromArray [["n", _y select 0], ["avgMs", (round (((_y select 1) / ((_y select 0) max 1)) * 100)) / 100], ["maxMs", (round ((_y select 2) * 100)) / 100]]]; } forEach (uiNamespace getVariable ["EEM_perfSteps", createHashMap]);
    _perf set ["steps", _r];
    _rows = (uiNamespace getVariable ["EEM_perfCapLast", []]) apply {
        createHashMapFromArray [["t", _x select 0], ["frames", _x select 1], ["avgMs", _x select 2], ["maxMs", _x select 3], ["fps", _x select 4], ["fpsMin", _x select 5], ["qIn", _x select 6], ["qApply", _x select 7], ["opsIn", _x select 8], ["opsOut", _x select 9], ["worst", _x select 10]]
    };
    _perf set ["capture", createHashMapFromArray [["secs", count _rows], ["rows", _rows]]];
    _perf set ["fps", round diag_fps];
    _perf set ["fpsMin", round diag_fpsMin];
    _out pushBack ["perf", [_perf] call EEM_fnc_diagJson];
    // "3 code_off=2 rule=1" -> {"total": 3, "byReason": {"code_off": 2, "rule": 1}}
    _uns = ["summary"] call EEM_fnc_unsyncedList;
    _r = createHashMap;
    if (!(_uns isEqualType "")) then { _uns = ""; };
    {
        _e = _x splitString "=";
        if ((count _e) == 2) then { _r set [_e select 0, parseNumber (_e select 1)]; };
    } forEach (_uns splitString " ");
    _out pushBack ["unsynced", [createHashMapFromArray [["total", parseNumber ((_uns splitString " ") param [0, "0"])], ["byReason", _r]]] call EEM_fnc_diagJson];
    // getLoadedModsInfo rows: [name, dir, isDefault, isOfficial, logo, logoOver, logoSmall, picture, hash, hashShort, itemID].
    // Mods, and which of them have an EEM sheet (official or the mod's own) by the sheet's target addon.
    {
        _tgt = getText (_x >> "target");
        if (_tgt == "") then { _tgt = configName _x; };
        _md = toLower (configSourceMod (configFile >> "CfgPatches" >> _tgt));
        if (_md != "") then { _sheets set [_md, configName _x]; };
    } forEach ((configProperties [configFile >> "CfgEEMCompat", "isClass _x", true]) + (configProperties [configFile >> "CfgEEMCompatOfficial", "isClass _x", true]));
    {
        _dir = _x param [1, ""];
        _r = createHashMap;
        _r set ["name", _x param [0, ""]];
        _r set ["dir", _dir];
        _r set ["official", _x param [3, false]];
        _r set ["default", _x param [2, false]];
        _r set ["hash", _x param [9, ""]];
        _r set ["workshopId", _x param [10, ""]];
        _r set ["eemAddon", (toLower _dir) in _sheets];
        _r set ["eemSheet", _sheets getOrDefault [toLower _dir, ""]];
        _mods pushBack _r;
    } forEach getLoadedModsInfo;
    _out pushBack ["mods", [_mods] call EEM_fnc_diagJson];
    _ext = "";
    _rows = "EEM" callExtension ["stats", []];
    if ((_rows isEqualType []) && {(count _rows) > 0}) then { _ext = _rows select 0; };
    if ((_ext select [0, 1]) != "{") then { _ext = uiNamespace getVariable ["EEM_extStats", "{}"]; };
    _out pushBack ["extension", _ext];
    _out
