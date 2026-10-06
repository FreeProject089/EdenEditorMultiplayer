    // entity.create of kind Group. A group has no position and Eden gives every
    // new unit a group of its own, so the group is not created on the spot: it is
    // WANTED (uuid, payload, time). The Group link that follows adopts the auto
    // group of the unit (groupAdopt); a want nobody adopts is created explicitly by
    // groupSweep after 3 s. Idempotent: a uuid that already resolves is left alone.
    params ["_uuid", "_payload"];
    private _existing = [_uuid] call EEM_fnc_edenAny;
    if ([_existing] call EEM_fnc_entAlive) exitWith {
        diag_log text format ["[EEM] applyCreate SKIP uuid=%1 (group already resolves to a live entity)", _uuid];
    };
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    missionNamespace setVariable ["EEM_groupWants", _wants];
    if ((count _wants) >= 500) exitWith {
        diag_log text format ["[EEM] applyCreate REFUSED uuid=%1 (500 groups already wanted)", _uuid];
    };
    _wants set [_uuid, [diag_tickTime, _payload]];
    diag_log text format ["[EEM] applyCreate group WANTED uuid=%1 class=%2 (adopted by its Group link, or created after 3 s)", _uuid, _payload getOrDefault ["class", ""]];
