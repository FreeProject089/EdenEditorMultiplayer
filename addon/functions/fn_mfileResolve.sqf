    // Mission files: resolve the first conflicted file, like git checkout --ours / --theirs.
    //   ["ours" | "theirs" | "both"] call EEM_fnc_mfileResolve  ->  bool (true = asked)
    // ours = the version the session had first, theirs = the one that arrived second, both =
    // both edits in sequence (text) or both files kept (binary). The server broadcasts the result.
    // Saving the file without the conflict markers resolves it too.
    params [["_choice", "", [""]]];
    private _r = [];
    private _s = "";
    private _f = [];
    private _t = "";
    if (!(_choice in ["ours", "theirs", "both"])) exitWith {
        diag_log text format ["[EEM] mfileResolve: bad choice %1", _choice];
        false
    };
    _r = "EEM" callExtension ["mfile.status", []];
    if (_r isEqualType []) then { if ((count _r) > 0) then { _s = _r select 0; }; };
    if (!(_s isEqualType "")) then { _s = ""; };
    missionNamespace setVariable ["EEM_mfStatus", _s];
    _f = _s splitString "|";
    if (((count _f) < 10) || {(_f select 3) == "0"}) exitWith {
        [["mfile.resolve.none"] call EEM_fnc_tr] call EEM_fnc_dockNote;
        diag_log "[EEM] mfileResolve: no conflicted file";
        false
    };
    "EEM" callExtension ["mfile.resolve", [_choice]];
    _t = ["mfile.resolve.sent", _f select 5, _choice] call EEM_fnc_tr;
    [_t] call EEM_fnc_dockNote;
    true
