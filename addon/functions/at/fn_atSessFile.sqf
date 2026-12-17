    // Autotest cases AT340-AT346 and AT365-AT369: Import session (fn_sessImport). The extension's file reading (the
    // refusals, and a real file when the exports folder has one), then every warning branch of the
    // plan shown before an import, the missing-mods test and the panel state. Nothing is imported:
    // no case presses Import and open or Import only. EEM_imp is saved and put back.
    private _svImp = [uiNamespace getVariable "EEM_imp"];
    private _r = [];
    private _out = "";
    private _j = nil;
    private _ok = false;
    private _p = createHashMap;
    private _info = createHashMap;
    private _miss = [];

    // AT340 - the extension refuses what is not a session file path, and a file that is not there.
    _r = "EEM" callExtension ["import.inspect", ["notes.txt"]];
    if ((_r isEqualType []) && {(count _r) > 0}) then { _out = _r select 0; };
    if (!(_out isEqualType "")) then { _out = ""; };
    if (_out == "") then {
        ["AT340.inspectRefusals", false, "import.inspect answered nothing", "the extension is older than 0.7.0 import (DLL not rebuilt)"] call EEM_fnc_atCheck;
    } else {
        _j = [_out] call EEM_fnc_jsonParse;
        if (isNil "_j") then { _j = createHashMap; };
        _r = "EEM" callExtension ["import.inspect", ["C:\EEM_at340_none\session.json"]];
        _out = "";
        if ((_r isEqualType []) && {(count _r) > 0}) then { _out = _r select 0; };
        private _j2 = [_out] call EEM_fnc_jsonParse;
        if (isNil "_j2") then { _j2 = createHashMap; };
        _ok = (_j isEqualType createHashMap) && {(_j getOrDefault ["error", ""]) isEqualTo "bad-path"} && {_j2 isEqualType createHashMap} && {(_j2 getOrDefault ["error", ""]) isEqualTo "no-file"};
        ["AT340.inspectRefusals", _ok, format ["a .txt name: %1, a missing file: %2 (want bad-path, no-file)", _j getOrDefault ["error", "?"], _j2 getOrDefault ["error", "?"]]] call EEM_fnc_atCheck;
    };

    // AT341 - a real file: the newest of the exports folder, when there is one, reads as a session
    // file with a terrain and an entity count.
    _r = "EEM" callExtension ["import.list", []];
    _out = "";
    if ((_r isEqualType []) && {(count _r) > 0}) then { _out = _r select 0; };
    _j = [_out] call EEM_fnc_jsonParse;
    if (isNil "_j") then { _j = []; };
    if (!(_j isEqualType []) || {(count _j) == 0} || {!((_j select 0) isEqualType createHashMap)}) then {
        ["AT341.inspectFile", false, format ["import.list: %1", _out select [0, 80]], "no session file in the exports folder (export one with Export session to measure this)"] call EEM_fnc_atCheck;
    } else {
        _r = "EEM" callExtension ["import.inspect", [(_j select 0) getOrDefault ["name", ""]]];
        _out = "";
        if ((_r isEqualType []) && {(count _r) > 0}) then { _out = _r select 0; };
        _info = [_out] call EEM_fnc_jsonParse;
        if (isNil "_info") then { _info = createHashMap; };
        if (!(_info isEqualType createHashMap)) then { _info = createHashMap; };
        _ok = ((_info getOrDefault ["ok", false]) isEqualTo true) && {(_info getOrDefault ["world", 0]) isEqualType ""} && {(_info getOrDefault ["entities", ""]) isEqualType 0} && {(_info getOrDefault ["bytes", 0]) > 0};
        ["AT341.inspectFile", _ok, format ["%1: ok %2, terrain %3, %4 entities, %5 versions, %6 bytes, %7 mod(s) read", (_j select 0) getOrDefault ["name", "?"], _info getOrDefault ["ok", "?"], _info getOrDefault ["world", "?"], _info getOrDefault ["entities", "?"], _info getOrDefault ["versions", "?"], _info getOrDefault ["bytes", "?"], count (_info getOrDefault ["mods", []])]] call EEM_fnc_atCheck;
    };

    // AT342 - an empty scene on the file's terrain, no session: nothing to warn about, open allowed.
    _info = createHashMapFromArray [["ok", true], ["title", "AT342"], ["world", worldName], ["entities", 3], ["path", "C:\none\at342.json"]];
    _p = ["plan", _info, worldName, 0, false, true, []] call EEM_fnc_sessImport;
    _ok = ((count (_p get "lines")) == 0) && {(_p get "canOpen") isEqualTo true} && {(_p get "replace") isEqualTo false} && {(_p get "otherTerrain") isEqualTo false};
    ["AT342.planNothingToSay", _ok, format ["lines %1, open %2, replace %3, other terrain %4", count (_p get "lines"), _p get "canOpen", _p get "replace", _p get "otherTerrain"]] call EEM_fnc_atCheck;

    // AT343 - "this will replace what is here": a scene with content, and an open session.
    _p = ["plan", _info, worldName, 5, false, true, []] call EEM_fnc_sessImport;
    private _p2 = ["plan", _info, worldName, 0, true, true, []] call EEM_fnc_sessImport;
    _ok = ((_p get "replace") isEqualTo true) && {((_p get "lines") select 0) isEqualTo (["imp.warn.replace"] call EEM_fnc_tr)} && {(_p2 get "replace") isEqualTo true} && {(count (_p2 get "lines")) == 1};
    ["AT343.planReplace", _ok, format ["content: replace %1 (%2 line), session: replace %3 (%4 line)", _p get "replace", count (_p get "lines"), _p2 get "replace", count (_p2 get "lines")]] call EEM_fnc_atCheck;

    // AT344 - another terrain: said, and Import and open reopens Eden there; a terrain that is not
    // installed: said, and only Import only is offered. The case of the name does not count.
    _info set ["world", "AT344Land"];
    _p = ["plan", _info, worldName, 0, false, true, []] call EEM_fnc_sessImport;
    _p2 = ["plan", _info, worldName, 0, false, false, []] call EEM_fnc_sessImport;
    private _p3 = ["plan", _info, "at344land", 0, false, true, []] call EEM_fnc_sessImport;
    _ok = ((_p get "otherTerrain") isEqualTo true) && {(_p get "canOpen") isEqualTo true} && {(((_p get "lines") select 0) find "AT344Land") >= 0}
        && {(_p2 get "canOpen") isEqualTo false} && {((_p2 get "lines") select 0) isEqualTo (["imp.warn.terrainMissing", "AT344Land"] call EEM_fnc_tr)}
        && {(_p3 get "otherTerrain") isEqualTo false};
    ["AT344.planTerrain", _ok, format ["other terrain installed: open %1; not installed: open %2; same name other case: other %3", _p get "canOpen", _p2 get "canOpen", _p3 get "otherTerrain"]] call EEM_fnc_atCheck;

    // AT345 - missing mods: a class this game does not have names its mod, a class it has does not;
    // a required mod that is not loaded is named; the plan says them.
    _info = createHashMapFromArray [["ok", true], ["world", worldName], ["mods", [createHashMapFromArray [["mod", "at345mod"], ["class", "AT345_NoSuchClass"]], createHashMapFromArray [["mod", "at345have"], ["class", "Land_HelipadEmpty_F"]], "junk"]], ["required", ["@at345req"]]];
    _miss = ["mods", _info] call EEM_fnc_sessImport;
    _p = ["plan", _info, worldName, 0, false, true, _miss] call EEM_fnc_sessImport;
    _ok = (_miss isEqualTo ["at345mod", "@at345req"]) && {((_p get "lines") select 0) isEqualTo (["imp.warn.mods", "at345mod, @at345req"] call EEM_fnc_tr)} && {(_p get "canOpen") isEqualTo true};
    ["AT345.missingMods", _ok, format ["missing %1 (want [at345mod, @at345req]), plan lines %2", _miss, count (_p get "lines")]] call EEM_fnc_atCheck;

    // AT346 - the panel: a file looked at shows its title and the warnings, Import and open is
    // refused before anything is sent when its terrain is missing, Cancel closes.
    _info = createHashMapFromArray [["ok", true], ["title", "AT346 mission"], ["world", "AT346NoSuchWorld"], ["entities", 12], ["versions", 2], ["branches", 1], ["exportedAt", "2026-12-15T10:20:30.000Z"], ["bytes", 20480], ["path", "C:\none\at346.json"], ["session", "sess_at346"]];
    ["show", _info] call EEM_fnc_sessImport;
    private _st = uiNamespace getVariable ["EEM_imp", createHashMap];
    private _txt = _st getOrDefault ["text", ""];
    private _go = ["go", "open"] call EEM_fnc_sessImport;
    private _stage = (uiNamespace getVariable ["EEM_imp", createHashMap]) getOrDefault ["stage", ""];
    ["cancel"] call EEM_fnc_sessImport;
    _ok = ((_st getOrDefault ["stage", ""]) isEqualTo "ready") && {(_txt find "AT346 mission") >= 0} && {(_txt find "2026-12-15 10:20 UTC") >= 0} && {(_txt find (["imp.warn.terrainMissing", "AT346NoSuchWorld"] call EEM_fnc_tr)) >= 0} && {_go isEqualTo false} && {_stage isEqualTo "ready"} && {isNil {uiNamespace getVariable "EEM_imp"}};
    ["AT346.panelState", _ok, format ["stage %1, title shown %2, date shown %3, terrain warning %4, open refused %5, closed %6", _st getOrDefault ["stage", ""], (_txt find "AT346 mission") >= 0, (_txt find "10:20 UTC") >= 0, (_txt find "AT346NoSuchWorld") >= 0, _go isEqualTo false, isNil {uiNamespace getVariable "EEM_imp"}]] call EEM_fnc_atCheck;

    // AT365-AT369: Import session through the socket (0.7.0). No case uploads or commits: the
    // frames are handed to fn_sessImport directly, and the socket test is fed made-up features.
    // EEM_imp, EEM_serverFeatures and EEM_serverFeaturesUrl are put back after.
    private _svFt = [missionNamespace getVariable "EEM_serverFeatures"];
    private _svFu = [missionNamespace getVariable "EEM_serverFeaturesUrl"];
    private _codes = ["not-connected", "socket-closed", "timeout", "import-busy", "import-rate-limited", "rate-limited", "import-bad-chunk", "import-bad-size", "import-bad-sha", "nothing-staged", "replace-needs-flag", "bad-client-id", "world-mismatch", "code-disabled", "no-trash", "trash-failed", "storage-full", "bad-json", "forbidden", "unknown-session", "not-host"];
    private _plain = [];

    // AT365 - every reason the socket path can end with has its own sentence, not "failed: code".
    _plain = _codes select { (["errText", _x] call EEM_fnc_sessImport) isEqualTo (["imp.err.other", _x] call EEM_fnc_tr) };
    ["AT365.importReasons", (count _plain) == 0, format ["%1 reasons, without their own text: %2", count _codes, _plain]] call EEM_fnc_atCheck;

    // AT366 - the visibility choice starts on the file's: public stays public, an older file with
    // none starts private; the toggle switches it.
    _info = createHashMapFromArray [["ok", true], ["title", "AT366"], ["world", worldName], ["entities", 1], ["bytes", 10], ["path", "C:\none\at366.json"], ["session", "sess_at366"], ["visibility", "public"]];
    ["show", _info] call EEM_fnc_sessImport;
    private _v1 = (uiNamespace getVariable ["EEM_imp", createHashMap]) getOrDefault ["vis", ""];
    ["vis"] call EEM_fnc_sessImport;
    private _v2 = (uiNamespace getVariable ["EEM_imp", createHashMap]) getOrDefault ["vis", ""];
    _info deleteAt "visibility";
    ["show", _info] call EEM_fnc_sessImport;
    private _v3 = (uiNamespace getVariable ["EEM_imp", createHashMap]) getOrDefault ["vis", ""];
    uiNamespace setVariable ["EEM_imp", nil];
    ["AT366.importVisibility", [_v1, _v2, _v3] isEqualTo ["public", "private", "private"], format ["file public -> %1, toggled -> %2, file without -> %3", _v1, _v2, _v3]] call EEM_fnc_atCheck;

    // AT367 - the server's inspect with no upload of ours running is ignored, and a refusal during
    // ours closes the import with its reason.
    uiNamespace setVariable ["EEM_imp", nil];
    private _i1 = ["inspected", createHashMapFromArray [["ok", true], ["staged", true]]] call EEM_fnc_sessImport;
    private _left = isNil {uiNamespace getVariable "EEM_imp"};
    uiNamespace setVariable ["EEM_imp", createHashMapFromArray [["stage", "running"], ["via", "socket"], ["how", "new"], ["info", createHashMap], ["at", -1]]];
    private _i2 = ["inspected", createHashMapFromArray [["ok", false], ["error", "import-bad-sha"]]] call EEM_fnc_sessImport;
    ["AT367.importInspectFrames", (_i1 isEqualTo false) && _left && {_i2 isEqualTo false} && {isNil {uiNamespace getVariable "EEM_imp"}}, format ["stray inspect %1 (nothing made %2), refusal %3 (closed %4)", _i1, _left, _i2, isNil {uiNamespace getVariable "EEM_imp"}]] call EEM_fnc_atCheck;

    // AT368 - the socket path opens only for the server that listed the feature, connected now.
    missionNamespace setVariable ["EEM_serverFeatures", ["sessionImport"]];
    missionNamespace setVariable ["EEM_serverFeaturesUrl", "ws://at368.invalid:1"];
    private _s1 = ["sock"] call EEM_fnc_sessImport;
    missionNamespace setVariable ["EEM_serverFeatures", []];
    missionNamespace setVariable ["EEM_serverFeaturesUrl", uiNamespace getVariable ["EEM_connUrl", ""]];
    private _s2 = ["sock"] call EEM_fnc_sessImport;
    missionNamespace setVariable ["EEM_serverFeatures", _svFt select 0];
    missionNamespace setVariable ["EEM_serverFeaturesUrl", _svFu select 0];
    ["AT368.importSocketGate", (_s1 isEqualTo false) && {_s2 isEqualTo false}, format ["features of another server %1, no feature %2", _s1, _s2]] call EEM_fnc_atCheck;

    // AT369 - "Replace this session" asks nothing with no file looked at, and never outside a
    // session or for a non-host (each refusal is a note and a log line, no confirmation queued).
    uiNamespace setVariable ["EEM_imp", nil];
    private _svCf = [uiNamespace getVariable "EEM_dockConfirm"];
    uiNamespace setVariable ["EEM_dockConfirm", []];
    private _w1 = ["swapAsk"] call EEM_fnc_sessImport;
    uiNamespace setVariable ["EEM_imp", createHashMapFromArray [["stage", "ready"], ["info", createHashMap], ["plan", createHashMap]]];
    private _w2 = false;
    if ((call EEM_fnc_actSid) == "") then { _w2 = ["swapAsk"] call EEM_fnc_sessImport; };
    private _cq = uiNamespace getVariable ["EEM_dockConfirm", []];
    uiNamespace setVariable ["EEM_imp", nil];
    uiNamespace setVariable ["EEM_dockConfirm", _svCf select 0];
    if ((call EEM_fnc_actSid) == "") then {
        ["AT369.importSwapRefused", (_w1 isEqualTo false) && {_w2 isEqualTo false} && {_cq isEqualTo []}, format ["no file %1, no session %2, confirmation queued %3", _w1, _w2, _cq]] call EEM_fnc_atCheck;
    } else {
        ["AT369.importSwapRefused", false, format ["no file %1", _w1], "in a session: the out-of-session refusal cannot be shown without asking a real question"] call EEM_fnc_atCheck;
    };

    uiNamespace setVariable ["EEM_imp", _svImp select 0];
    true
