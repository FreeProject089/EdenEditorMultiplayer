    params ["_uuid"];
    // Verbose lines are debug-only: this is called for every op, every own-create
    // check and every presence tick, and each RPT line is a synchronous disk write
    // on the frame thread. Decisions that matter are logged by the callers
    // (applyTransform SKIP, applyDelete SKIP, ...). The old isNil guard on the
    // map could never fire (getVariable with a default never returns nil).
    private _dbg = missionNamespace getVariable ["EEM_debug", false];
    private _u2e = missionNamespace getVariable ["EEM_uuidToEden", createHashMap];
    private _edenId = _u2e getOrDefault [_uuid, nil];
    if (isNil "_edenId") exitWith {
        if (_dbg) then { diag_log text format ["[EEM] edenOfUuid %1: not registered (map size %2)", _uuid, count _u2e]; };
        objNull
    };
    private _ent = get3DENEntity _edenId;
    if (_dbg) then { diag_log text format ["[EEM] edenOfUuid %1: edenId=%2 rawType=%3", _uuid, _edenId, typeName _ent]; };
    if (isNil "_ent") exitWith { objNull };
    [_ent] call EEM_fnc_resolveEnt
