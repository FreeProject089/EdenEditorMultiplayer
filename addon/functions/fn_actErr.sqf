    // Build the failure answer of a K5 action, and log it.
    //
    //   [code, message] call EEM_fnc_actErr  ->  {ok:false, error:code, message:text}
    //
    // The message is HUMAN text (already translated by the caller); the UI shows it
    // and the code is what a test or a script matches on. An error is never
    // swallowed here: it is written to the RPT so a report can quote it.
    params [["_code", "error", [""]], ["_msg", "", [""]]];
    diag_log text format ["[EEM] act error %1: %2", _code, _msg];
    createHashMapFromArray [["ok", false], ["error", _code], ["message", _msg]]
