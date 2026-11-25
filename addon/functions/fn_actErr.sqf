    // Failure answer of a panel action, also written to the RPT.
    //   [code, message] call EEM_fnc_actErr  ->  {ok:false, error:code, message:text}
    // The message is translated text for the UI; tests and scripts match on the code.
    params [["_code", "error", [""]], ["_msg", "", [""]]];
    diag_log text format ["[EEM] act error %1: %2", _code, _msg];
    createHashMapFromArray [["ok", false], ["error", _code], ["message", _msg]]
