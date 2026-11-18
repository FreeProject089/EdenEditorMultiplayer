    // "EEM detected a crash last time, collect logs?"
    //
    //   [] call EEM_fnc_reportCrashOffer  ->  Boolean (true = an offer was made)
    //
    // The extension writes a session marker at start and removes it at a clean exit. A marker
    // that is still there at the next start becomes crash-pending.txt (crash.pending). The
    // answer is handled by fn_dockAct "reportCrashGo". A kill from the Task Manager looks the
    // same as a crash; the offer is only an offer.
    if (!is3DEN) exitWith { false };
    private _res = [];
    private _out = "";
    _res = "EEM" callExtension ["crash.pending", []];
    if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
    if !(_out isEqualType "") then { _out = ""; };
    if (_out == "") exitWith { false };
    // Once per game process: a return from an Eden preview re-runs dockInit (0.4.9) and must not
    // ask again a question already on screen or already answered.
    if ((uiNamespace getVariable ["EEM_crashOffered", false]) isEqualTo true) exitWith {
        diag_log "[EEM] reportCrashOffer: already offered in this game, not asked again";
        false
    };
    uiNamespace setVariable ["EEM_crashOffered", true];
    diag_log text format ["[EEM] reportCrashOffer: previous session did not end cleanly: %1", _out];
    ["EEM detected a crash last time", "Collect the logs into one zip now? (yes / no)", "yes", "reportCrashGo"] call EEM_fnc_dockPrompt;
    true
