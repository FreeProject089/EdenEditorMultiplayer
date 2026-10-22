    // MouseButtonDown of display 313: Shift + middle button places a ping at the cursor.
    params ["_disp", "_btn", "_mx", "_my", "_shift", "_ctrl", "_alt"];
    if ((_btn == 2) && {_shift} && {!_ctrl} && {!_alt}) exitWith {
        ["cursor"] call EEM_fnc_pingPlace;
        true
    };
    false
