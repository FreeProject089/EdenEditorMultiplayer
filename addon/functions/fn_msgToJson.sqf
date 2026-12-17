    // Encode a message HashMap as JSON.
    //   [msg] call EEM_fnc_msgToJson  ->  string
    params ["_msg"];
    ([_msg] call EEM_fnc_hashToJson)
