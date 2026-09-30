    params ["_op"];
    // Shape validation FIRST (ENGINE-VERIFIED 2026-09-27: malformed inbound
    // ops - e.g. decoded with missing keys - must never touch the watermark,
    // the depth counter, or the applier; a throw inside applySingle would
    // otherwise strand EEM_applyDepth > 0 and silently kill all capture).
    // _op must be a HashMap here; anything else is dropped unseen.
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
    // The payload must be a HashMap too: every applier reads it with
    // getOrDefault, which throws on anything else (and a throw inside
    // applySingle strands the depth counter). A missing or mistyped payload
    // becomes an empty one; the applier then logs why it did nothing.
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
    // Uniform ordered apply (incl. own ops): the author's watermark must NOT
    // jump over unseen remote revisions, or the earlier remote op would be
    // dropped as stale and the clients would diverge. Own ops are therefore
    // gap-buffered exactly like remote ones; what an own op then DOES when its
    // turn comes is decided in fn_applyOrdered.
    // Seen-set: only remote arrivals are checked and recorded (own ids are
    // recorded at send time; own broadcasts must flow through ordering).
    private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
    if ((!_isOwn) && {(_opId in _seen)}) exitWith {
        diag_log text format ["[EEM] duplicate op %1 ignored (already applied)", _opId];
    };

    // Gap buffering: only apply lastApplied+1; else park and request sync.
    // Observable: every decision is diag-logged (apply/park/stale) so live
    // sessions can be audited from the RPT.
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

    // Drain buffered contiguous ops through the SAME path (own-op handling and
    // idempotency included). NOTE: isNil (value) is illegal - isNil takes a
    // variable NAME (string) or code; use the HashMap 'in' operator.
    private _pending = missionNamespace getVariable ["EEM_pendingOps", createHashMap];
    private _next = _rev + 1;
    while { (str _next) in _pending } do {
        private _nxt = _pending get (str _next);
        _pending deleteAt (str _next);
        [_nxt] call EEM_fnc_applyOrdered;
        _next = _next + 1;
    };

    // Housekeeping: pending entries at or below the watermark can never apply
    // (a resync replays them), and the buffer must not grow without bound.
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

    // Convergence watchdog: verify against the server fold every 25 revs.
    if (_lastNow - (missionNamespace getVariable ["EEM_lastVerifyRev", 0]) >= 25) then {
        [] call EEM_fnc_sendVerify;
    };
    // No baseline refresh here: the entity each op touched is re-read in
    // applyDispatch, where the mutation actually runs (fn_baselineSet).
