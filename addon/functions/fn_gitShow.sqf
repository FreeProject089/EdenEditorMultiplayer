    // Fill the GIT tab: branches on the left, snapshots on the right.
    //
    // The shape is COPIED from fn_menuShowLobbies, the only list in this
    // repository that has ever compiled. Eleven attempts at this file failed
    // before that template was used, and what the failures taught is in
    // AGENTS.md 4.15. The four rules this file obeys:
    //
    //   1. Every `private` is declared ABOVE the first brace and assigned later.
    //      A private written after a closing brace is refused.
    //   2. No `private X = <command call>` where the call carries a bracket
    //      literal or takes two operands. `private _d = findDisplay 313831;` is
    //      fine; `private _t = format [...]` and `private _i = lbAdd _lb _t;`
    //      both kill the whole file.
    //   3. No two-operand command inside a `then` block. That is why there is no
    //      lbCurSel here: it needs a control and a row, and it cannot be written
    //      any other way. Dropping the preselection cost a nicety; keeping it
    //      cost the file.
    //   4. Rows are added with the command chain `_lb lbAdd format [...];`, which
    //      is the form that works and may span lines.
    private _d = findDisplay 313831;
    private _lbB = _d displayCtrl 133;
    private _lbS = _d displayCtrl 134;
    private _status = _d displayCtrl 135;
    if (isNull _d) exitWith { diag_log "[EEM] gitShow: dialog not found" };
    if (isNull _lbB) exitWith { diag_log "[EEM] gitShow: branch list missing" };
    if (isNull _lbS) exitWith { diag_log "[EEM] gitShow: snapshot list missing" };

    private _cur = "main";
    private _rows = [];
    private _snaps = [];
    private _names = [];
    private _revs = [];
    private _hint = "";
    private _empty = 0;

    lbClear _lbB;
    lbClear _lbS;

    _cur = missionNamespace getVariable ["EEM_branch", "main"];
    if !(_cur isEqualType "") then { _cur = "main"; };
    _rows = missionNamespace getVariable ["EEM_branches", []];
    if !(_rows isEqualType []) then { _rows = []; };

    {
        if (_x isEqualType []) then {
            private _n = _x select 0;
            if !(_n isEqualType "") then { _n = "?" };
            _names pushBack _n;
            _lbB lbAdd format ["%1 %2  base %3, %4 op(s)",
                if (_n == _cur) then { "*" } else { " " },
                _n, _x select 1, _x select 2];
        };
    } forEach _rows;

    // The row order is the order of _names, which is what lets a selection mean
    // something: fn_gitAction indexes this list with lbCurSel. An RscListBox row
    // is a plain string, so the name has to live somewhere - and a parallel array
    // beside the list is cheaper than a lookup table and cannot go stale on its
    // own.
    missionNamespace setVariable ["EEM_gitBranchNames", _names];

    _snaps = missionNamespace getVariable ["EEM_snapshots", []];
    if !(_snaps isEqualType []) then { _snaps = []; };

    {
        if (_x isEqualType []) then {
            private _r = _x select 0;
            if !(_r isEqualType 0) then { _r = 0 };
            _revs pushBack _r;
            _lbS lbAdd format ["r%1  %2",
                _r,
                if ((_x select 1) isEqualType "") then { _x select 1 } else { "" }];
        };
    } forEach _snaps;

    missionNamespace setVariable ["EEM_gitSnapshotRevs", _revs];

    // The status line says what is known. An empty status line is
    // indistinguishable from a broken one, so both cases say something.
    _empty = count _rows;
    if ((_empty == 0) && {(count _snaps) == 0}) then {
        if (!isNull _status) then { _status ctrlSetText (["git.nothingYet", _cur] call EEM_fnc_tr); };
    } else {
        if (!isNull _status) then {
            _status ctrlSetText format ["on %1   %2 branch(es)   %3 snapshot(s)",
                _cur, count _rows, count _snaps];
        };
    };
    diag_log text format ["[EEM] gitShow: %1 branch(es), %2 snapshot(s), on %3",
        count _rows, count _snaps, _cur];
