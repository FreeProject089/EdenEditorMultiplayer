    // Panel action `prefs.set` {showPeers, toasts, activeOnly, mapMembers, pingSound, unsyncedNote}:
    // the live-view toggles, kept in the profile. unsyncedNote: the chat line when a change was
    // not shared (fn_unsyncedTick); the record and the badge stay either way.
    //   [args] call EEM_fnc_actPrefsSet  ->  {ok, data:{showPeers, toasts, activeOnly, mapMembers, pingSound, unsyncedNote}} | {ok:false, error, message}
    // At least one field is required and each must be a real boolean: anything else
    // is refused, so a page sending "false" as a string cannot flip a feature.
    params [["_a", createHashMap, [createHashMap]]];
    private _hasP = ("showPeers" in _a);
    private _hasT = ("toasts" in _a);
    // activeOnly: peers are drawn only while they edit or move (they fade after
    // 5 s of silence); off by default.
    private _hasA = ("activeOnly" in _a);
    // mapMembers: draw peers on the Eden 2D map. pingSound: sound on a ping.
    private _hasM = ("mapMembers" in _a);
    private _hasS = ("pingSound" in _a);
    private _hasU = ("unsyncedNote" in _a);
    if (!_hasP && {!_hasT} && {!_hasA} && {!_hasM} && {!_hasS} && {!_hasU}) exitWith {
        ["bad-request", (["act.prefsEmpty"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _vp = _a getOrDefault ["showPeers", true];
    private _vt = _a getOrDefault ["toasts", true];
    private _va = _a getOrDefault ["activeOnly", false];
    private _vm = _a getOrDefault ["mapMembers", true];
    private _vs = _a getOrDefault ["pingSound", true];
    private _vu = _a getOrDefault ["unsyncedNote", true];
    if (_hasU && {!(_vu isEqualType true)}) exitWith {
        ["bad-value", (["act.prefsBadValue"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if ((_hasM && {!(_vm isEqualType true)}) || {_hasS && {!(_vs isEqualType true)}}) exitWith {
        ["bad-value", (["act.prefsBadValue"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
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
    if (_hasM) then {
        missionNamespace setVariable ["EEM_mapMembers", _vm];
        profileNamespace setVariable ["EEM_mapMembers", _vm];
    };
    if (_hasS) then {
        missionNamespace setVariable ["EEM_pingSound", _vs];
        profileNamespace setVariable ["EEM_pingSound", _vs];
    };
    if (_hasU) then { profileNamespace setVariable ["EEM_unsyncedNotify", _vu]; };
    saveProfileNamespace;
    private _curP = missionNamespace getVariable ["EEM_showPeers", true];
    private _curT = missionNamespace getVariable ["EEM_toasts", true];
    private _curA = missionNamespace getVariable ["EEM_presenceActiveOnly", false];
    private _curM = missionNamespace getVariable ["EEM_mapMembers", true];
    private _curS = missionNamespace getVariable ["EEM_pingSound", true];
    diag_log text format ["[EEM] actPrefsSet: showPeers=%1 toasts=%2 activeOnly=%3 mapMembers=%4 pingSound=%5", _curP, _curT, _curA, _curM, _curS];
    private _curU = (profileNamespace getVariable ["EEM_unsyncedNotify", true]) isEqualTo true;
    [createHashMapFromArray [["showPeers", _curP], ["toasts", _curT], ["activeOnly", _curA], ["mapMembers", _curM], ["pingSound", _curS], ["unsyncedNote", _curU]]] call EEM_fnc_actOk
