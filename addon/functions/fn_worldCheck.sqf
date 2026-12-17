    // Is this Eden on the terrain the session was made on?
    //   [session.state message] call EEM_fnc_worldCheck
    //       -> {ok:true}
    //       -> {ok:false, world:"Tanoa", have:"Altis", mods:"@rhs (12)", message:"...", terrainMod, terrainWorkshopId}
    // `world` and `requiredMods` are read at the top level or under `settings`. A session
    // without `world` (older server) is accepted rather than locking everyone out.
    // Case-insensitive: worldName says "Tanoa", a mission file may say "tanoa".
    // Op positions are terrain coordinates, so a mismatch cannot be worked around; the
    // caller refuses the join (fn_worldRefuse).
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
    // The terrain is not installed here and the host named the mod that brings it.
    private _tp = [_mods] call EEM_fnc_terrainProvider;
    private _tpMod = _tp getOrDefault ["mod", ""];
    private _tpId = _tp getOrDefault ["workshopId", ""];
    if ((_tpMod != "") && {!(isClass (configFile >> "CfgWorlds" >> _world))}) then {
        _msg = ["act.worldNeedsMod", _world, _tpMod, _tpId] call EEM_fnc_tr;
        if (_tpId == "") then { _msg = ["act.worldNeedsModLocal", _world, _tpMod] call EEM_fnc_tr; };
    };
    _res set ["terrainMod", _tpMod];
    _res set ["terrainWorkshopId", _tpId];
    _res set ["ok", false];
    _res set ["world", _world];
    _res set ["have", _have];
    _res set ["mods", _list];
    _res set ["message", _msg];
    _res
