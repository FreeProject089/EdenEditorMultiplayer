    // Place the dock: left or right of the 3D view, folded or not.
    // Eden's own panels take the right-hand 141 grid units, so "right" stops before them.
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { false };
    private _side = missionNamespace getVariable ["EEM_dockSide", "left"];
    private _fold = missionNamespace getVariable ["EEM_dockCollapsed", false];
    private _gx = pixelW * pixelGrid * 0.5;
    private _gy = pixelH * pixelGrid * 0.5;
    // Eden's PanelLeft is 60 wide and starts under the toolbar (5 + 7); the dock sits right of its
    // collapse tab (6 wide) and 0.5 below the toolbar.
    private _w = 60 * _gx;
    private _h = 91 * _gy;
    if (_fold isEqualTo true) then { _h = 5.5 * _gy; };
    private _x = safezoneX + 6 * _gx;
    if (_side == "right") then { _x = safezoneX + safezoneW - _w - 142 * _gx; };
    private _y = safezoneY + 12.5 * _gy;
    _g ctrlSetPosition [_x, _y, _w, _h];
    _g ctrlCommit 0;
    private _b = [313856] call EEM_fnc_dockCtrl;
    if (!isNull _b) then {
        if (_fold isEqualTo true) then { _b ctrlSetText "+"; } else { _b ctrlSetText "-"; };
    };
    true
