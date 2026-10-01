    // A live.state frame in (K7): another user is dragging objects right now.
    //
    //   [msg] call EEM_fnc_onLiveState
    //
    // Records a GHOST per streamed object in EEM_ghosts (clientId -> record
    // {name, col, items, meta, seen}); fn_drawGhosts draws them. It NEVER moves a
    // local entity: only the committed entity.transform op does that, through the
    // normal path. Own frames are ignored. phase "end" drops the peer's ghosts.
    // At most 64 ghosts in all (32 per frame). A frame is not stored anywhere else.
    params [["_m", createHashMap, [createHashMap]]];
    private _cid = _m getOrDefault ["clientId", ""];
    if (!(_cid isEqualType "")) exitWith { false };
    if ((_cid == "") || {_cid == (missionNamespace getVariable ["EEM_clientId", ""])}) exitWith { false };
    private _g = missionNamespace getVariable ["EEM_ghosts", createHashMap];
    missionNamespace setVariable ["EEM_ghosts", _g];
    if ((_m getOrDefault ["phase", "drag"]) isEqualTo "end") exitWith {
        _g deleteAt _cid;
        true
    };
    private _in = _m getOrDefault ["items", []];
    if (!(_in isEqualType [])) exitWith { false };
    private _others = 0;
    {
        if (_x != _cid) then { _others = _others + (count ((_g get _x) get "items")); };
    } forEach (keys _g);
    private _room = (64 - _others) min 32;
    private _rec = _g getOrDefault [_cid, nil];
    if (isNil "_rec") then { _rec = createHashMap; _rec set ["meta", createHashMap]; };
    private _meta = _rec get "meta";
    private _items = [];
    {
        if ((_x isEqualType createHashMap) && {(count _items) < _room}) then {
            private _u = _x getOrDefault ["entityId", ""];
            private _p = _x getOrDefault ["pos", []];
            private _r = _x getOrDefault ["rot", []];
            if ((_u isEqualType "") && {_u != ""} && {_p isEqualType []} && {(count _p) == 3} && {(_p findIf { !(_x isEqualType 0) }) < 0}) then {
                private _it = [_u, _p, _r, _meta] call EEM_fnc_liveItem;
                if ((count _it) == 3) then { _items pushBack _it; };
            };
        };
    } forEach _in;
    private _nm = _m getOrDefault ["name", _cid];
    if (!(_nm isEqualType "")) then { _nm = _cid; };
    if ((count _nm) > 32) then { _nm = _nm select [0, 32]; };
    _rec set ["name", _nm];
    _rec set ["col", [_m getOrDefault ["color", []]] call EEM_fnc_colorParse];
    _rec set ["items", _items];
    _rec set ["seen", diag_tickTime];
    _g set [_cid, _rec];
    true
