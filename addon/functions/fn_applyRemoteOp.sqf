    params ["_op"];
    // Shape validation FIRST (ENGINE-VERIFIED 2026-09-27: malformed inbound
    // ops — e.g. decoded with missing keys — must never touch the watermark,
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
    private _opId = _op get "operationId";
    private _isOwn = ((_op get "clientId") == (missionNamespace getVariable ["EEM_clientId", ""]));
    // Uniform ordered apply (incl. own ops): the author's watermark must NOT
    // jump over unseen remote revisions, or the earlier remote op would be
    // dropped as stale and the clients would diverge. Own ops are therefore
    // gap-buffered exactly like remote ones. Mutation is idempotent for own
    // ops EXCEPT entity.create (the entity already exists locally — creating
    // again would duplicate it), which is skipped but still ordered.
    // Seen-set lives here (function scope) so both branches share it. Own ids
    // are already recorded at send time; only remote arrivals are checked and
    // recorded here (own broadcasts must flow through ordering, not dedupe).
    private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
    if (!_isOwn) then {
        if (_opId in _seen) exitWith {}; // duplicate: ack only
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

    diag_log text format ["[EEM] apply rev=%1 type=%2 uuid=%3 own=%4", _rev, (_op get "type"), (_op get "entityId"), _isOwn];
    if (_isOwn && {(_op get "type") == "entity.create"}) then {
        // Order-only: the entity already exists from the local gesture, and
        // creating it again would duplicate it. But a REDO re-submits the same
        // create AFTER undo removed the entity — so the shortcut must only
        // apply when the entity really is present. ENGINE-VERIFIED
        // 2026-09-27: unconditional skip made AT15.redone fail.
        private _existing = [(_op get "entityId")] call EEM_fnc_edenOfUuid;
        if (isNull _existing) then { [_op] call EEM_fnc_applySingle; };
    } else {
        [_op] call EEM_fnc_applySingle;
    };

    if (!_isOwn) then {
        _seen pushBack _opId;
        if (count _seen > 500) then { _seen = _seen select [count _seen - 500, 500]; };
        missionNamespace setVariable ["EEM_seenOpIds", _seen];
    };
    missionNamespace setVariable ["EEM_lastApplied", _rev];

    // Drain buffered contiguous ops. NOTE: isNil (value) is illegal — isNil
    // takes a variable NAME (string) or code; use the HashMap 'in' operator.
    private _pending = missionNamespace getVariable ["EEM_pendingOps", createHashMap];
    private _next = _rev + 1;
    while { (str _next) in _pending } do {
        private _nxt = _pending get (str _next);
        _pending deleteAt (str _next);
        [_nxt] call EEM_fnc_applySingle;
        missionNamespace setVariable ["EEM_lastApplied", _next];
        _next = _next + 1;
    };
    missionNamespace setVariable ["EEM_pendingOps", _pending];

    // Convergence watchdog: verify against the server fold every 25 revs.
    if ((missionNamespace getVariable ["EEM_lastApplied", 0]) - (missionNamespace getVariable ["EEM_lastVerifyRev", 0]) >= 25) then {
        [] call EEM_fnc_sendVerify;
    };

    // Refresh baseline so our own capture does not re-emit this change
    missionNamespace setVariable ["EEM_baseline", call EEM_fnc_snapshotLocal];
