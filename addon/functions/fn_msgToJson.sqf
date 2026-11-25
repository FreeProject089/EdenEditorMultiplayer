    // Encode a message HashMap as JSON.
    params ["_msg"];
    ([_msg] call EEM_fnc_hashToJson)
