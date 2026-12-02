    // Console entry point: show the dock on a given page, optionally running an action.
    //   [view]          view: status | sessions | git | activity | snapshots | people | you | docs | about | content
    //   [view, action]  action: connect | disconnect | save
    // Reached from the dock command line (open <view>); the menu and toolbar call fn_dockAct directly.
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
