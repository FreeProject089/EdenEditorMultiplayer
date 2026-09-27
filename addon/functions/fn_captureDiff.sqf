    // Guard 1: remote apply in progress
    if ((missionNamespace getVariable ["EEM_applyDepth", 0]) > 0) exitWith {};
    if (diag_tickTime < (missionNamespace getVariable ["EEM_captureSuspendUntil", 0])) exitWith {};
    // Guard 2: reentrancy — capture runs from both the scheduled loop and
    // EachFrame; two concurrent diffs over one baseline would emit duplicates.
    if (missionNamespace getVariable ["EEM_capturing", false]) exitWith {};
    missionNamespace setVariable ["EEM_capturing", true];

    private _base = missionNamespace getVariable ["EEM_baseline", createHashMap];
    private _now = call EEM_fnc_snapshotLocal;
    private _ops = [];
    private _maxOps = missionNamespace getVariable ["EEM_maxOpsPerWindow", 200];

    // Created or changed
    {
        private _edenKey = _x;
        private _rec = _y; // [uuid, hash, dump, entity]
        private _old = _base get _edenKey;
        if (isNil "_old") then {
            // created (or adopted)
            _ops pushBack (["entity.create", _rec] call EEM_fnc_makeCreateOp);
        } else {
            if ((_old select 1) != (_rec select 1)) then {
                _ops append (["entity.attribute-or-transform", _old, _rec] call EEM_fnc_makeUpdateOps);
            };
        };
        if (count _ops >= _maxOps) then { break; };
    } forEach _now;

    // Deleted (`in` — never get-on-missing)
    {
        private _edenKey = _x;
        if (!(_edenKey in _now)) then {
            private _old = _y; // [uuid, hash, dump, entity, catIndex]
            _ops pushBack (["entity.delete", _old] call EEM_fnc_makeDeleteOp);
        };
        if (count _ops >= _maxOps) then { break; };
    } forEach _base;

    missionNamespace setVariable ["EEM_baseline", _now];

    // Guard 2 (idempotency) is enforced inside EEM_fnc_sendOp / seen-op filter.
    {
        // tag local ops then send; send path also records ids
        [_x] call EEM_fnc_sendOp;
    } forEach _ops;
    missionNamespace setVariable ["EEM_capturing", false];
