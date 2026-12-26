    // Make sure EEM runs again after an Eden preview (AGENTS.md §4.26). Safe to call any time.
    //   [source] call  EEM_fnc_previewEnsure   dock click: decides at once   ->  true if re-armed
    //   [source] spawn EEM_fnc_previewEnsure   preview-end events, dock onLoad: waits for Eden
    // Sources: "configEnd", "scriptEnd", "dockLoad", "dock", "missionNew". Several fire for one return, so the
    // decision (fn_previewResume) runs unscheduled: the first does the work, the others find it done.
    // "dock" never waits: Eden is open by definition when the dock is clicked.
    params [["_src", "?", [""]]];
    private _res = false;
    private _t0 = diag_tickTime;
    if (canSuspend && {(_src != "dock")}) then {
        waitUntil { uiSleep 0.5; (is3DEN && {!isNull (findDisplay 313)}) || {((diag_tickTime - _t0) > 60)} };
        uiSleep 1;
    };
    if (!is3DEN) exitWith {
        diag_log text format ["[EEM] preview: ensure from %1 gave up, Eden is not open", _src];
        false
    };
    isNil { _res = [_src] call EEM_fnc_previewResume; };
    _res
