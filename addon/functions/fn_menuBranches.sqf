    private _rows = missionNamespace getVariable ["EEM_branches", []];
    private _cur = missionNamespace getVariable ["EEM_branch", "main"];
    if ((count _rows) == 0) then {
        ["branch.list", ""] call EEM_fnc_sendCtrl;
        systemChat "[EEM] requesting branch list...";
    } else {
        private _line = "";
        {
            private _n = _x select 0;
            private _b = _x select 1;
            private _s = _x select 2;
            _line = _line + format ["%1%2(base %3, %4 op(s))  ", if (_n == _cur) then { "*" } else { "" }, _n, _b, _s];
        } forEach _rows;
        systemChat format ["[EEM] branches: %1", _line];
    };
