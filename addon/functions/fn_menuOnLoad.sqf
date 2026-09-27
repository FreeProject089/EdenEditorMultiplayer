    private _d = findDisplay 313831;
    if (isNull _d) exitWith {};
    ((_d displayCtrl 40) ctrlAddEventHandler ["ButtonClick", { closeDialog 0; }]);
    ((_d displayCtrl 41) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuRefresh; }]);
    ((_d displayCtrl 42) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_menuReconnect; }]);
    ((_d displayCtrl 43) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_undoMyLast; }]);
    ((_d displayCtrl 44) ctrlAddEventHandler ["ButtonClick", { [] call EEM_fnc_redoMyLast; }]);
    [] call EEM_fnc_menuRefresh;
