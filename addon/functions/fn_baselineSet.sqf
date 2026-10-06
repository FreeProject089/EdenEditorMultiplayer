    // Refresh ONE entity's baseline record after a remote op mutated it.
    //
    // This replaces the whole-mission refresh (EEM_baseline = snapshotLocal)
    // that used to run after every remote op. That refresh re-read the live
    // mission, so anything the user did locally during the debounce window (an
    // edit, a create, a delete) was folded into the baseline and never
    // announced, and snapshotLocal even adopted unregistered entities inside
    // it. Only the entity the op touched is re-read here; every other
    // difference stays visible to the next captureDiff.
    //
    // Runs where the mutation actually ran (applyDispatch), not where it was
    // queued, so it is correct whether collect3DENHistory runs its block
    // synchronously or deferred.
    params ["_uuid", ["_kind", ""]];
    private _ent = [_uuid] call EEM_fnc_edenAny;
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] baselineSet SKIP uuid=%1 (entity unresolved)", _uuid];
    };
    private _edenId = get3DENEntityID _ent;
    private _key = str _edenId;
    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    missionNamespace setVariable ["EEM_baseline", _base];
    private _ci = 0; // all3DENEntities index 0 = OBJECTS (measured, RPT shape line), not 6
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
    // caller named (applyDispatch passes the payload kind, which may be absent).
    private _ra = [_ent] call EEM_fnc_resolveAny;
    if ((_ra select 0) != "Object") then {
        private _sk = (missionNamespace getVariable ["EEM_kindsList", ["Object", "Group", "Trigger", "Logic", "Waypoint", "Marker", "Layer"]]) find (_ra select 0);
        if (_sk >= 0) then { _ci = _sk; };
    };
    private _h = [_ent, _ci] call EEM_fnc_hashAny;
    _base set [_key, [_uuid, _h select 0, _h select 1, _ent, _ci]];
