    // "Export history": the extension downloads the history archive of the session from the
    // server and writes it, with a readable summary, to %LOCALAPPDATA%\EEM\exports.
    //
    //   [args] call EEM_fnc_exportHistory  ->  {ok, data:{requested}} | {ok:false, error, message}
    //
    // The archive can be megabytes, so it never goes through SQF: the extension fetches
    // /v1/session/<id>/export with this client's own credentials (export.start) and a spawn here
    // polls export.status until it says done or error. Then the path is shown and the folder
    // offered (fn_dockAct "exportOpenGo").
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _sid = "";
    private _res = [];
    private _out = "";
    _sid = call EEM_fnc_actSid;
    _res = "EEM" callExtension ["export.start", [_sid]];
    if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
    if !(_out isEqualType "") then { _out = ""; };
    if ((_out select [0, 5]) == "error") exitWith {
        diag_log text format ["[EEM] exportHistory: extension refused: %1", _out];
        ["export-failed", format ["Export refused: %1", _out]] call EEM_fnc_actErr
    };
    if (_out == "") exitWith {
        ["no-extension", "The EEM extension is not loaded: nothing can be written"] call EEM_fnc_actErr
    };
    diag_log text format ["[EEM] exportHistory: started for %1 (%2)", _sid, _out];
    [] spawn {
        private _t = diag_tickTime;
        private _st = "";
        private _r = [];
        private _parts = [];
        private _end = false;
        while { (!_end) && {(diag_tickTime - _t) < 90} } do {
            sleep 0.5;
            _r = "EEM" callExtension ["export.status", []];
            _st = "";
            if ((_r isEqualType []) && {(count _r) > 0}) then { _st = _r select 0; };
            if ((_st select [0, 4]) == "done") then {
                _end = true;
                _parts = _st splitString "|";
                missionNamespace setVariable ["EEM_lastExport", _parts];
                copyToClipboard (_parts select 1);
                [format ["History exported to %1", _parts select 1]] call EEM_fnc_dockNote;
                ["History exported", "Open the exports folder? (yes / no)", "yes", "exportOpenGo"] call EEM_fnc_dockPrompt;
            };
            if ((_st select [0, 5]) == "error") then {
                _end = true;
                [format ["Export failed: %1", _st], 2] call EEM_fnc_dockNote;
            };
        };
        if (!_end) then { ["Export timed out after 90 s", 2] call EEM_fnc_dockNote; };
    };
    [createHashMapFromArray [["requested", true]]] call EEM_fnc_actOk
