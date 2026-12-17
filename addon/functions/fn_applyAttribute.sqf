    // Applies a remote entity.attribute: "x." extension attributes, "a." generic
    // attributes, or a plain Eden attribute on an object.
    //   [uuid, payload] call EEM_fnc_applyAttribute      from fn_applyDispatch
    params ["_uuid", "_payload"];
    private _ent = [_uuid] call EEM_fnc_edenAny;
    if (!([_ent] call EEM_fnc_entAlive)) exitWith {
        ["warn", "apply", "attribute skipped", ["uuid", _uuid, "why", "entity unresolved"]] call EEM_fnc_log;
    };
    private _key = _payload getOrDefault ["key", nil];
    private _val = _payload getOrDefault ["value", nil];
    private _rem = _payload getOrDefault ["remove", false];
    if (isNil "_key") exitWith {
        ["warn", "apply", "attribute skipped", ["uuid", _uuid, "why", "payload has no key"]] call EEM_fnc_log;
    };
    // Extension attribute ("x." + name): group callsign, trigger area, marker text...
    if ((_key isEqualType "") && {((_key select [0, 2]) == "x.")}) exitWith {
        if (_rem isEqualTo true) exitWith {
            ["warn", "apply", "attribute skipped", ["uuid", _uuid, "attr", _key, "why", "an extension attribute cannot be removed"]] call EEM_fnc_log;
        };
        if (isNil "_val") exitWith {
            ["warn", "apply", "attribute skipped", ["uuid", _uuid, "attr", _key, "why", "payload has no value"]] call EEM_fnc_log;
        };
        private _xk = [_uuid] call EEM_fnc_kindOfUuid;
        [_ent, _xk, _key, _val] call EEM_fnc_extWrite;
    };
    // Generic attribute ("a." + Eden name), vanilla or modded. fn_genWrite holds
    // every gate (bounds, spec, code gate).
    if ((_key isEqualType "") && {((_key select [0, 2]) == "a.")}) exitWith {
        if (_rem isEqualTo true) exitWith {
            ["warn", "apply", "attribute skipped", ["uuid", _uuid, "attr", _key, "why", "a generic attribute cannot be removed"]] call EEM_fnc_log;
        };
        if (isNil "_val") exitWith {
            ["warn", "apply", "attribute skipped", ["uuid", _uuid, "attr", _key, "why", "payload has no value"]] call EEM_fnc_log;
        };
        private _gk = [_uuid] call EEM_fnc_kindOfUuid;
        [_uuid, _ent, _gk, (_key select [2]), _val] call EEM_fnc_genWrite;
    };
    if (!(_ent isEqualType objNull)) exitWith {
        ["warn", "apply", "attribute skipped", ["uuid", _uuid, "attr", _key, "why", "only extension attributes apply to this kind"]] call EEM_fnc_log;
    };
    if (_rem isEqualTo true) exitWith {
        [_ent, _key, [], true] call EEM_fnc_setAttrSafe;
    };
    if (isNil "_val") exitWith {
        ["warn", "apply", "attribute skipped", ["uuid", _uuid, "attr", _key, "why", "payload has no value"]] call EEM_fnc_log;
    };
    [_ent, _key, _val, false] call EEM_fnc_setAttrSafe;
