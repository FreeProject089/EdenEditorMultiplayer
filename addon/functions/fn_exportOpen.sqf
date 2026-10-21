    // Open the exports folder (%LOCALAPPDATA%\EEM\exports) in the file explorer.
    //
    //   [] call EEM_fnc_exportOpen  ->  Boolean
    private _res = [];
    private _out = "";
    _res = "EEM" callExtension ["export.open", []];
    if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
    diag_log text format ["[EEM] exportOpen: %1", _out];
    (_out select [0, 2]) == "ok"
