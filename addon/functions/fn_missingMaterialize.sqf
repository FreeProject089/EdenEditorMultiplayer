    // Create the parked entities whose class has become available (K2).
    //
    //   call EEM_fnc_missingMaterialize     UNSCHEDULED only (collect3DENHistory)
    //
    // Each record is turned back into an ordinary entity.create and sent through
    // applySingle, i.e. the SAME path a remote create takes. That is deliberate:
    // applyDispatch then registers the identity, refreshes the baseline for that
    // one entity and never announces it, so materialising does not echo a create
    // back to the server. The record is dropped by applyCreate on success.
    //
    // Bounded per call (40) so a large batch does not stall a frame; the rest is
    // retried on the next trigger. A record that fails 3 times is left parked
    // instead of being retried for ever.
    if (canSuspend) exitWith { 0 };
    private _map = missionNamespace getVariable ["EEM_missing", createHashMap];
    if ((count _map) == 0) exitWith { 0 };
    private _ready = [];
    {
        private _rec = _y;
        if ((_rec getOrDefault ["tries", 0]) < 3) then {
            if ([(_rec getOrDefault ["kind", "Object"]), (_rec getOrDefault ["class", ""])] call EEM_fnc_classAvailable) then { _ready pushBack _x; };
        };
    } forEach _map;
    if ((count _ready) == 0) exitWith { 0 };
    private _done = 0;
    {
        if (_done < 40) then {
            private _rec = _map get _x;
            _rec set ["tries", (_rec getOrDefault ["tries", 0]) + 1];
            private _pl = createHashMapFromArray [
                ["kind", _rec get "kind"], ["class", _rec get "class"],
                ["position", _rec get "position"], ["rotation", _rec get "rotation"],
                ["attrs", _rec get "attrs"]
            ];
            private _op = createHashMapFromArray [
                ["operationId", "missing_" + _x], ["clientId", "EEM_LOCAL"],
                ["sessionId", missionNamespace getVariable ["EEM_sessionId", ""]],
                ["revision", 0], ["entityId", _x], ["type", "entity.create"], ["payload", _pl]
            ];
            diag_log text format ["[EEM] missingMaterialize: %1 class=%2 is available now, creating", _x, _rec get "class"];
            [_op] call EEM_fnc_applySingle;
            _done = _done + 1;
        };
    } forEach _ready;
    if ((count _ready) > _done) then { missionNamespace setVariable ["EEM_missingRetry", true]; };
    _done
