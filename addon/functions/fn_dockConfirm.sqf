    // Asks once, in the dock footer, before an action that cannot be undone.
    //   [question, goId, arg] call EEM_fnc_dockConfirm
    // Confirm runs [goId, arg] through fn_dockAct (case confirmYes); Cancel or 60 s drops it.
    if ((count _this) < 3) exitWith { diag_log "[EEM] dockConfirm: needs [question, goId, arg]"; false };
    uiNamespace setVariable ["EEM_dockConfirm", [_this select 1, _this select 2, diag_tickTime, _this select 0]];
    diag_log text format ["[EEM] dockConfirm: %1 %2 waits for Confirm", _this select 1, _this select 2];
    [] call EEM_fnc_dockRefresh;
    true
