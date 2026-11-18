    // Make sure EEM runs again after an Eden preview. Safe to call from anywhere, any time.
    //
    //   [source] call  EEM_fnc_previewEnsure   (dock click: decides at once)
    //   [source] spawn EEM_fnc_previewEnsure   (preview-end events, dock onLoad: waits for Eden)
    //
    // Sources: "configEnd" (Cfg3DEN onMissionPreviewEnd), "scriptEnd" (scripted
    // OnMissionPreviewEnd), "dockLoad" (onLoad of the dock, i.e. display 313 created again),
    // "dock" (the top of every EEM_fnc_dockAct). Several fire for one return: the decision runs
    // UNSCHEDULED (isNil) so the first one does the work and the others find a live Eden.
    // The decision itself is fn_previewResume. "dock" never waits: a dock action may be called
    // from a scheduled script (the autotest does), and Eden is open by definition there.
    params [["_src", "?", [""]]];
    private _res = false;
    private _t0 = diag_tickTime;
    if (canSuspend && {(_src != "dock")}) then {
        waitUntil { sleep 0.5; (is3DEN && {!isNull (findDisplay 313)}) || {((diag_tickTime - _t0) > 60)} };
        sleep 1;
    };
    if (!is3DEN) exitWith {
        diag_log text format ["[EEM] preview: ensure from %1 gave up, Eden is not open", _src];
        false
    };
    isNil { _res = [_src] call EEM_fnc_previewResume; };
    _res
