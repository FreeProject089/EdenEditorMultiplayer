    // Groups per side against the engine cap (288 per side). Past the cap, Eden cannot
    // create a unit or group on that side: the create fails here and the PCs diverge
    // ("Limite d'unités", two-PC run 2026-12-02). Run every 10 s from groupSweep.
    //   [] call EEM_fnc_groupBudget  ->  [[sideName, count], ...]
    // State for the UI (read, never write):
    //   missionNamespace EEM_groupBudget      [[sideName, count], ...]  (West, East, Guer, Civ)
    //   missionNamespace EEM_groupBudgetWarn  "" or the side name that is at 250 or more
    private _cap = 288;
    private _warnAt = 250;
    private _out = [];
    private _hot = "";
    {
        private _s = _x select 0;
        private _n = { (side _x) isEqualTo _s } count allGroups;
        _out pushBack [(_x select 1), _n];
        if ((_n >= _warnAt) && {_hot == ""}) then { _hot = _x select 1; };
    } forEach [[west, "West"], [east, "East"], [independent, "Guer"], [civilian, "Civ"]];
    missionNamespace setVariable ["EEM_groupBudget", _out];
    private _was = missionNamespace getVariable ["EEM_groupBudgetWarn", ""];
    missionNamespace setVariable ["EEM_groupBudgetWarn", _hot];
    if ((_hot != "") && {_was != _hot}) then {
        private _n2 = 0;
        { if ((_x select 0) == _hot) then { _n2 = _x select 1; }; } forEach _out;
        diag_log text format ["[EEM] groupBudget: side %1 has %2 groups (engine cap %3): new units on that side may fail to appear", _hot, _n2, _cap];
        if (is3DEN) then { systemChat (["msg.groupCap", _hot, _n2, _cap] call EEM_fnc_tr); };
    };
    if ((_hot == "") && {_was != ""}) then {
        diag_log text format ["[EEM] groupBudget: every side is below %1 groups again", _warnAt];
    };
    _out
