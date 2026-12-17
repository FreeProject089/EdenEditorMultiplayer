    // The problem report, today's backend of fn_report: the extension writes one redacted zip (RPTs,
    // EEM logs, versions, mods, settings) to %LOCALAPPDATA%\EEM\reports; crash dumps only on request.
    //   [includeDumps, options] call EEM_fnc_reportProblem  ->  true when started
    // options: "dumps=1;mission=1;perf=1;missionDir=<path>" (fn_report); the eem/*.json parts were
    // handed over before with report.put.
    // SQF only supplies the text parts. A spawn polls report.status; only "done" counts as
    // success, never the acknowledgement (AGENTS.md §4.21). The outcome goes to uiNamespace
    // EEM_reportState [state, path, message], which the report view shows.
    // The declare-then-assign pairs below are the AGENTS.md 4.15 form, on purpose: keep them.
    params [["_dumps", false, [false]], ["_opts", "", [""]]];
    private _nl = "";
    private _res = [];
    private _out = "";
    _nl = toString [10];
    private _flag = "0";
    if (_dumps isEqualTo true) then { _flag = "1"; };
    private _ver = "";
    _ver = getText (configFile >> "CfgPatches" >> "EEM" >> "versionStr");
    if (_ver == "") then { _ver = "unknown"; };
    private _pv = [];
    _pv = productVersion;
    private _pvName = "";
    private _pvBuild = "";
    _pvName = _pv select 1;
    _pvBuild = _pv select 3;
    private _arma = "";
    _arma = format ["%1 build %2", _pvName, _pvBuild];
    private _versions = "";
    _versions = format ["addon=%1", _ver];
    private _p = "";
    _p = format ["arma=%1", _arma];
    _versions = _versions + _nl;
    _versions = _versions + _p;
    private _set = "";
    private _url = "";
    private _sid = "";
    private _br = "";
    private _on = false;
    _url = missionNamespace getVariable ["EEM_menuUrl", "?"];
    _sid = missionNamespace getVariable ["EEM_sessionId", "?"];
    _br = missionNamespace getVariable ["EEM_branch", "main"];
    _on = (missionNamespace getVariable ["EEM_connected", false]) isEqualTo true;
    _set = format ["url=%1", _url];
    _p = format ["connected=%1", _on];
    _set = _set + _nl;
    _set = _set + _p;
    _p = format ["inSession=%1", _sid != "?"];
    _set = _set + _nl;
    _set = _set + _p;
    _p = format ["branch=%1", _br];
    _set = _set + _nl;
    _set = _set + _p;
    _p = format ["extState=%1", missionNamespace getVariable ["EEM_extState", "unknown"]];
    _set = _set + _nl;
    _set = _set + _p;
    _p = format ["autoSaveMin=%1", profileNamespace getVariable ["EEM_autoSaveMin", 0]];
    _set = _set + _nl;
    _set = _set + _p;
    _p = format ["presenceActiveOnly=%1", profileNamespace getVariable ["EEM_presenceActiveOnly", false]];
    _set = _set + _nl;
    _set = _set + _p;
    _p = format ["dockSide=%1", profileNamespace getVariable ["EEM_dockSide", "left"]];
    _set = _set + _nl;
    _set = _set + _p;
    // Unsynced record: counts per reason only, never names, values or paths.
    _p = format ["unsynced=%1", ["summary"] call EEM_fnc_unsyncedList];
    _set = _set + _nl;
    _set = _set + _p;
    private _mods = "";
    private _mn = "";
    {
        _mn = _x select 1;
        _mods = _mods + _mn;
        _mods = _mods + _nl;
    } forEach getLoadedModsInfo;
    if ((count _mods) > 6000) then { _mods = _mods select [0, 6000]; };
    _versions = _versions + _nl;
    _versions = _versions + format ["game.version=%1", _pv select 2];
    _versions = _versions + _nl;
    _versions = _versions + format ["game.build=%1", _pvBuild];
    _versions = _versions + _nl;
    _versions = _versions + format ["language=%1", language];
    _res = "EEM" callExtension ["report.bundle", [_flag, _set, _arma, _mods, _versions, _opts]];
    if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
    if !(_out isEqualType "") then { _out = ""; };
    if (_out == "") exitWith {
        diag_log "[EEM] reportProblem: the EEM extension is not loaded, no bundle can be written";
        uiNamespace setVariable ["EEM_reportState", ["error", "", (["dock.rep.noExt"] call EEM_fnc_tr)]];
        [(["dock.rep.noExt"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
        if (is3DEN) then { [] call EEM_fnc_dockRefresh; };
        false
    };
    if ((_out select [0, 5]) == "error") exitWith {
        diag_log text format ["[EEM] reportProblem: extension refused: %1", _out];
        uiNamespace setVariable ["EEM_reportState", ["error", "", (["dock.rep.failed", _out] call EEM_fnc_tr)]];
        [(["dock.rep.failed", _out] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
        if (is3DEN) then { [] call EEM_fnc_dockRefresh; };
        false
    };
    diag_log text format ["[EEM] reportProblem: started dumps=%1 (%2)", _flag, _out];
    uiNamespace setVariable ["EEM_reportState", ["busy", "", (["dock.rep.busy"] call EEM_fnc_tr)]];
    if (is3DEN) then { [] call EEM_fnc_dockRefresh; };
    [] spawn {
        private _t = diag_tickTime;
        private _st = "";
        private _r = [];
        private _parts = [];
        private _end = false;
        while { (!_end) && {(diag_tickTime - _t) < 300} } do {
            uiSleep 0.5;
            _r = "EEM" callExtension ["report.status", []];
            _st = "";
            if ((_r isEqualType []) && {(count _r) > 0}) then { _st = _r select 0; };
            if ((_st select [0, 4]) == "done") then {
                _end = true;
                _parts = _st splitString "|";
                "EEM" callExtension ["crash.ack", []];
                diag_log text format ["[EEM] reportProblem: done %1", _st];
                uiNamespace setVariable ["EEM_reportState", ["done", _parts select 1, (["dock.rep.done", _parts select 1] call EEM_fnc_tr)]];
                [(["dock.rep.done", _parts select 1] call EEM_fnc_tr)] call EEM_fnc_dockNote;
            };
            if ((_st select [0, 5]) == "error") then {
                _end = true;
                diag_log text format ["[EEM] reportProblem: failed %1", _st];
                uiNamespace setVariable ["EEM_reportState", ["error", "", (["dock.rep.failed", _st] call EEM_fnc_tr)]];
                [(["dock.rep.failed", _st] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
            };
        };
        if (!_end) then {
            diag_log "[EEM] reportProblem: timed out after 300 s";
            uiNamespace setVariable ["EEM_reportState", ["error", "", (["dock.rep.timeout"] call EEM_fnc_tr)]];
            [(["dock.rep.timeout"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
        };
        if (is3DEN) then { [] call EEM_fnc_dockRefresh; };
    };
    true
