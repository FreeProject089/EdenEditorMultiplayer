    // Remove rows from the unsynced record.
    //   [] call EEM_fnc_unsyncedClear                    ->  every row (the dock's Clear button)
    //   [scope] call EEM_fnc_unsyncedClear               ->  every row of one entity, "mission" or "session"
    //   [scope, prop] call EEM_fnc_unsyncedClear         ->  one row; scope "*" means any scope
    //   [scope, prop, reason] call EEM_fnc_unsyncedClear ->  only rows with that reason
    // Returns the number of rows removed. The dock's row key is "scope|prop" (fn_unsyncedList).
    private _rec = uiNamespace getVariable ["EEM_unsynced", createHashMap];
    private _scope = "";
    private _prop = "";
    private _why = "";
    if (_this isEqualType []) then {
        _scope = _this param [0, ""];
        _prop = _this param [1, ""];
        _why = _this param [2, ""];
    };
    if (!(_scope isEqualType "") || {!(_prop isEqualType "")} || {!(_why isEqualType "")}) exitWith { diag_log "[EEM] unsyncedClear: arguments are not strings, nothing removed"; 0 };
    if ((count _rec) == 0) exitWith { 0 };
    private _n = count _rec;
    if ((_scope == "") && {_prop == ""} && {_why == ""}) exitWith {
        uiNamespace setVariable ["EEM_unsynced", createHashMap];
        uiNamespace setVariable ["EEM_unsyncedCount", 0];
        diag_log text format ["[EEM] unsyncedClear: %1 row(s) removed", _n];
        _n
    };
    private _drop = [];
    if ((_scope != "") && {_scope != "*"} && {_prop != ""} && {_why == ""}) then {
        if ((_scope + "|" + _prop) in _rec) then { _drop pushBack (_scope + "|" + _prop); };
    } else {
        {
            private _okS = (_scope == "") || {_scope == "*"} || {(_y get "scope") == _scope};
            private _okP = (_prop == "") || {(_y get "prop") == _prop};
            private _okW = (_why == "") || {(_y get "reason") == _why};
            if (_okS && {_okP} && {_okW}) then { _drop pushBack _x; };
        } forEach _rec;
    };
    { _rec deleteAt _x; } forEach _drop;
    uiNamespace setVariable ["EEM_unsyncedCount", count _rec];
    if ((count _drop) > 0) then { diag_log text format ["[EEM] unsyncedClear: %1 row(s) removed (scope=%2 prop=%3 reason=%4)", count _drop, _scope, _prop, _why]; };
    count _drop
