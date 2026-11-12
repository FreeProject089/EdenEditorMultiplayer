    // entity.create of kind Waypoint. A waypoint only exists inside a group, so the
    // create needs the group: payload "group" is the group uuid (captured by
    // makeCreateOp from the waypoint Group link). The group is resolved, or
    // materialised when it is only wanted; if it is still unresolved the create is
    // PARKED (EEM_parkedWps) and replayed by replayParked after the next remote
    // create. Created with the binary form (fn_createWaypoint).
    //   [uuid, payload] call EEM_fnc_applyCreateWaypoint
    params ["_uuid", "_payload"];
    private _gu = _payload getOrDefault ["group", ""];
    if (!(_gu isEqualType "") || {(_gu == "")}) exitWith {
        diag_log text format ["[EEM] applyCreateWaypoint REFUSED uuid=%1 (payload carries no group uuid)", _uuid];
    };
    private _grp = [_gu] call EEM_fnc_edenAny;
    if (!([_grp] call EEM_fnc_entAlive)) then {
        if ([_gu] call EEM_fnc_groupMaterialize) then { missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25]; };
        _grp = [_gu] call EEM_fnc_edenAny;
    };
    if (!([_grp] call EEM_fnc_entAlive)) exitWith {
        private _parked = missionNamespace getVariable ["EEM_parkedWps", []];
        if ((count _parked) < 200) then {
            _parked pushBack [_uuid, _payload, diag_tickTime];
            diag_log text format ["[EEM] applyCreateWaypoint PARKED uuid=%1 (group %2 not resolved yet)", _uuid, _gu];
        } else {
            diag_log text format ["[EEM] applyCreateWaypoint DROPPED uuid=%1 (200 waypoints already parked)", _uuid];
        };
        missionNamespace setVariable ["EEM_parkedWps", _parked];
    };
    private _class = _payload getOrDefault ["class", "Move"];
    private _pos = _payload getOrDefault ["position", [0, 0, 0]];
    private _wp = [_grp, _class, _pos] call EEM_fnc_createWaypoint;
    if (!([_wp] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] applyCreateWaypoint FAILED uuid=%1 group=%2 class=%3 (no waypoint was created)", _uuid, _gu, _class];
    };
    [_uuid, (get3DENEntityID _wp)] call EEM_fnc_registerEntity;
    [_uuid] call EEM_fnc_missingDrop;
    private _attrs = _payload getOrDefault ["attrs", createHashMap];
    if (_attrs isEqualType createHashMap) then {
        {
            if ((_x select [0, 2]) == "x.") then { [_wp, "Waypoint", _x, _y] call EEM_fnc_extWrite; };
            // Generic attributes (0.4.4): the create op carries them as "a." keys (fn_genForCreate);
            // only the "x." ones were applied, so a waypoint arrived without them.
            if ((_x select [0, 2]) == "a.") then { [_uuid, _wp, "Waypoint", (_x select [2]), _y] call EEM_fnc_genWrite; };
        } forEach _attrs;
    };
    [_uuid, "Waypoint"] call EEM_fnc_baselineSet;
    diag_log text format ["[EEM] applyCreateWaypoint ok uuid=%1 group=%2 class=%3 id=%4", _uuid, _gu, _class, get3DENEntityID _wp];
    // 0.4.6: Eden appended it; put it where the server says (rebuilds the tail of the route if needed).
    private _wpr = _payload getOrDefault ["wpIndex", nil];
    if (!isNil "_wpr") then { [_uuid, _wpr] call EEM_fnc_wpEnsureRank; };
