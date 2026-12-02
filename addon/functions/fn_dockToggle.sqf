    // Label of a Settings toggle: its state box and its text in the player's language.
    //   ["dock.set.peers", true] call EEM_fnc_dockToggle  ->  "[X] Show the other users"
    // tools/dock_geometry.cjs measures every dock.set.* text with the box on its control.
    if ((count _this) < 2) exitWith { diag_log "[EEM] dockToggle: needs [key, state]"; "" };
    private _box = "[ ] ";
    if ((_this select 1) isEqualTo true) then { _box = "[X] "; };
    _box + ([_this select 0] call EEM_fnc_tr)
