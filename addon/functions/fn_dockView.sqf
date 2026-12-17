    // The one place that decides which dock view is visible: the page group of EEM_dockTab, and no
    // other ("pages" of fn_dockGeom, every view the generator knows). fn_dockTab, fn_dockLayout (on
    // unfold; it leaves the page groups alone) and fn_dockRefresh call it, so the visible set is a
    // function of EEM_dockTab alone, whatever order clicks and refreshes come in.
    //   [] call EEM_fnc_dockView  ->  idc of the page group shown, -1 when the dock is not there
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { diag_log "[EEM] dockView: no dock, nothing shown"; -1 };
    private _pages = ["pages"] call EEM_fnc_dockGeom;
    private _n = missionNamespace getVariable ["EEM_dockTab", 0];
    if (!(_n isEqualType 0) || {_n < 0} || {_n >= (count _pages)}) then { _n = 0; };
    private _want = _pages select _n;
    private _c = controlNull;
    {
        _c = [_x] call EEM_fnc_dockCtrl;
        if ((!isNull _c) && {!((ctrlShown _c) isEqualTo (_x == _want))}) then { _c ctrlShow (_x == _want); };
    } forEach _pages;
    _want
