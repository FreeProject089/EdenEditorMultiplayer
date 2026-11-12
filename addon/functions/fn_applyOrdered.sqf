    // Apply ONE op that is next in revision order, then advance the watermark.
    // The in-order path and the gap-buffer drain of fn_applyRemoteOp both come
    // through here, so an op gets identical treatment however it arrived (a
    // parked own create used to skip the own-op handling and spawn a second
    // entity).
    //
    // OWN OPS. The server broadcasts an author's op back to it. The mutation
    // already happened locally when the user made the gesture, so re-applying
    // it is at best redundant and at worst a snap-back: drag an object twice
    // inside one round trip and the first echo would put it back where it was
    // and record that as truth. Therefore, for an own echo:
    //   * transform / attribute: the mutation is SKIPPED, unless (a) the op is
    //     an undo/redo re-submission (EEM_effectOps: the effect is the whole
    //     point) or (b) a remote op on the same entity was applied after this
    //     op's baseRevision, i.e. the server ordered that remote edit BEFORE
    //     ours but we saw it AFTER our local edit, so re-applying ours is what
    //     converges us onto the server order.
    //   * create: skipped only when the entity is present AND no queued op
    //     still targets that uuid (a queued delete has not run yet, so
    //     presence proves nothing). applyCreate is idempotent at EXECUTION
    //     time, which is what settles redo-after-undo.
    //   * delete / undo.inverse: always applied (idempotent, and undo needs it).
    params ["_op"];
    private _rev = _op get "revision";
    private _opId = _op get "operationId";
    private _type = _op get "type";
    private _uuid = _op get "entityId";
    private _isOwn = ((_op get "clientId") == (missionNamespace getVariable ["EEM_clientId", ""]));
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
        // 0.4.6: a route reorder echo is never skipped: its rank is the server's, and wpEnsureRank is a
        // no-op when the route is already as wanted. It carries no position, so it cannot snap anything back.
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

    diag_log text format ["[EEM] apply rev=%1 type=%2 uuid=%3 own=%4 skipMutation=%5", _rev, _type, _uuid, _isOwn, _skip];
    // For the Sync check (dock, Settings): the last op received from somebody else.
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
