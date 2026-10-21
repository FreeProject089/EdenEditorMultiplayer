    // Positions the dock left or right of the 3D view, folded or not.
    // Eden's own panels take the right-hand 141 grid units, so "right" stops before them.
    private _g = [313850] call EEM_fnc_dockCtrl;
    if (isNull _g) exitWith { false };
    private _side = missionNamespace getVariable ["EEM_dockSide", "left"];
    private _fold = missionNamespace getVariable ["EEM_dockCollapsed", false];
    private _gx = pixelW * pixelGrid * 0.5;
    private _gy = pixelH * pixelGrid * 0.5;
    // Eden's PanelLeft is 60 wide below the toolbar (5 + 7); the dock sits right of its
    // collapse tab (6 wide), 0.5 below the toolbar.
    private _w = 60 * _gx;
    private _h = 91 * _gy;
    if (_fold isEqualTo true) then { _h = 5.5 * _gy; };
    // Not _x/_y: those are the forEach / hashmap iteration variables (AGENTS.md §4.16).
    private _px = safezoneX + 6 * _gx;
    if (_side == "right") then { _px = safezoneX + safezoneW - _w - 142 * _gx; };
    private _py = safezoneY + 12.5 * _gy;
    _g ctrlSetPosition [_px, _py, _w, _h];
    _g ctrlCommit 0;
    private _b = [313856] call EEM_fnc_dockCtrl;
    if (!isNull _b) then {
        if (_fold isEqualTo true) then { _b ctrlSetText "+"; } else { _b ctrlSetText "-"; };
    };
    true
