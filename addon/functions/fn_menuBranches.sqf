    // Show the known branches, or ask the server for the list if none is cached yet.
    private _rows = missionNamespace getVariable ["EEM_branches", []];
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    if ((count _rows) == 0) then {
        ["branch.list", ""] call EEM_fnc_sendCtrl;
        [(["msg.requestingBranches"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    } else {
        private _line = "";
        private _mark = "";
        {
            private _n = _x select 0;
            private _b = _x select 1;
            private _s = _x select 2;
            // Statement form, not an if-expression inside format (AGENTS.md §4.15).
            _mark = "";
            if (_n == _cur) then { _mark = "*"; };
            _line = _line + format ["%1%2(base %3, %4 op(s))  ", _mark, _n, _b, _s];
        } forEach _rows;
        [(["msg.branches", _line] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };
