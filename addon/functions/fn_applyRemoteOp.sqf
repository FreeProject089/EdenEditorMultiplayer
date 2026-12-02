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
    private _isOwn = ((_op get "clientId") == (missionNamespace getVariable ["EEM_clientId", ""])) && {!((_op getOrDefault ["synth", false]) isEqualTo true)};
    // Own ops are ordered like remote ones: the watermark must not jump over unseen
    // remote revisions, or those would be dropped as stale. What an own op does on
    // its turn is decided in fn_applyOrdered. Only remote ids are checked against
    // the seen set (own ids are recorded at send time).
    private _seen = missionNamespace getVariable ["EEM_seenOpIds", []];
    if ((!_isOwn) && {(_opId in _seen)}) exitWith {
        diag_log text format ["[EEM] duplicate op %1 ignored (already applied)", _opId];
    };

    // Ordering. Revisions are global across branches, so an op's own line can skip
    // revisions written on other branches (a merge result always does). The server stamps
    // `prev` (the revision of the previous op on the same branch): the op applies once
    // prev <= lastApplied. An op without `prev` (older server) keeps the old rule: only
    // lastApplied+1 applies. Anything ahead is parked and a sync requested.
    private _last = missionNamespace getVariable ["EEM_lastApplied", 0];
    private _rev = _op get "revision";
    private _prev = _op getOrDefault ["prev", -1];
    if (!(_prev isEqualType 0)) then { _prev = -1; };
    private _ready = (_rev == (_last + 1));
    if (_prev >= 0) then { _ready = (_prev <= _last); };
    if (_rev <= _last) exitWith {
        diag_log text format ["[EEM] drop stale rev=%1 last=%2 type=%3", _rev, _last, (_op get "type")];
    };
    if (!_ready) exitWith {
        diag_log text format ["[EEM] park gap rev=%1 prev=%2 last=%3 type=%4", _rev, _prev, _last, (_op get "type")];
        private _pending = missionNamespace getVariable ["EEM_pendingOps", createHashMap];
        _pending set [str _rev, _op];
        missionNamespace setVariable ["EEM_pendingOps", _pending];
        [] call EEM_fnc_requestSync;
    };

    [_op] call EEM_fnc_applyOrdered;

    // Drain buffered ops through the same path, lowest revision first, while the next one
    // is ready; stale entries (at or below the watermark) are dropped.
    private _pending = missionNamespace getVariable ["EEM_pendingOps", createHashMap];
    private _order = [];
    { _order pushBack [(_y getOrDefault ["revision", 0]), _x]; } forEach _pending;
    _order sort true;
    private _stop = false;
    {
        if (!_stop) then {
            private _pk = _x select 1;
            private _pop = _pending get _pk;
            private _pr = _x select 0;
            private _lastD = missionNamespace getVariable ["EEM_lastApplied", 0];
            private _pp = _pop getOrDefault ["prev", -1];
            if (!(_pp isEqualType 0)) then { _pp = -1; };
            private _ok = (_pr == (_lastD + 1));
            if (_pp >= 0) then { _ok = (_pp <= _lastD); };
            if (_pr <= _lastD) then {
                _pending deleteAt _pk;
            } else {
                if (_ok) then {
                    _pending deleteAt _pk;
                    [_pop] call EEM_fnc_applyOrdered;
                } else {
                    _stop = true;
                };
            };
        };
    } forEach _order;
    private _lastNow = missionNamespace getVariable ["EEM_lastApplied", 0];
    if ((count _pending) > 1000) then {
        diag_log text format ["[EEM] pendingOps overflow (%1), cleared; a resync will refill it", count _pending];
        _pending = createHashMap;
    };
    missionNamespace setVariable ["EEM_pendingOps", _pending];

    // Every 25 revisions, ask fn_syncWatch for a verify instead of sending it here: it waits
    // until the inbox, the capture and this client's own ops in flight have settled, so a
    // mismatch cannot start a heal over a fresh local edit or a half-drained queue.
    if (_lastNow - (missionNamespace getVariable ["EEM_lastVerifyRev", 0]) >= 25) then {
        missionNamespace setVariable ["EEM_syncVerifyAt", -1000];
    };
