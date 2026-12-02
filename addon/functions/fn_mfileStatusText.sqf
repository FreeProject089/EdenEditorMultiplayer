    // Mission files: the dock line text, from the extension's mfile.status string.
    //   [status] call EEM_fnc_mfileStatusText  ->  string
    // status = state|synced|pending|conflicts|mission|firstConflict|conflictIsCode|allowCode|detail|total
    // An empty field is written "-", since splitString drops empty fields.
    // tn: the session's mission name (fn_localCopyTarget), for "save the mission as <name>".
    params [["_s", "", [""]], ["_tn", "", [""]]];
    private _f = [];
    private _st = "";
    private _t = "";
    _f = _s splitString "|";
    if ((count _f) < 10) exitWith { ["mfile.status.off"] call EEM_fnc_tr };
    _st = _f select 0;
    switch (_st) do {
        case "disabled": { _t = ["mfile.status.disabled"] call EEM_fnc_tr; };
        case "waiting-save": { _t = ["mfile.status.waitSave", _f select 4, _f select 9] call EEM_fnc_tr; };
        case "waiting-host": { _t = ["mfile.status.waitHost"] call EEM_fnc_tr; };
        case "wrong-mission": { _t = ["mfile.status.wrong", _f select 4, _f select 9] call EEM_fnc_tr; };
        case "locked": { _t = ["mfile.status.locked", _f select 4] call EEM_fnc_tr; };
        case "syncing": { _t = ["mfile.status.syncing", _f select 2] call EEM_fnc_tr; };
        case "synced": { _t = ["mfile.status.synced", _f select 1] call EEM_fnc_tr; };
        default { _t = ["mfile.status.off"] call EEM_fnc_tr; };
    };
    // Nothing announced yet: anyone with the edit right starts file sync by saving under the
    // session's name (0.6.0; before, a member waited for the host's save).
    if ((_st == "waiting-host") || {(_st == "waiting-save") && {(_f select 4) == "-"}}) then {
        _t = ["mfile.status.waitHost"] call EEM_fnc_tr;
        if (_tn != "") then { _t = ["mfile.status.saveToStart", _tn] call EEM_fnc_tr; };
    };
    if (((_f select 3) != "0") && {_st in ["synced", "syncing"]}) then { _t = ["mfile.status.conflict", _f select 3, _f select 5] call EEM_fnc_tr; };
    if (((_f select 7) == "0") && {_st in ["synced", "syncing", "waiting-save"]}) then { _t = _t + (["mfile.status.codeOff"] call EEM_fnc_tr); };
    _t
