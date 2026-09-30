    // Is THIS Eden on the terrain the session was made on? (K1)
    //
    //   [session.state message] call EEM_fnc_worldCheck
    //       -> {ok:true}
    //       -> {ok:false, world:"Tanoa", have:"Altis", mods:"@rhs (12)", message:"..."}
    //
    // The frame may carry `world` and `requiredMods` at the top level or under
    // `settings`; both are read. A session with no `world` (an older server, a
    // host that did not report one) is accepted: refusing what cannot be judged
    // would lock every client out of every legacy session.
    //
    // Comparison is case-insensitive: worldName reports "Tanoa" and a mission
    // file may carry "tanoa".
    //
    // A different terrain is not something the addon can work around: the
    // positions in every op are terrain coordinates, so applying them anyway
    // scatters the scenario over the wrong map. The client therefore does NOT
    // join (fn_worldRefuse) and tells the user which terrain to open.
    params [["_m", createHashMap, [createHashMap]]];
    private _res = createHashMapFromArray [["ok", true]];
    private _world = _m getOrDefault ["world", ""];
    private _mods = _m getOrDefault ["requiredMods", []];
    private _set = _m getOrDefault ["settings", createHashMap];
    if (_set isEqualType createHashMap) then {
        if (!(_world isEqualType "") || {_world == ""}) then { _world = _set getOrDefault ["world", ""]; };
        if (!(_mods isEqualType []) || {(count _mods) == 0}) then { _mods = _set getOrDefault ["requiredMods", []]; };
    };
    if !(_world isEqualType "") then { _world = ""; };
    if !(_mods isEqualType []) then { _mods = []; };
    if (_world == "") exitWith { _res };
    private _have = worldName;
    if ((toLower _world) == (toLower _have)) exitWith { _res };
    // A short "what else you need" tail: the first three mods, by name.
    private _list = "";
    private _n = 0;
    {
        if ((_x isEqualType createHashMap) && {_n < 3}) then {
            private _mn = _x getOrDefault ["mod", ""];
            if ((_mn isEqualType "") && {_mn != ""}) then {
                if (_list != "") then { _list = _list + ", "; };
                _list = _list + _mn;
                _n = _n + 1;
            };
        };
    } forEach _mods;
    private _msg = "";
    if (_list == "") then {
        _msg = ["act.worldMismatch", _world, _have] call EEM_fnc_tr;
    } else {
        _msg = ["act.worldMismatchMods", _world, _have, _list] call EEM_fnc_tr;
    };
    _res set ["ok", false];
    _res set ["world", _world];
    _res set ["have", _have];
    _res set ["mods", _list];
    _res set ["message", _msg];
    _res
