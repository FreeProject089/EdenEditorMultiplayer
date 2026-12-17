    // Offer to collect logs when the previous game did not end cleanly.
    //   [] call EEM_fnc_reportCrashOffer  ->  Boolean (true = an offer was made)
    // The extension's session marker survives an unclean exit (a Task Manager kill counts
    // too) and is reported by crash.pending. The answer goes to fn_dockAct "reportCrashGo".
    // Asked ONCE per incident: the marker's text (it holds the time of the session that did not end)
    // is its identity, kept in the profile as EEM_crashAsked when the question is shown. Whatever
    // the answer (yes, no, Cancel, Escape) the same marker is not asked about again; a new incident
    // writes a new text and is asked about. "No" and a finished report also delete the marker.
    // Otherwise the question would come back at every start while the file exists.
    // Not in an autotest run: the question is a modal prompt and failed AT12 ("prompt-left-open")
    // on a stale marker from an earlier day. The marker is kept for the next normal start.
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
    if (!isNil {missionNamespace getVariable "EEM_atStep"}) exitWith {
        diag_log "[EEM] reportCrashOffer: autotest running, question not shown (the marker is kept)";
        false
    };
    private _id = str (hashValue _out);
    if ((profileNamespace getVariable ["EEM_crashAsked", ""]) isEqualTo _id) exitWith {
        diag_log "[EEM] reportCrashOffer: this incident was already asked about, not asked again";
        false
    };
    profileNamespace setVariable ["EEM_crashAsked", _id];
    saveProfileNamespace;
    uiNamespace setVariable ["EEM_crashOffered", true];
    diag_log text format ["[EEM] reportCrashOffer: previous session did not end cleanly: %1", _out];
    [(["dock.rep.crashTitle"] call EEM_fnc_tr), (["dock.rep.crashAsk"] call EEM_fnc_tr), "yes", "reportCrashGo"] call EEM_fnc_dockPrompt;
    true
