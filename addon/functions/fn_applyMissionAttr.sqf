    // Applies a remote mission attribute change.
    params ["_payload"];
    // Binary form: section set3DENMissionAttribute [class, value] (AGENTS.md §4.6).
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
    // Re-read into the mission baseline (the engine may normalise the value) so
    // captureMission does not echo the remote write.
    if (missionNamespace getVariable ["EEM_missionReady", false]) then {
        private _rv = _section get3DENMissionAttribute _key;
        if (isNil "_rv") then { _rv = _val; };
        private _mb = missionNamespace getVariable ["EEM_missionBaseline", createHashMap];
        private _mk = _section + "." + _key;
        _mb set [_mk, [_section, _key, _rv]];
        missionNamespace setVariable ["EEM_missionBaseline", _mb];
    };
