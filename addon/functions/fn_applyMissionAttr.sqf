    // Applies a remote mission attribute change.
    //   [payload] call EEM_fnc_applyMissionAttr      payload = {section, key, value}
    params ["_payload"];
    // Binary form: section set3DENMissionAttribute [class, value] (AGENTS.md §4.6). Swap the two
    // sides and the engine accepts it, writes nothing and says nothing; the attribute just keeps
    // its default and you go looking for a sync bug that is not there.
    private _section = _payload getOrDefault ["section", "Scenario"];
    private _key = _payload getOrDefault ["key", nil];
    private _val = _payload getOrDefault ["value", nil];
    // No value: the version this session went back to (restore, revert, merge) never had it set.
    if ((!isNil "_key") && {isNil "_val"} && {_section isEqualTo "EEMCompat"} && {_key isEqualType ""}) exitWith { ["drop", _key] call EEM_fnc_compatBridge; };
    if ((!isNil "_key") && {isNil "_val"} && {_key isEqualType ""} && {_section isEqualType ""}) then {
        private _def = (["Mission", _section] call EEM_fnc_attrDefaults) getOrDefault [_key, nil];
        if (!isNil "_def") then { _val = _def; };
    };
    if (isNil "_key" || {isNil "_val"} || {!(_section isEqualType "")}) exitWith {
        ["warn", "apply", "mission attribute skipped", ["section", _section, "attr", if (isNil "_key") then { "?" } else { _key }, "why", "no usable value, and no plain default in the config to go back to"]] call EEM_fnc_log;
    };
    // A mod's own state carried by a compatibility bridge (fn_compatBridge), not an Eden attribute.
    if (_section == "EEMCompat") exitWith { ["recv", _key, _val] call EEM_fnc_compatBridge; };
    private _diag = missionNamespace getVariable ["EEM_compatDiag", false];
    if (!([_key, _val, _section] call EEM_fnc_attrAllowed)) exitWith {
        ["warn", "apply", "mission attribute refused", ["section", _section, "attr", _key, "why", "allowlist or code gate"]] call EEM_fnc_log;
        if (_diag) then { diag_log text format ["[EEM] compatDiag REFUSED kind=Mission key=%1.%2 (allowlist or code gate)", _section, _key]; };
        ["refused", "mission", "Mission", "", format ["%1.%2", _section, _key], (["remote_rule", "remote_code_off"] select ([format ["%1", _key], format ["%1", _section]] call EEM_fnc_isCodeKey)), ""] call EEM_fnc_unsyncedRemote;
    };
    private _why = ["Mission", (_section + "." + _key), _val] call EEM_fnc_compatRule;
    if (_why != "") exitWith {
        ["warn", "apply", "mission attribute refused", ["section", _section, "attr", _key, "why", _why]] call EEM_fnc_log;
        if (_diag) then { diag_log text format ["[EEM] compatDiag REFUSED kind=Mission key=%1.%2 (%3)", _section, _key, _why]; };
        ["refused", "mission", "Mission", "", format ["%1.%2", _section, _key], (["remote_rule", "remote_code_off"] select (((_why find "allow init") >= 0) || {(_why find "<execute") >= 0})), ""] call EEM_fnc_unsyncedRemote;
    };
    _section set3DENMissionAttribute [_key, _val];
    ["applied", "mission", format ["%1.%2", _section, _key]] call EEM_fnc_unsyncedRemote;
    // Environment values are only stored by the write: show them in this view too.
    if (_section == "Intel") then { [_key, _val] call EEM_fnc_envPreview; };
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
    if (_diag) then { diag_log text format ["[EEM] compatDiag APPLIED kind=Mission key=%1.%2", _section, _key]; };
    ["Mission", (_section + "." + _key), objNull, _val] call EEM_fnc_compatRefresh;
