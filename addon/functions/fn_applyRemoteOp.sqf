    // Entry point for an op.broadcast: validate, then apply in revision order,
    // buffering ops that arrive ahead of a gap.
    params ["_op"];
    // Validate the shape first: a malformed op must not touch the watermark or the
    // applier, where a throw would strand EEM_applyDepth (see fn_applyBusy).
    if (!(_op isEqualType createHashMap)) exitWith {
        diag_log "[EEM] skip non-map op";
    };
    private _reqOk =
        ((_op getOrDefault ["operationId", nil]) isEqualType "") &&
        {((_op getOrDefault ["clientId", nil]) isEqualType "")} &&
        {((_op getOrDefault ["entityId", nil]) isEqualType "")} &&
        {((_op getOrDefault ["type", nil]) isEqualType "")} &&
        {((_op getOrDefault ["revision", nil]) isEqualType 0)};
    if (!_reqOk) exitWith {
        private _keys = [];
        { _keys pushBack _x; } forEach _op;
        diag_log text format ["[EEM] skip malformed op keys=%1", _keys];
        private _seenX = missionNamespace getVariable ["EEM_seenOpIds", []];
        if (!("malformed-seen" in _seenX)) then { _seenX pushBack "malformed-seen"; };
        missionNamespace setVariable ["EEM_seenOpIds", _seenX];
    };
    // Every applier reads the payload with getOrDefault, which throws on a non-map,
    // so a missing or mistyped payload becomes an empty map.
    private _pl = _op getOrDefault ["payload", nil];
    if (isNil "_pl") then { _op set ["payload", createHashMap]; };
    if (!isNil "_pl") then {
        if (!(_pl isEqualType createHashMap)) then {
            diag_log text format ["[EEM] op %1: payload is not a map, replaced by an empty one", (_op get "operationId")];
            _op set ["payload", createHashMap];
        };
    };
    private _opId = _op get "operationId";
    private _isOwn = ((_op get "clientId") == (missionNamespace getVariable ["EEM_clientId", ""]));
    // Own ops are ordered like remote ones: the watermark must not jump over unseen
    // remote revisions, or those would be dropped as stale. What an own op does on
    // its turn is decided in fn_applyOrdered. Only remote ids are checked against
    // the seen set (own ids are recorded at send time).
    private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
    if ((!_isOwn) && {(_opId in _seen)}) exitWith {
        diag_log text format ["[EEM] duplicate op %1 ignored (already applied)", _opId];
    };

    // Only lastApplied+1 is applied; a later revision is parked and a sync requested.
    private _last = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _rev = _op get "revision";
    if (_rev > _last + 1) exitWith {
        diag_log text format ["[EEM] park gap rev=%1 last=%2 type=%3", _rev, _last, (_op get "type")];
        private _pending = missionNamespace getVariable ["EEM_pendingOps", createHashMap];
        _pending set [str _rev, _op];
        missionNamespace setVariable ["EEM_pendingOps", _pending];
        [] call EEM_fnc_requestSync;
    };
    if (_rev <= _last) exitWith {
        diag_log text format ["[EEM] drop stale rev=%1 last=%2 type=%3", _rev, _last, (_op get "type")];
    };

    [_op] call EEM_fnc_applyOrdered;

    // Drain buffered contiguous ops through the same path.
    private _pending = missionNamespace getVariable ["EEM_pendingOps", createHashMap];
    private _next = _rev + 1;
    while { (str _next) in _pending } do {
        private _nxt = _pending get (str _next);
        _pending deleteAt (str _next);
        [_nxt] call EEM_fnc_applyOrdered;
        _next = _next + 1;
    };

    // Pending entries at or below the watermark can never apply (a resync replays
    // them), and the buffer is bounded.
    private _lastNow = missionNamespace getVariable ["EEM_lastApplied", 0];
    if ((count _pending) > 0) then {
        private _stale = [];
        {
            if ((parseNumber _x) <= _lastNow) then { _stale pushBack _x; };
        } forEach (keys _pending);
        { _pending deleteAt _x; } forEach _stale;
    };
    if ((count _pending) > 1000) then {
        diag_log text format ["[EEM] pendingOps overflow (%1), cleared; a resync will refill it", count _pending];
        _pending = createHashMap;
    };
    missionNamespace setVariable ["EEM_pendingOps", _pending];

    // Verify convergence against the server every 25 revisions.
    if (_lastNow - (missionNamespace getVariable ["EEM_lastVerifyRev", 0]) >= 25) then {
        [] call EEM_fnc_sendVerify;
    };
