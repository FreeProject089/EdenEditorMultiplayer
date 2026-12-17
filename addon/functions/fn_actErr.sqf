    // Failure answer of a panel action, also written to the RPT.
    //   [code, message] call EEM_fnc_actErr  ->  {ok:false, error:code, message:text}
    // The message is translated text for the UI; tests and scripts match on the code.
    params [["_code", "error", [""]], ["_msg", "", [""]]];
    ["warn", "act", "error", ["err", _code, "why", _msg]] call EEM_fnc_log;
    createHashMapFromArray [["ok", false], ["error", _code], ["message", _msg]]
