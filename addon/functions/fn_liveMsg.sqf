    // Build (do not send) one live.update frame (K7).
    //
    //   [items, phase] call EEM_fnc_liveMsg  ->  HashMap
    //       items = [[uuid, [x,y,z], [rx,ry,rz]], ...]   (max 32; extra ones dropped)
    //       phase = "drag" | "end"                       (anything else becomes "drag")
    //
    // The transform of an object WHILE the mouse still holds it, before Eden
    // commits any history. The server relays it as live.state and never stores it.
    // Every number is rounded to 0.01 and must be a number; an item with a bad
    // uuid or a malformed vector is dropped here, the server sanitises again.
    params [["_items", [], [[]]], ["_phase", "drag", [""]]];
    if ((_phase != "drag") && {_phase != "end"}) then { _phase = "drag"; };
    private _out = [];
    {
        private _it = _x;
        if ((_it isEqualType []) && {(count _it) >= 3}) then {
            private _u = _it select 0;
            private _p = _it select 1;
            private _r = _it select 2;
            if ((_u isEqualType "") && {_u != ""} && {(count _out) < 32} && {_p isEqualType []} && {(count _p) == 3} && {_r isEqualType []} && {(count _r) == 3}) then {
                if (((_p findIf { !(_x isEqualType 0) }) < 0) && {((_r findIf { !(_x isEqualType 0) }) < 0)}) then {
                    private _pR = _p apply { (round (_x * 100)) / 100 };
                    private _rR = _r apply { (round (_x * 100)) / 100 };
                    _out pushBack (createHashMapFromArray [["entityId", _u], ["pos", _pR], ["rot", _rR]]);
                };
            };
        };
    } forEach _items;
    createHashMapFromArray [
        ["v", 1], ["kind", "live.update"],
        ["sessionId", call EEM_fnc_actSid],
        ["items", _out],
        ["phase", _phase]
    ]
