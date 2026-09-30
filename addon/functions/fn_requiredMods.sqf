    // The extra content this mission needs, for K1 (session.create requiredMods).
    //
    //   [] call EEM_fnc_requiredMods  ->  [ {mod:"rhsusf", classes:12}, ... ]
    //
    // Walks the Object and Logic entities of the mission, groups the distinct
    // CfgVehicles classes by configSourceMod and drops vanilla. `classes` is the
    // number of DISTINCT classes, not of placed entities: "12 rifle classes" is
    // what a player needs to know, "3000 trees" is not.
    // Sorted by mod name so two hosts describing the same mission send the same
    // list, and bounded (64 mods) because the server bounds it too.
    if (!is3DEN) exitWith { [] };
    private _by = createHashMap;
    private _all = all3DENEntities;
    private _lists = [];
    if ((count _all) > 0) then { _lists pushBack (_all select 0); };
    if ((count _all) > 3) then { _lists pushBack (_all select 3); };
    {
        {
            private _ent = [_x] call EEM_fnc_resolveEnt;
            if ((_ent isEqualType objNull) && {!isNull _ent}) then {
                private _cls = typeOf _ent;
                if ((_cls isEqualType "") && {_cls != ""}) then {
                    private _m = ["Object", _cls] call EEM_fnc_classMod;
                    if (_m != "") then {
                        private _set = _by getOrDefault [_m, createHashMap];
                        _set set [_cls, true];
                        _by set [_m, _set];
                    };
                };
            };
        } forEach _x;
    } forEach _lists;
    private _names = keys _by;
    _names sort true;
    private _out = [];
    {
        if ((count _out) < 64) then {
            private _set = _by get _x;
            _out pushBack (createHashMapFromArray [["mod", _x], ["classes", count _set]]);
        };
    } forEach _names;
    _out
