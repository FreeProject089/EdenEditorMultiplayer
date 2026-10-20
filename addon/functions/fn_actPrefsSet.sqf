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
    // activeOnly: ON = the others are drawn only while they edit or move (the old
    // behaviour, they fade after 5 s of silence); OFF (default) = always visible.
    private _hasA = ("activeOnly" in _a);
    if (!_hasP && {!_hasT} && {!_hasA}) exitWith {
        ["bad-request", (["act.prefsEmpty"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _vp = _a getOrDefault ["showPeers", true];
    private _vt = _a getOrDefault ["toasts", true];
    private _va = _a getOrDefault ["activeOnly", false];
    if ((_hasP && {!(_vp isEqualType true)}) || {_hasT && {!(_vt isEqualType true)}} || {_hasA && {!(_va isEqualType true)}}) exitWith {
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
    if (_hasA) then {
        missionNamespace setVariable ["EEM_presenceActiveOnly", _va];
        profileNamespace setVariable ["EEM_presenceActiveOnly", _va];
    };
    saveProfileNamespace;
    private _curP = missionNamespace getVariable ["EEM_showPeers", true];
    private _curT = missionNamespace getVariable ["EEM_toasts", true];
    diag_log text format ["[EEM] actPrefsSet: showPeers=%1 toasts=%2", _curP, _curT];
    private _curA = missionNamespace getVariable ["EEM_presenceActiveOnly", false];
    [createHashMapFromArray [["showPeers", _curP], ["toasts", _curT], ["activeOnly", _curA]]] call EEM_fnc_actOk
