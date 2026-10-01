    // Where, and how big, is one entity a peer has selected?
    //
    //   [uuid, wantBox] call EEM_fnc_peerItem  ->  [posAGL, corners]   corners = 8 AGL points or []
    //                                          ->  []                  unresolved / not drawable
    //
    // Runs when a presence frame arrives (about 2 Hz), NEVER per draw frame: the
    // draw side reads the result. The model-space bounding box is cached per class
    // (EEM_bbCache), so the per-entity cost is one lookup and eight modelToWorld.
    // Corner order is x-major, then y, then z (index = xi*4 + yi*2 + zi), which is
    // what EEM_boxEdges assumes.
    params [["_uuid", "", [""]], ["_wantBox", false, [false]]];
    private _ent = [_uuid] call EEM_fnc_edenOfUuid;
    if (isNull _ent) exitWith { [] };
    private _pos = [];
    private _corners = [];
    if (_ent isEqualType objNull) then {
        _pos = ASLToAGL (getPosWorld _ent);
        if (_wantBox) then {
            private _cls = typeOf _ent;
            private _cache = missionNamespace getVariable ["EEM_bbCache", createHashMap];
            missionNamespace setVariable ["EEM_bbCache", _cache];
            private _bb = _cache getOrDefault [_cls, nil];
            if (isNil "_bb") then {
                private _raw = boundingBoxReal _ent;
                _bb = [_raw select 0, _raw select 1];
                _cache set [_cls, _bb];
            };
            private _lo = _bb select 0;
            private _hi = _bb select 1;
            for "_xi" from 0 to 1 do {
                for "_yi" from 0 to 1 do {
                    for "_zi" from 0 to 1 do {
                        private _mx = _lo select 0;
                        if (_xi == 1) then { _mx = _hi select 0; };
                        private _my = _lo select 1;
                        if (_yi == 1) then { _my = _hi select 1; };
                        private _mz = _lo select 2;
                        if (_zi == 1) then { _mz = _hi select 2; };
                        _corners pushBack (_ent modelToWorldVisual [_mx, _my, _mz]);
                    };
                };
            };
        };
    } else {
        private _ap = [_ent, "position"] call EEM_fnc_getAttr;
        if ((_ap isEqualType []) && {(count _ap) == 3}) then { _pos = _ap; };
    };
    if ((count _pos) != 3) exitWith { [] };
    [_pos, _corners]
