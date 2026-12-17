    // Refresh one entity's baseline record after a remote op changed it.
    // Only that entity is re-read: refreshing the whole mission would fold local
    // edits made meanwhile into the baseline, and they would never be sent.
    // Called where the change actually ran (applyDispatch and the appliers it reaches), not
    // where it was queued.
    //   [uuid, kind?] call EEM_fnc_baselineSet
    params ["_uuid", ["_kind", ""]];
    private _ent = [_uuid] call EEM_fnc_edenAny;
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] baselineSet SKIP uuid=%1 (entity unresolved)", _uuid];
    };
    private _edenId = get3DENEntityID _ent;
    private _key = str _edenId;
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    missionNamespace setVariable ["EEM_baseline", _base];
    private _ci = 0; // all3DENEntities index 0 = objects (AGENTS.md §4.20)
    private _old = _base getOrDefault [_key, nil];
    if (!isNil "_old") then {
        if ((count _old) >= 5) then { _ci = _old select 4; };
    };
    if (_kind isEqualType "") then {
        if (_kind != "") then {
            private _k = (missionNamespace getVariable ["EEM_kindsList", ["Object", "Group", "Trigger", "Logic", "Waypoint", "Marker", "Layer"]]) find _kind;
            if (_k >= 0) then { _ci = _k; };
        };
    };
    // A group, waypoint or marker is identified by its shape, not by the kind the
    // caller passed (the payload kind may be absent).
    private _ra = [_ent] call EEM_fnc_resolveAny;
    if ((_ra select 0) != "Object") then {
        private _sk = (missionNamespace getVariable ["EEM_kindsList", ["Object", "Group", "Trigger", "Logic", "Waypoint", "Marker", "Layer"]]) find (_ra select 0);
        if (_sk >= 0) then { _ci = _sk; };
    };
    private _h = [_ent, _ci] call EEM_fnc_hashAny;
    _base set [_key, [_uuid, _h select 0, _h select 1, _ent, _ci]];
