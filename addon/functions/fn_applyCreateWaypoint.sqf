    // entity.create of kind Waypoint. A waypoint lives in a group, given by the
    // payload's "group" uuid. A wanted group is materialised first; if the group is
    // still unresolved the create is parked (EEM_parkedWps) and replayed later.
    //   [uuid, payload] call EEM_fnc_applyCreateWaypoint
    params ["_uuid", "_payload"];
    private _gu = _payload getOrDefault ["group", ""];
    if (!(_gu isEqualType "") || {(_gu == "")}) exitWith {
        ["error", "apply", "create refused", ["uuid", _uuid, "kind", "Waypoint", "why", "payload carries no group uuid"]] call EEM_fnc_log;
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
            ["info", "apply", "waypoint parked", ["uuid", _uuid, "group", _gu, "why", "group not resolved yet"]] call EEM_fnc_log;
        } else {
            ["error", "apply", "waypoint dropped", ["uuid", _uuid, "why", "200 waypoints already parked"]] call EEM_fnc_log;
        };
        missionNamespace setVariable ["EEM_parkedWps", _parked];
    };
    private _class = _payload getOrDefault ["class", "Move"];
    private _pos = _payload getOrDefault ["position", [0, 0, 0]];
    private _wp = [_grp, _class, _pos] call EEM_fnc_createWaypoint;
    if (!([_wp] call EEM_fnc_entAlive)) exitWith {
        ["op.fail", "waypoint-failed"] call EEM_fnc_diagCount;
        ["error", "apply", "waypoint failed", ["uuid", _uuid, "group", _gu, "class", _class]] call EEM_fnc_log;
    };
    [_uuid, (get3DENEntityID _wp)] call EEM_fnc_registerEntity;
    [_uuid] call EEM_fnc_missingDrop;
    private _attrs = _payload getOrDefault ["attrs", createHashMap];
    if (_attrs isEqualType createHashMap) then {
        {
            if ((_x select [0, 2]) == "x.") then { [_wp, "Waypoint", _x, _y] call EEM_fnc_extWrite; };
            // Generic attributes travel as "a." keys (fn_genForCreate).
            if ((_x select [0, 2]) == "a.") then { [_uuid, _wp, "Waypoint", (_x select [2]), _y] call EEM_fnc_genWrite; };
        } forEach _attrs;
    };
    [_uuid, "Waypoint"] call EEM_fnc_baselineSet;
    ["info", "apply", "waypoint created", ["uuid", _uuid, "group", _gu, "cls", _class, "id", get3DENEntityID _wp]] call EEM_fnc_log;
    // Eden appends the waypoint; move it to the server's rank (may rebuild the route's tail).
    private _wpr = _payload getOrDefault ["wpIndex", nil];
    if (!isNil "_wpr") then { [_uuid, _wpr] call EEM_fnc_wpEnsureRank; };
