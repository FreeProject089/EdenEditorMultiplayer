    // Mission files (0.4.8): a short summary the extension pushed through poll (mfile.note).
    // The transfers themselves never reach SQF; this only tells the user what changed on disk.
    //
    //   [msg] call EEM_fnc_mfileNote  ->  bool
    //
    // actions: bound, written, backed-up, deleted, conflict, refused, sent, sent-delete.
    params [["_m", createHashMap, [createHashMap]]];
    private _a = "";
    private _p = "";
    private _by = "";
    private _why = "";
    private _t = "";
    private _ty = 0;
    private _code = false;
    _a = _m getOrDefault ["action", ""];
    _p = _m getOrDefault ["path", ""];
    _by = _m getOrDefault ["by", ""];
    _why = _m getOrDefault ["reason", ""];
    if (!(_a isEqualType "")) then { _a = ""; };
    if (!(_p isEqualType "")) then { _p = ""; };
    if (!(_by isEqualType "")) then { _by = ""; };
    if (!(_why isEqualType "")) then { _why = ""; };
    if (_by == "") then { _by = "?"; };
    _code = ((_why find "code file") >= 0);
    diag_log text format ["[EEM] mission file %1: %2 by=%3 %4", _a, _p, _by, _why];
    missionNamespace setVariable ["EEM_mfLastNote", [_a, _p, _by, _why]];
    switch (_a) do {
        case "bound": { _t = ["mfile.note.bound", _why] call EEM_fnc_tr; };
        case "backed-up": { _t = ["mfile.note.backedUp", _p] call EEM_fnc_tr; _ty = 1; };
        case "deleted": { _t = ["mfile.note.deleted", _p, _by] call EEM_fnc_tr; };
        case "conflict": {
            _t = ["mfile.note.conflict", _p] call EEM_fnc_tr;
            _ty = 1;
            if (_code) then { _t = ["mfile.note.conflictCode", _p] call EEM_fnc_tr; _ty = 2; };
        };
        case "refused": { _t = ["mfile.note.refused", _p, _why] call EEM_fnc_tr; _ty = 1; };
        case "written": {
            // a file landed: the dock line counts them; a toast per file would flood the screen
            missionNamespace setVariable ["EEM_mfWritten", (missionNamespace getVariable ["EEM_mfWritten", 0]) + 1];
            if (_code) then { _t = ["mfile.note.conflictCode", _p] call EEM_fnc_tr; _ty = 2; };
        };
        default {};
    };
    if (_t == "") exitWith {
        diag_log text format ["[EEM] mfileNote: %1 logged only", _a];
        true
    };
    [_t, _ty] call EEM_fnc_dockNote;
    true
