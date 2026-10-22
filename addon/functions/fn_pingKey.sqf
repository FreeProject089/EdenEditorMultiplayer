    // KeyDown of display 313: Alt+Q places a ping at the cursor.  -> true when it took the key
    params ["_disp", "_key", "_shift", "_ctrl", "_alt"];
    if ((_key == 16) && {_alt} && {!_ctrl} && {!_shift}) exitWith {
        ["cursor"] call EEM_fnc_pingPlace;
        true
    };
    false
