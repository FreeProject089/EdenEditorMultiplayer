    params ["_uuid"];
    private _u2e = missionNamespace getVariable "EEM_uuidToEden";
    private _edenId = _u2e get _uuid;
    if (isNil "_edenId") exitWith { objNull };
    private _ent = get3DENEntity _edenId;
    if (isNil "_ent") exitWith { objNull };
    [_ent] call EEM_fnc_resolveEnt
