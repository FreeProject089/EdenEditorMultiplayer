    // Resolve the other members into what the map overlay draws. Called by drawMap at most
    // twice a second, so the draw event itself only draws.
    //
    //   [] call EEM_fnc_mapBuild  ->  bool
    //
    // Reads, never writes, the presence data: EEM_peerDraw (name, colour, selection positions,
    // other-branch flag, built by presenceBuild) and EEM_presenceCache (raw camera
    // [pos, dir], detached flag). Result in EEM_mapDraw:
    //   [[label, rgba, [x,y], angleDeg, [[x,y], ...selection]], ...]   max 16 members, 12 marks each
    // A member on another branch, or detached, is grey.
    private _peers = missionNamespace getVariable ["EEM_peerDraw", createHashMap];
    private _cache = missionNamespace getVariable ["EEM_presenceCache", []];
    private _raw = createHashMap;
    {
        if (_x isEqualType createHashMap) then {
            _raw set [(_x getOrDefault ["clientId", ""]), _x];
        };
    } forEach _cache;
    private _out = [];
    private _n = 0;
    private _cid = "";
    private _rec = createHashMap;
    private _c = createHashMap;
    private _cam = [];
    private _cp = [];
    private _cd = [];
    private _ang = 0;
    private _col = [0.2, 0.8, 1, 1];
    private _grey = false;
    private _sel = [];
    private _label = "";
    {
        _cid = _x;
        _rec = _y;
        _c = _raw getOrDefault [_cid, createHashMap];
        _cam = _c getOrDefault ["camera", []];
        if ((_n < 16) && {_cam isEqualType []} && {(count _cam) >= 2}) then {
            _cp = _cam select 0;
            _cd = _cam select 1;
            if ((_cp isEqualType []) && {(count _cp) >= 2}) then {
                _n = _n + 1;
                _ang = 0;
                if (_cd isEqualType []) then {
                    if ((count _cd) >= 2) then { _ang = (_cd select 0) atan2 (_cd select 1); };
                } else {
                    if (_cd isEqualType 0) then { _ang = _cd; };
                };
                _col = +(_rec getOrDefault ["col", [0.2, 0.8, 1, 1]]);
                _grey = (_rec getOrDefault ["other", false]) isEqualTo true;
                if ((_c getOrDefault ["detached", false]) isEqualTo true) then { _grey = true; };
                if (_grey) then { _col = [0.6, 0.6, 0.6, 0.7]; };
                _sel = [];
                {
                    if ((count _sel) < 12) then {
                        private _sp = _x select 0;
                        if ((_sp isEqualType []) && {(count _sp) >= 2}) then { _sel pushBack [(_sp select 0), (_sp select 1)]; };
                    };
                } forEach (_rec getOrDefault ["sel", []]);
                _label = _rec getOrDefault ["name", _cid];
                _out pushBack [_label, _col, [(_cp select 0), (_cp select 1)], _ang, _sel];
            };
        };
    } forEach _peers;
    missionNamespace setVariable ["EEM_mapDraw", _out];
    true
