    // entity.create of kind Group. Eden gives every new unit a group of its own, so
    // the group is only recorded as wanted: the Group link that follows adopts the
    // unit's auto group (groupAdopt), and groupSweep creates any want left after 3 s.
    // Idempotent: a uuid that already resolves is left alone.
    //   [uuid, payload] call EEM_fnc_applyCreateGroup
    params ["_uuid", "_payload"];
    private _existing = [_uuid] call EEM_fnc_edenAny;
    if ([_existing] call EEM_fnc_entAlive) exitWith {
        ["info", "apply", "create skipped", ["uuid", _uuid, "kind", "Group", "why", "already resolves to a live entity"]] call EEM_fnc_log;
    };
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    missionNamespace setVariable ["EEM_groupWants", _wants];
    if ((count _wants) >= 500) exitWith {
        ["error", "apply", "create refused", ["uuid", _uuid, "kind", "Group", "why", "500 groups already wanted"]] call EEM_fnc_log;
    };
    _wants set [_uuid, [diag_tickTime, _payload]];
    ["info", "apply", "group wanted", ["uuid", _uuid, "cls", _payload getOrDefault ["class", ""]]] call EEM_fnc_log;
