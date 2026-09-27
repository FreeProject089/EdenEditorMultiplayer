    params ["_uuid"];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    if (isNil "_u2e") exitWith {
        diag_log text format ["[EEM] edenOfUuid %1: NO identity map", _uuid];
        objNull
    };
    private _edenId = _u2e getOrDefault [_uuid, nil];
    if (isNil "_edenId") exitWith {
        diag_log text format ["[EEM] edenOfUuid %1: not registered (map size %2)", _uuid, count _u2e];
        objNull
    };
    private _ent = get3DENEntity _edenId;
    diag_log text format ["[EEM] edenOfUuid %1: edenId=%2 rawType=%3", _uuid, _edenId, typeName _ent];
    if (isNil "_ent") exitWith { objNull };
    [_ent] call EEM_fnc_resolveEnt
