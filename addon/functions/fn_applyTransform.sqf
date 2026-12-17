    // Applies a remote entity.transform (position, rotation, waypoint rank).
    //   [uuid, payload] call EEM_fnc_applyTransform
    params ["_uuid", "_payload"];
    private _ent = [_uuid] call EEM_fnc_edenAny;
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        // Must log: a silent skip here once hid a lost transform (AGENTS.md §4.7).
        ["warn", "apply", "transform skipped", ["uuid", _uuid, "why", "entity unresolved"]] call EEM_fnc_log;
    };
    private _pos = _payload getOrDefault ["position", nil];
    private _rot = _payload getOrDefault ["rotation", nil];
    if (!isNil "_pos") then { [_ent, "position", _pos] call EEM_fnc_setAttrAny; };
    if (!isNil "_rot") then { [_ent, "rotation", _rot] call EEM_fnc_setAttrAny; };
    // A mod's state on the object (a scale) can be dropped by that write: the sheets' Object
    // refreshes run again (one lookup when no sheet has one). baselineSet follows in applyDispatch.
    if ((!isNil "_pos") || {!isNil "_rot"}) then { ["entity", _uuid, _ent] call EEM_fnc_compatRefresh; };
    // Waypoint route reorder: wpIndex is the rank the server decided.
    private _wpi = _payload getOrDefault ["wpIndex", nil];
    if (!isNil "_wpi") then { [_uuid, _wpi] call EEM_fnc_wpEnsureRank; };
    // Read-back in debug only: a remote drag streams these.
    if (missionNamespace getVariable ["EEM_debug", false]) then {
        private _now = [_ent, "position"] call EEM_fnc_getAttr;
        diag_log text format ["[EEM] applyTransform uuid=%1 want=%2 now=%3", _uuid, _pos, _now];
    };
