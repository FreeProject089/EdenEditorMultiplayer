    // Applies a remote entity.attribute: "x." extension attributes, "a." generic
    // attributes, or a plain Eden attribute on an object.
    params ["_uuid", "_payload"];
    private _ent = [_uuid] call EEM_fnc_edenAny;
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 (entity unresolved)", _uuid];
    };
    private _key = _payload getOrDefault ["key", nil];
    private _val = _payload getOrDefault ["value", nil];
    private _rem = _payload getOrDefault ["remove", false];
    if (isNil "_key") exitWith {
        diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 (payload has no key)", _uuid];
    };
    // Extension attribute ("x." + name): group callsign, trigger area, marker text...
    if ((_key isEqualType "") && {((_key select [0, 2]) == "x.")}) exitWith {
        if (_rem isEqualTo true) exitWith {
            diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 key=%2 (an extension attribute cannot be removed)", _uuid, _key];
        };
        if (isNil "_val") exitWith {
            diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 key=%2 (payload has no value)", _uuid, _key];
        };
        private _xk = [_uuid] call EEM_fnc_kindOfUuid;
        [_ent, _xk, _key, _val] call EEM_fnc_extWrite;
    };
    // Generic attribute ("a." + Eden name), vanilla or modded. fn_genWrite holds
    // every gate (bounds, spec, code gate).
    if ((_key isEqualType "") && {((_key select [0, 2]) == "a.")}) exitWith {
        if (_rem isEqualTo true) exitWith {
            diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 key=%2 (a generic attribute cannot be removed)", _uuid, _key];
        };
        if (isNil "_val") exitWith {
            diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 key=%2 (payload has no value)", _uuid, _key];
        };
        private _gk = [_uuid] call EEM_fnc_kindOfUuid;
        [_uuid, _ent, _gk, (_key select [2]), _val] call EEM_fnc_genWrite;
    };
    if (!(_ent isEqualType objNull)) exitWith {
        diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 key=%2 (only extension attributes apply to this kind)", _uuid, _key];
    };
    if (_rem isEqualTo true) exitWith {
        [_ent, _key, [], true] call EEM_fnc_setAttrSafe;
    };
    if (isNil "_val") exitWith {
        diag_log text format ["[EEM] applyAttribute SKIP uuid=%1 key=%2 (payload has no value)", _uuid, _key];
    };
    [_ent, _key, _val, false] call EEM_fnc_setAttrSafe;
