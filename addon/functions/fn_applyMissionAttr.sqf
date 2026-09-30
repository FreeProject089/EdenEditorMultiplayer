    params ["_payload"];
    // BINARY form: section set3DENMissionAttribute [class, value]
    private _section = _payload getOrDefault ["section", "Scenario"];
    private _key = _payload getOrDefault ["key", nil];
    private _val = _payload getOrDefault ["value", nil];
    if (isNil "_key" || {isNil "_val"} || {!(_section isEqualType "")}) exitWith {
        diag_log "[EEM] applyMissionAttr SKIP (payload lacks a usable section/key/value)";
    };
    if (!([_key, _val, _section] call EEM_fnc_attrAllowed)) exitWith {
        diag_log text format ["[EEM] applyMissionAttr REFUSED section=%1 key=%2", _section, _key];
    };
    _section set3DENMissionAttribute [_key, _val];
