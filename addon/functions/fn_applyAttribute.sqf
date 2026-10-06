    params ["_uuid", "_payload"];
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith {
        diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 (entity unresolved)", _uuid];
    };
    private _key = _payload getOrDefault ["key", nil];
    private _val = _payload getOrDefault ["value", nil];
    private _rem = _payload getOrDefault ["remove", false];
    if (isNil "_key") exitWith {
        diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 (payload has no key)", _uuid];
    };
    if (_rem isEqualTo true) exitWith {
        [_ent, _key, [], true] call EEM_fnc_setAttrSafe;
    };
    if (isNil "_val") exitWith {
        diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 key=%2 (payload has no value)", _uuid, _key];
    };
    [_ent, _key, _val, false] call EEM_fnc_setAttrSafe;
