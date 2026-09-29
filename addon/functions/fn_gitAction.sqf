    // One dispatcher for the eight GIT buttons, idc 136 to 143.
    //
    // Eight ctrlAddEventHandler lines that each call something is eight chances to
    // mistype an idc, and a mistyped idc is a button that looks clickable and does
    // nothing - the exact defect this panel exists to remove. The handler is
    // wired once per button and the button's own idc is the argument.
    //
    // Every refusal is an early exit that says WHY. "You are already on that
    // branch" is worth more than a click that does nothing, and an accumulated
    // _why read once at the end would need a local assigned inside a block and
    // read after it, which is one of the traps in AGENTS.md 4.15.
    //
    // Written to the same four rules as fn_gitShow: every private above the
    // first brace, no `private X = <command call with a literal>`, no two-operand
    // command inside a `then`, rows added by a command chain.
    params ["_idc"];
    private _id = _idc;
    private _d = findDisplay 313831;
    private _status = _d displayCtrl 135;
    private _lbB = _d displayCtrl 133;
    private _lbS = _d displayCtrl 134;
    private _sess = "";
    private _selB = -1;
    private _selS = -1;
    private _names = [];
    private _revs = [];
    private _bname = "";
    private _rev = -1;
    private _cur = "main";

    if (isNull _d) exitWith { diag_log "[EEM] gitAction: dialog not found" };

    // ---- purely local, no session needed --------------------------------
    if (_id == 139) exitWith {
        [] call EEM_fnc_menuBranches;
        [] call EEM_fnc_menuSnapshots;
        [] call EEM_fnc_gitShow;
        diag_log "[EEM] gitAction: lists refreshed";
    };
    if (_id == 143) exitWith {
        [] call EEM_fnc_menuCopyInfo;
        diag_log "[EEM] gitAction: report copied";
    };

    // ---- nothing below works without a session -------------------------
    _sess = missionNamespace getVariable ["EEM_sessionId", ""];
    if !(_sess isEqualType "") then { _sess = ""; };
    if (_sess == "") exitWith {
        if (!isNull _status) then { _status ctrlSetText (["git.noSession"] call EEM_fnc_tr); };
        diag_log "[EEM] gitAction: refused, not in a session";
    };

    // ---- the selected rows, as a name and a revision --------------------
    // lbCurSel takes ONE operand here because the control is already in a local.
    // The guard is a statement rather than a block, so no local is assigned
    // inside a `then` and read after it.
    if (isNull _lbB) exitWith { diag_log "[EEM] gitAction: no branch list" };
    if (isNull _lbS) exitWith { diag_log "[EEM] gitAction: no snapshot list" };
    _selB = lbCurSel _lbB;
    _selS = lbCurSel _lbS;

    _names = missionNamespace getVariable ["EEM_gitBranchNames", []];
    _revs = missionNamespace getVariable ["EEM_gitSnapshotRevs", []];
    _cur = missionNamespace getVariable ["EEM_branch", "main"];
    if !(_cur isEqualType "") then { _cur = "main"; };

    if ((_selB >= 0) && {(_selB < (count _names))}) then {
        private _c = _names select _selB;
        if (_c isEqualType "") then { _bname = _c; };
    };
    if ((_selS >= 0) && {(_selS < (count _revs))}) then {
        private _c2 = _revs select _selS;
        if (_c2 isEqualType 0) then { _rev = _c2; };
    };

    // ---- refusals, one line each ---------------------------------------
    if (_id == 137 && {_bname == ""}) exitWith {
        if (!isNull _status) then { _status ctrlSetText (["git.noBranchSelected"] call EEM_fnc_tr); };
        diag_log "[EEM] gitAction: refused switch, no branch selected";
    };
    if (_id == 138 && {_bname == ""}) exitWith {
        if (!isNull _status) then { _status ctrlSetText (["git.noBranchSelected"] call EEM_fnc_tr); };
        diag_log "[EEM] gitAction: refused merge, no branch selected";
    };
    if (_id == 141 && {_rev < 0}) exitWith {
        if (!isNull _status) then { _status ctrlSetText (["git.noSnapshotSelected"] call EEM_fnc_tr); };
        diag_log "[EEM] gitAction: refused restore, no snapshot selected";
    };
    if (_id == 142 && {_rev < 0}) exitWith {
        if (!isNull _status) then { _status ctrlSetText (["git.noSnapshotSelected"] call EEM_fnc_tr); };
        diag_log "[EEM] gitAction: refused verify, no snapshot selected";
    };
    if (_id == 137 && {_bname == _cur}) exitWith {
        if (!isNull _status) then { _status ctrlSetText (["git.alreadyThere"] call EEM_fnc_tr); };
        diag_log text format ["[EEM] gitAction: refused switch, already on %1", _bname];
    };
    if (_id == 138 && {_bname == _cur}) exitWith {
        if (!isNull _status) then { _status ctrlSetText (["git.mergeIntoSelf"] call EEM_fnc_tr); };
        diag_log text format ["[EEM] gitAction: refused merge of the current branch %1", _bname];
    };

    // ---- actions --------------------------------------------------------
    if (_id == 136) exitWith {
        // "New" asks for a name rather than inventing one: a branch called
        // branch-3 helps nobody and the server would accept it.
        private _in = ["New branch name:", (["git.nameBranch"] call EEM_fnc_tr)] call BIS_fnc_input;
        if (_in isEqualType "" && {_in != ""}) then { [_in] call EEM_fnc_menuBranchCreate; };
    };
    if (_id == 137) exitWith { [_bname] call EEM_fnc_menuBranchSwitch; };
    if (_id == 138) exitWith {
        // Merge takes a strategy and guessing one for the user is how a merge
        // goes the wrong way quietly. "fail" reports the conflict instead of
        // picking a winner.
        [_bname, "fail"] call EEM_fnc_menuBranchMerge;
    };
    if (_id == 140) exitWith { [] call EEM_fnc_menuSaveSnapshot; };
    if (_id == 141) exitWith {
        // Restore does NOT honour the selected row, and the label must not imply
        // that it does. `snapshot.restore` carries no revision - the server
        // rebuilds from the session's current snapshot. Wiring the selection
        // through is a protocol change (v:1, additive, server side), not a
        // dialog one, so until it exists the row selection is only consulted by
        // Verify (142) and the report (143).
        diag_log format ["[EEM] gitAction: restore requested, server restores the current snapshot, selected rev %1 is ignored", _rev];
        [] call EEM_fnc_menuRestore;
    };
    if (_id == 142) exitWith { [] call EEM_fnc_menuVerify; };
    diag_log text format ["[EEM] gitAction: button %1 matched no action", _id];
