    // Pop the next queued operation and apply it.
    //
    // fn_applySingle pushes [_type, _uuid, _payload] and then opens one
    // collect3DENHistory block that calls this. The block is DEFERRED, so this
    // cannot read a per-call local or a named slot - by the time it runs, the next
    // op has overwritten both. It reads the FRONT of a queue instead, and the
    // invariant is that history blocks run in the order they were opened, so the
    // n-th block drains the n-th entry. There is nothing to go stale.
    //
    // After the mutation, the entity it touched is re-read into the baseline
    // (fn_baselineSet) so the next captureDiff does not re-emit it. That is done
    // HERE, where the mutation really ran, and for that one entity only: the
    // old whole-mission refresh swallowed unsent local edits.
    // See fn_applySingle.sqf for the three designs that were tried first and what
    // the RPT said about each.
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
    if (missionNamespace getVariable ["EEM_debug", false]) then {
        private _seqPop = (missionNamespace getVariable ["EEM_applySeqPop", 0]) + 1;
        missionNamespace setVariable ["EEM_applySeqPop", _seqPop];
        diag_log text format ["[EEM-DBG] applyDispatch pop seq=%1 type=%2 uuid=%3 left=%4", _seqPop, _type, _uuid, count _q];
    };
    // K2: an op for a parked (missing-content) entity has no Eden entity to touch.
    // It is folded into the parked record so the object materialises in its
    // CURRENT state. A create for it (a retransmit, a restore) still goes through
    // applyCreate, which re-parks idempotently or materialises if the class is
    // available now.
    private _isParked = false;
    if (_type != "entity.create") then { _isParked = [_uuid] call EEM_fnc_missingHas; };
    if (_isParked) exitWith {
        [_type, _uuid, _payload] call EEM_fnc_missingApply;
        missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
        true
    };
    switch (_type) do {
        case "entity.create": {
            [_uuid, _payload] call EEM_fnc_applyCreate;
            private _kind = _payload getOrDefault ["kind", "Object"];
            [_uuid, _kind] call EEM_fnc_baselineSet;
            call EEM_fnc_replayParked;
        };
        case "entity.delete": { [_uuid] call EEM_fnc_applyDelete; };
        case "entity.transform": {
            [_uuid, _payload] call EEM_fnc_applyTransform;
            [_uuid] call EEM_fnc_baselineSet;
        };
        case "entity.attribute": {
            [_uuid, _payload] call EEM_fnc_applyAttribute;
            [_uuid] call EEM_fnc_baselineSet;
        };
        case "entity.type": {
            [_uuid, _payload] call EEM_fnc_applyType;
            [_uuid] call EEM_fnc_baselineSet;
        };
        case "connection.add": { [_payload] call EEM_fnc_applyConnAdd; };
        case "connection.remove": { [_payload] call EEM_fnc_applyConnRemove; };
        case "mission.attribute": { [_payload] call EEM_fnc_applyMissionAttr; };
        default { diag_log text format ["[EEM] applyDispatch: unknown type %1", _type]; };
    };
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.25];
