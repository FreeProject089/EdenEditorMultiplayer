    // Work out where to ping, then send it.
    //   ["cursor"] call EEM_fnc_pingPlace   under the mouse (hotkey, middle click)
    //   ["center"] call EEM_fnc_pingPlace   middle of the view (dock button: the mouse is over the dock)
    // On the 2D map the map position is used; in 3D the terrain point, and screenToWorld
    // returning [0,0,0] (cursor on the sky) falls back to the centre of the view.
    params [["_mode", "cursor", [""]]];
    if (!is3DEN) exitWith { false };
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
