    // app.open: open the EEM desktop app (EEM.exe) from Eden.
    //   [] call EEM_fnc_openApp  ->  {ok:true, data:{how}} | {ok:false, error, message}
    //   how = "app"       EEM.exe was found and started
    //   how = "download"  not found: the browser opens the download page
    // The extension picks the path and URL from fixed places; SQF passes no argument, so
    // nothing from the mission, network or a player can reach ShellExecute.
    // callExtension is used directly because the answer is not a transport frame.
    params [["_a", createHashMap, [createHashMap]]];
    private _rv = "EEM" callExtension ["app.open", []];
    private _raw = "";
    if (_rv isEqualType []) then {
        if ((count _rv) > 0) then { _raw = _rv select 0; };
    };
    if (!(_raw isEqualType "")) then { _raw = ""; };
    if (_raw == "") exitWith {
        ["no-extension", "the EEM extension did not answer (is EEM_x64.dll loaded? the game must run without BattlEye)"] call EEM_fnc_actErr
    };
    if ((_raw select [0, 6]) == "error:") exitWith {
        private _code = _raw select [6];
        [_code, "the app could not be opened"] call EEM_fnc_actErr
    };
    diag_log text format ["[EEM] openApp: %1", _raw];
    [createHashMapFromArray [["how", _raw]]] call EEM_fnc_actOk
