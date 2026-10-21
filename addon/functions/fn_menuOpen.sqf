    // Compatibility entry point of the old Tools menu and of the console:
    //
    //   [view]            show the dock on the page of that view
    //   [view, action]    ... and run `action` (connect | disconnect | save)
    //
    // view : status | sessions | git | activity | snapshots | people | you | docs | about | content
    // The HTML window is gone; the native dock (fn_dockShow, fn_dockTab) replaces it. The
    // menu and the toolbar call fn_dockAct directly; this stays so that a console line such
    // as   ["git"] call EEM_fnc_menuOpen   keeps working.
    params [["_view", "status", [""]], ["_action", "", [""]]];
    private _tab = 0;
    if (_view == "people") then { _tab = 1; };
    if (_view in ["git"]) then { _tab = 2; };
    if (_view in ["activity", "snapshots"]) then { _tab = 3; };
    if (_view in ["you", "docs", "about", "content"]) then { _tab = 4; };
    [true] call EEM_fnc_dockShow;
    [_tab] call EEM_fnc_dockTab;
    diag_log text format ["[EEM] menuOpen: view=%1 action=%2 -> dock page %3", _view, _action, _tab];
    if (_action == "connect") then { ["connect"] call EEM_fnc_dockAct; };
    if (_action == "disconnect") then { ["disconnect"] call EEM_fnc_dockAct; };
    if (_action == "save") then { ["saveVersion"] call EEM_fnc_dockAct; };
    true
