    // Apply the op that is next in revision order, then advance the watermark.
    // Both the in-order path and the gap-buffer drain of fn_applyRemoteOp go through
    // here, so an op is treated the same however it arrived.
    //   [op] call EEM_fnc_applyOrdered
    //
    // Own ops come back from the server, and the change already happened locally;
    // re-applying it could snap a twice-dragged object back. For an own echo:
    //   transform / attribute: skipped, unless it is an undo/redo re-submission
    //     (EEM_effectOps) or a remote op on the same entity landed after its
    //     baseRevision (re-applying ours then converges on the server order).
    //   create: skipped only when the entity exists and no queued op still targets
    //     the uuid (a queued delete has not run yet).
    //   delete / undo.inverse: always applied (idempotent, and undo needs it).
    params ["_op"];
    private _rev = _op get "revision";
    private _opId = _op get "operationId";
    private _type = _op get "type";
    private _uuid = _op get "entityId";
    // A server-generated op (synth: merge, revert, restore) carries the requester's id but was
    // never applied here: it is applied like a remote one.
    private _isOwn = ((_op get "clientId") == (missionNamespace getVariable ["EEM_clientId", ""])) && {!((_op getOrDefault ["synth", false]) isEqualTo true)};
    private _eff = missionNamespace getVariable ["EEM_effectOps", createHashMap];
    private _touched = missionNamespace getVariable ["EEM_entTouched", createHashMap];
    missionNamespace setVariable ["EEM_effectOps", _eff];
    missionNamespace setVariable ["EEM_entTouched", _touched];
    private _skip = false;

    if (_isOwn && {((_type == "entity.transform") || {(_type == "entity.attribute")})}) then {
        private _tr = _touched getOrDefault [_uuid, -1];
        private _base = _op getOrDefault ["baseRevision", 0];
        if (!(_base isEqualType 0)) then { _base = 0; };
        if ((!(_opId in _eff)) && {(_tr <= _base)}) then { _skip = true; };
        // A route reorder echo is never skipped: the rank is the server's, it carries
        // no position, and wpEnsureRank does nothing when the route is already right.
        private _plRo = _op getOrDefault ["payload", createHashMap];
        if (_plRo isEqualType createHashMap) then {
            if ("wpIndex" in _plRo) then { _skip = false; };
        };
    };

    if (_isOwn && {(_type == "entity.create")}) then {
        private _ex = [_uuid] call EEM_fnc_edenOfUuid;
        if (!isNull _ex) then {
            private _q = missionNamespace getVariable ["EEM_applyQueue", []];
            private _pend = false;
            {
                if ((_x select 1) == _uuid) then { _pend = true; };
            } forEach _q;
            if (!_pend) then { _skip = true; };
        };
    };

    // One line per applied op only at debug level (`log debug on`): 1462 lines for 27 units on
    // 2026-12-14, each one a synchronous RPT write inside the apply step. Counted always.
    missionNamespace setVariable ["EEM_appliedCount", (missionNamespace getVariable ["EEM_appliedCount", 0]) + 1];
    if ((missionNamespace getVariable ["EEM_debug", false]) isEqualTo true) then { diag_log text format ["[EEM] apply rev=%1 type=%2 uuid=%3 own=%4 skipMutation=%5", _rev, _type, _uuid, _isOwn, _skip]; };
    // Last op received from a peer, shown by the sync check.
    if (!_isOwn) then {
        private _plRx = _op getOrDefault ["payload", createHashMap];
        private _keyRx = "";
        if (_plRx isEqualType createHashMap) then { _keyRx = _plRx getOrDefault ["key", ""]; };
        missionNamespace setVariable ["EEM_lastOpRx", [diag_tickTime, _type, _rev, (_op getOrDefault ["clientId", ""]), _keyRx]];
    };
    if (!_skip) then { [_op] call EEM_fnc_applySingle; };

    if (_opId in _eff) then { _eff deleteAt _opId; };
    if (!_isOwn) then {
        _touched set [_uuid, _rev];
        private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
        _seen pushBack _opId;
        if ((count _seen) > 500) then { _seen = _seen select [(count _seen) - 500, 500]; };
        missionNamespace setVariable ["EEM_seenOpIds", _seen];
    };
    missionNamespace setVariable ["EEM_lastApplied", _rev];
