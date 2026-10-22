    // Offer to collect logs when the previous game did not end cleanly.
    //   [] call EEM_fnc_reportCrashOffer  ->  Boolean (true = an offer was made)
    // The extension's session marker survives an unclean exit (a Task Manager kill counts
    // too) and is reported by crash.pending. The answer goes to fn_dockAct "reportCrashGo".
    if (!is3DEN) exitWith { false };
    private _res = [];
    private _out = "";
    _res = "EEM" callExtension ["crash.pending", []];
    if ((_res isEqualType []) && {(count _res) > 0}) then { _out = _res select 0; };
    if !(_out isEqualType "") then { _out = ""; };
    if (_out == "") exitWith { false };
    // Once per game process: returning from an Eden preview re-runs dockInit (AGENTS.md §4.26).
    if ((uiNamespace getVariable ["EEM_crashOffered", false]) isEqualTo true) exitWith {
        diag_log "[EEM] reportCrashOffer: already offered in this game, not asked again";
        false
    };
    uiNamespace setVariable ["EEM_crashOffered", true];
    diag_log text format ["[EEM] reportCrashOffer: previous session did not end cleanly: %1", _out];
    ["EEM detected a crash last time", "Collect the logs into one zip now? (yes / no)", "yes", "reportCrashGo"] call EEM_fnc_dockPrompt;
    true
