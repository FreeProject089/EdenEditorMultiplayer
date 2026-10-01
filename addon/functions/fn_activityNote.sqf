    // Remember that another author just did something (K4), for a coalesced toast.
    //
    //   [op, by] call EEM_fnc_activityNote      called for every op.broadcast
    //   by = the frame's {clientId,name,color} attribution (K4), optional
    //
    // Deliberately tiny: this is on the network hot path. It only counts DISTINCT
    // entities per author and category (a drag is dozens of transform ops on one
    // object and must read "moved 1 object", not "moved 40"). fn_activityFlush
    // turns the buffer into text at most once per author per 2 s.
    // Own ops are ignored: nobody needs a toast for what they just did.
    params [["_op", createHashMap, [createHashMap]], ["_by", createHashMap, [createHashMap]]];
    private _cid = _op getOrDefault ["clientId", ""];
    if (!(_cid isEqualType "") || {_cid == ""}) exitWith { false };
    if (_cid == (missionNamespace getVariable ["EEM_clientId", ""])) exitWith { false };
    // Who to call them: the name the server attributed, remembered for the flush.
    private _byName = _by getOrDefault ["name", ""];
    if ((_byName isEqualType "") && {_byName != ""}) then {
        private _pn = missionNamespace getVariable ["EEM_peerNames", createHashMap];
        if ((count _pn) < 200) then { _pn set [_cid, (_byName select [0, 32])]; };
        missionNamespace setVariable ["EEM_peerNames", _pn];
    };
    private _type = _op getOrDefault ["type", ""];
    if (_type == "undo.inverse") then {
        // The effect the others see is the inner one.
        private _pl = _op getOrDefault ["payload", createHashMap];
        if (_pl isEqualType createHashMap) then {
            private _inv = _pl getOrDefault ["inverse", createHashMap];
            if (_inv isEqualType createHashMap) then { _type = _inv getOrDefault ["type", "undo.inverse"]; };
        };
    };
    private _cat = "other";
    if (_type == "entity.create") then { _cat = "created"; };
    if (_type == "entity.delete") then { _cat = "deleted"; };
    if (_type == "entity.transform") then { _cat = "moved"; };
    if ((_type == "entity.attribute") || {_type == "entity.type"}) then { _cat = "edited"; };
    private _buf = missionNamespace getVariable ["EEM_actBuf", createHashMap];
    missionNamespace setVariable ["EEM_actBuf", _buf];
    private _rec = _buf getOrDefault [_cid, nil];
    if (isNil "_rec") then {
        _rec = createHashMapFromArray [["t", diag_tickTime]];
        _buf set [_cid, _rec];
    };
    private _set = _rec getOrDefault [_cat, createHashMap];
    if ((count _set) < 500) then { _set set [(_op getOrDefault ["entityId", "?"]), true]; };
    _rec set [_cat, _set];
    true
