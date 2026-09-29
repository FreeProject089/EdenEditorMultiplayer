    // Pop the next queued operation and apply it.
    //
    // fn_applySingle pushes [_type, _uuid, _payload] and then opens one
    // collect3DENHistory block that calls this. The block is DEFERRED, so this
    // cannot read a per-call local or a named slot - by the time it runs, the next
    // op has overwritten both. It reads the FRONT of a queue instead, and the
    // invariant is that history blocks run in the order they were opened, so the
    // n-th block drains the n-th entry. There is nothing to go stale.
    //
    // The caller checks that the queue shrank by exactly one and logs loudly if
    // it did not: an imbalance means the next operation is about to be applied to
    // the wrong entity, which is the exact failure this indirection exists to
    // prevent. See fn_applySingle.sqf for the three designs that were tried
    // first and what the RPT said about each.
    private _q = missionNamespace getVariable ["EEM_applyQueue", []];
    if ((count _q) == 0) exitWith {
        diag_log "[EEM] applyDispatch: queue empty, a history block ran with nothing pushed";
    };
    private _item = _q select 0;
    _q deleteAt 0;
    missionNamespace setVariable ["EEM_applyQueue", _q];
    private _type = _item select 0;
    private _uuid = _item select 1;
    private _payload = _item select 2;
    switch (_type) do {
        case "entity.create": { [_uuid, _payload] call EEM_fnc_applyCreate; };
        case "entity.delete": { [_uuid] call EEM_fnc_applyDelete; };
        case "entity.transform": { [_uuid, _payload] call EEM_fnc_applyTransform; };
        case "entity.attribute": { [_uuid, _payload] call EEM_fnc_applyAttribute; };
        case "entity.type": { [_uuid, _payload] call EEM_fnc_applyType; };
        case "connection.add": { [_payload] call EEM_fnc_applyConnAdd; };
        case "connection.remove": { [_payload] call EEM_fnc_applyConnRemove; };
        case "mission.attribute": { [_payload] call EEM_fnc_applyMissionAttr; };
        default { diag_log text format ["[EEM] applyDispatch: unknown type %1", _type]; };
    };
