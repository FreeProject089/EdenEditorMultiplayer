    params ["_op"];
    private _depth = missionNamespace getVariable ["EEM_applyDepth", 0];
    missionNamespace setVariable ["EEM_applyDepth", _depth + 1];
    private _type = _op get "type";
    private _payload = _op get "payload";
    private _uuid = _op get "entityId";
    // Collaborative-undo wrapper: apply the INNER effect under the OUTER
    // entity id (the inner op carries type+payload only).
    if (_type == "undo.inverse") then {
        private _inner = _payload getOrDefault ["inverse", nil];
        if (!isNil "_inner") then {
            _type = _inner getOrDefault ["type", ""];
            _payload = _inner getOrDefault ["payload", createHashMap];
        } else {
            _type = "";
        };
    };

    // One remote op = one local undo step with recognizable label
    // Plain form (no custom label/icon): candidate icon paths failed to load
    // in-engine (ENGINE-VERIFIED 2026-09-27: "Cannot load texture"); grouping
    // (the actual requirement — one undo step per remote op) is what matters.
    collect3DENHistory {
        // NOTE: collect3DENHistory takes code, not args; locals via missionNamespace stash
        missionNamespace setVariable ["EEM_apply_type", _type];
        missionNamespace setVariable ["EEM_apply_payload", _payload];
        missionNamespace setVariable ["EEM_apply_uuid", _uuid];
        private _t = missionNamespace getVariable "EEM_apply_type";
        private _p = missionNamespace getVariable "EEM_apply_payload";
        private _u = missionNamespace getVariable "EEM_apply_uuid";
        switch (_t) do {
            case "entity.create": { [_u, _p] call EEM_fnc_applyCreate; };
            case "entity.delete": { [_u] call EEM_fnc_applyDelete; };
            case "entity.transform": { [_u, _p] call EEM_fnc_applyTransform; };
            case "entity.attribute": { [_u, _p] call EEM_fnc_applyAttribute; };
            case "entity.type": { [_u, _p] call EEM_fnc_applyType; };
            case "connection.add": { [_p] call EEM_fnc_applyConnAdd; };
            case "connection.remove": { [_p] call EEM_fnc_applyConnRemove; };
            case "mission.attribute": { [_p] call EEM_fnc_applyMissionAttr; };
            default {};
        };
    };

    missionNamespace setVariable ["EEM_applyDepth", (missionNamespace getVariable ["EEM_applyDepth", 1]) - 1];
    // Short suspend so the history handler fired by our own scripted edit is ignored
    missionNamespace setVariable ["EEM_captureSuspendUntil", diag_tickTime + 0.5];
