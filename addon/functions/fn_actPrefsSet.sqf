    // K5-adjacent: prefs.set {showPeers, toasts}
    //   [args] call EEM_fnc_actPrefsSet  ->  {ok, data:{showPeers, toasts}} | {ok:false, error, message}
    //
    // The two user toggles of the live view: draw the other users in the 3D view
    // (EEM_showPeers, read by drawPresence) and the "Alice moved 3 objects" toasts
    // (EEM_toasts, read by activityFlush and missingNotify). Both fields are
    // optional, at least one is required, and each must be a real boolean:
    // anything else is refused rather than coerced, so a page bug cannot switch
    // the feature off by sending "false" as a string. Persisted in the profile;
    // preInit reads them back.
    params [["_a", createHashMap, [createHashMap]]];
    private _hasP = ("showPeers" in _a);
    private _hasT = ("toasts" in _a);
    if (!_hasP && {!_hasT}) exitWith {
        ["bad-request", (["act.prefsEmpty"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _vp = _a getOrDefault ["showPeers", true];
    private _vt = _a getOrDefault ["toasts", true];
    if ((_hasP && {!(_vp isEqualType true)}) || {_hasT && {!(_vt isEqualType true)}}) exitWith {
        ["bad-value", (["act.prefsBadValue"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (_hasP) then {
        missionNamespace setVariable ["EEM_showPeers", _vp];
        profileNamespace setVariable ["EEM_showPeers", _vp];
    };
    if (_hasT) then {
        missionNamespace setVariable ["EEM_toasts", _vt];
        profileNamespace setVariable ["EEM_toasts", _vt];
    };
    saveProfileNamespace;
    private _curP = missionNamespace getVariable ["EEM_showPeers", true];
    private _curT = missionNamespace getVariable ["EEM_toasts", true];
    diag_log text format ["[EEM] actPrefsSet: showPeers=%1 toasts=%2", _curP, _curT];
    [createHashMapFromArray [["showPeers", _curP], ["toasts", _curT]]] call EEM_fnc_actOk
