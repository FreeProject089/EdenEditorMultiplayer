    // Work out where to ping, then send it.  ->  true if a ping went out
    //   ["cursor"] call EEM_fnc_pingPlace   under the mouse (hotkey, middle click)
    //   ["center"] call EEM_fnc_pingPlace   middle of the view (dock button: the mouse is over the dock)
    //   ["menu"] call EEM_fnc_pingPlace     the point Eden's right-click menu was opened on
    // On the 2D map the map position is used; in 3D the terrain point, and screenToWorld
    // returning [0,0,0] (cursor on the sky) falls back to the centre of the view.
    params [["_mode", "cursor", [""]]];
    if (!is3DEN) exitWith { false };
    // Eden keeps the clicked point of its right-click menu in uiNamespace; the mouse itself is over the
    // menu entry by now. Without a usable point (the variable is the engine's, not ours) the cursor is used.
    private _menuAt = uiNamespace getVariable ["bis_fnc_3DENEntityMenu_data", []];
    private _menuPos = [];
    if ((_menuAt isEqualType []) && {(count _menuAt) > 0} && {(_menuAt select 0) isEqualType []}) then { _menuPos = _menuAt select 0; };
    if ((_mode == "menu") && {(count _menuPos) >= 2} && {(_menuPos select 0) isEqualType 0} && {(_menuPos select 1) isEqualType 0}) exitWith {
        uiNamespace setVariable ["EEM_pingPlacedAt", [(_menuPos select 0), (_menuPos select 1), 0]];
        [[(_menuPos select 0), (_menuPos select 1), 0]] call EEM_fnc_pingSend
    };
    if (_mode == "menu") then { diag_log "[EEM] pingPlace: no point from the right-click menu, using the cursor"; };
    private _mouse = getMousePosition;
    if (_mode == "center") then { _mouse = [0.5, 0.5]; };
    private _map = uiNamespace getVariable ["EEM_mapCtrl", controlNull];
    private _pos = [0, 0, 0];
    private _w = [0, 0];
    if ((!isNull _map) && {ctrlShown _map}) then {
        _w = _map ctrlMapScreenToWorld _mouse;
        _pos = [(_w select 0), (_w select 1), 0];
    } else {
        _pos = screenToWorld _mouse;
        if (((_pos select 0) == 0) && {(_pos select 1) == 0}) then { _pos = screenToWorld [0.5, 0.5]; };
    };
    if (((_pos select 0) == 0) && {(_pos select 1) == 0}) exitWith {
        diag_log "[EEM] pingPlace: no world position under the cursor";
        false
    };
    [_pos] call EEM_fnc_pingSend
