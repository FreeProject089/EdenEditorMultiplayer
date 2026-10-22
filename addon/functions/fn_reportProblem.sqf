    // "Report a problem": ONE zip with everything needed to understand a crash.
    //
    //   [includeDumps] call EEM_fnc_reportProblem  ->  Boolean (true = started)
    //
    // The extension (report.bundle) writes %LOCALAPPDATA%\EEM\reports\EEM-report-<date>.zip:
    // the 3 newest Arma RPTs in full, the EEM logs, the versions, the mod list and the EEM
    // settings, with admin tokens, resume tokens and passwords masked and the Windows user name
    // replaced by %USER% (REDACTION.txt inside says what was masked). Crash dumps are listed by
    // name only unless includeDumps is true.
    //
    // SQF only supplies TEXT that ends up inside files (versions, settings, mod list). The zip is
    // too big to pass through SQF, so a spawn polls report.status and then opens Explorer on the
    // zip. Never report success on the acknowledgement: only "done" counts (AGENTS 4.21).
    params [["_dumps", false, [false]]];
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
    _p = format ["session=%1", _sid];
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
    private _mods = "";
    private _mn = "";
    {
        _mn = _x select 1;
        _mods = _mods + _mn;
        _mods = _mods + _nl;
    } forEach getLoadedModsInfo;
    if ((count _mods) > 6000) then { _mods = _mods select [0, 6000]; };
    _res = "EEM" callExtension ["report.bundle", [_flag, _set, _arma, _mods, _versions]];
    if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
    if !(_out isEqualType "") then { _out = ""; };
    if (_out == "") exitWith {
        diag_log "[EEM] reportProblem: the EEM extension is not loaded, no bundle can be written";
        ["The EEM extension is not loaded: no report can be written. Send the Arma .rpt from %LOCALAPPDATA%\Arma 3 instead.", 2] call EEM_fnc_dockNote;
        false
    };
    if ((_out select [0, 5]) == "error") exitWith {
        diag_log text format ["[EEM] reportProblem: extension refused: %1", _out];
        [format ["Report refused: %1", _out], 2] call EEM_fnc_dockNote;
        false
    };
    diag_log text format ["[EEM] reportProblem: started dumps=%1 (%2)", _flag, _out];
    ["Collecting the logs..."] call EEM_fnc_dockNote;
    [] spawn {
        private _t = diag_tickTime;
        private _st = "";
        private _r = [];
        private _parts = [];
        private _end = false;
        while { (!_end) && {(diag_tickTime - _t) < 300} } do {
            sleep 0.5;
            _r = "EEM" callExtension ["report.status", []];
            _st = "";
            if ((_r isEqualType []) && {(count _r) > 0}) then { _st = _r select 0; };
            if ((_st select [0, 4]) == "done") then {
                _end = true;
                _parts = _st splitString "|";
                copyToClipboard (_parts select 1);
                "EEM" callExtension ["crash.ack", []];
                "EEM" callExtension ["report.open", []];
                diag_log text format ["[EEM] reportProblem: done %1", _st];
                [format ["Report ready (path copied): %1. Send this zip.", _parts select 1]] call EEM_fnc_dockNote;
            };
            if ((_st select [0, 5]) == "error") then {
                _end = true;
                [format ["Report failed: %1", _st], 2] call EEM_fnc_dockNote;
            };
        };
        if (!_end) then { ["Report timed out after 300 s", 2] call EEM_fnc_dockNote; };
    };
    true
