    // Exports the session history: the extension downloads the archive and writes it with a
    // summary to %LOCALAPPDATA%\EEM\exports.
    //   [args] call EEM_fnc_exportHistory  ->  {ok, data:{requested}} | {ok:false, error, message}
    // The archive can be megabytes, so it never passes through SQF; we only poll export.status.
    // A server that speaks "sessionImport" gets the request over the game's socket (export.socket,
    // the same path a remote server or a tunnel takes); any other is asked over HTTP (export.start).
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [true] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _sid = "";
    private _res = [];
    private _out = "";
    _sid = call EEM_fnc_actSid;
    private _how = ["export.start", "export.socket"] select (["sock"] call EEM_fnc_sessImport);
    _res = "EEM" callExtension [_how, [_sid]];
    if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
    if !(_out isEqualType "") then { _out = ""; };
    // An extension older than 0.7.0 does not know export.socket: HTTP still reaches a member's server.
    if ((_out == "") && {_how == "export.socket"}) then {
        diag_log "[EEM] exportHistory: export.socket gave nothing (extension older than this addon), asking over HTTP";
        _how = "export.start";
        _res = "EEM" callExtension [_how, [_sid]];
        if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
        if !(_out isEqualType "") then { _out = ""; };
    };
    if ((_out select [0, 5]) == "error") exitWith {
        diag_log text format ["[EEM] exportHistory: extension refused: %1", _out];
        ["export-failed", format ["Export refused: %1", _out]] call EEM_fnc_actErr
    };
    if (_out == "") exitWith {
        ["no-extension", "The EEM extension is not loaded: nothing can be written"] call EEM_fnc_actErr
    };
    diag_log text format ["[EEM] exportHistory: started for %1 through %2 (%3)", _sid, _how, _out];
    [] spawn {
        private _t = diag_tickTime;
        private _st = "";
        private _r = [];
        private _parts = [];
        private _end = false;
        while { (!_end) && {(diag_tickTime - _t) < 90} } do {
            uiSleep 0.5;
            _r = "EEM" callExtension ["export.status", []];
            _st = "";
            if ((_r isEqualType []) && {(count _r) > 0}) then { _st = _r select 0; };
            if ((_st select [0, 4]) == "done") then {
                _end = true;
                _parts = _st splitString "|";
                missionNamespace setVariable ["EEM_lastExport", _parts];
                copyToClipboard (_parts select 1);
                [(["dock.exp.done", _parts select 1] call EEM_fnc_tr)] call EEM_fnc_dockNote;
                ["History exported", "Open the exports folder? (yes / no)", "yes", "exportOpenGo"] call EEM_fnc_dockPrompt;
            };
            if ((_st select [0, 5]) == "error") then {
                _end = true;
                // The socket path's reasons get their own sentence; anything else is shown as is.
                private _code = _st select [6];
                private _msg = "";
                _msg = switch (_code) do {
                    case "export-rate-limited": { ["exp.err.export-rate-limited"] call EEM_fnc_tr };
                    case "export-busy": { ["exp.err.export-busy"] call EEM_fnc_tr };
                    case "export-expired": { ["exp.err.export-expired"] call EEM_fnc_tr };
                    case "code-withheld": { ["exp.err.code-withheld"] call EEM_fnc_tr };
                    case "not-connected": { ["exp.err.not-connected"] call EEM_fnc_tr };
                    case "socket-closed": { ["exp.err.socket-closed"] call EEM_fnc_tr };
                    case "timeout": { ["exp.err.timeout"] call EEM_fnc_tr };
                    case "bad-part": { ["exp.err.damaged"] call EEM_fnc_tr };
                    case "bad-size": { ["exp.err.damaged"] call EEM_fnc_tr };
                    case "bad-sha": { ["exp.err.damaged"] call EEM_fnc_tr };
                    case "bad-answer": { ["exp.err.damaged"] call EEM_fnc_tr };
                    case "too-large": { ["exp.err.too-large"] call EEM_fnc_tr };
                    case "cannot-write": { ["exp.err.cannot-write"] call EEM_fnc_tr };
                    case "busy": { ["exp.err.busy"] call EEM_fnc_tr };
                    default { ["dock.exp.failed", _st] call EEM_fnc_tr };
                };
                [_msg, 2] call EEM_fnc_dockNote;
                diag_log text format ["[EEM] exportHistory: failed (%1)", _st];
            };
        };
        if (!_end) then { [(["dock.exp.timeout"] call EEM_fnc_tr), 2] call EEM_fnc_dockNote; };
    };
    [createHashMapFromArray [["requested", true]]] call EEM_fnc_actOk
