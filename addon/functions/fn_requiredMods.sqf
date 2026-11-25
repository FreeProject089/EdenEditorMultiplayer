    // Non-vanilla mods this mission needs, for session.create requiredMods.
    //   [] call EEM_fnc_requiredMods  ->  [ {mod:"rhsusf", classes:12}, ... ]
    // Groups the distinct classes of Object and Logic entities by source mod. `classes`
    // counts distinct classes, not placed entities. Sorted so two hosts of the same mission
    // send the same list; capped at 64 mods, as on the server.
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
