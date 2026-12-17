    // Opens one card of a dock page (one card open per page).
    //   [key, pageIdc] call EEM_fnc_dockCardOpen    open it
    //   [key, -1] call EEM_fnc_dockCardOpen         title click: open it, or close it when open
    // The choice holds until the page's state changes (fn_dockRefresh, "EEM_dockCardSk").
    if ((count _this) < 2) exitWith { diag_log "[EEM] dockCardOpen: needs [key, pageIdc]"; false };
    private _key = _this select 0;
    private _page = _this select 1;
    private _toggle = _page < 0;
    {
        if (((_x select 1) isEqualTo _key) && {_page < 0}) then { _page = _x select 2; };
    } forEach (["sections"] call EEM_fnc_dockGeom);
    if (_page < 0) exitWith { diag_log text format ["[EEM] dockCardOpen: no card %1", _key]; false };
    private _cards = uiNamespace getVariable ["EEM_dockCards", createHashMap];
    if (!(_cards isEqualType createHashMap)) then { _cards = createHashMap; };
    private _sk = uiNamespace getVariable ["EEM_dockCardSk", createHashMap];
    if (!(_sk isEqualType createHashMap)) then { _sk = createHashMap; };
    private _new = _key;
    if (_toggle && {(_cards getOrDefault [_page, ""]) isEqualTo _key}) then { _new = ""; };
    private _user = uiNamespace getVariable ["EEM_dockCardUser", createHashMap];
    if (!(_user isEqualType createHashMap)) then { _user = createHashMap; };
    _user set [_page, [_sk getOrDefault [_page, ""], _new]];
    uiNamespace setVariable ["EEM_dockCardUser", _user];
    _cards set [_page, _new];
    uiNamespace setVariable ["EEM_dockCards", _cards];
    diag_log text format ["[EEM] dockCardOpen: page %1 card %2", _page, [_new, "none"] select (_new == "")];
    [] call EEM_fnc_dockRefresh;
    true
