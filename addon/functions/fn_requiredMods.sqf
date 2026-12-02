    // Non-vanilla mods this mission needs, for session.create requiredMods.
    //   [] call EEM_fnc_requiredMods  ->  [ {mod:"rhsusf", classes:12, workshopId:"843425103"}, ... ]
    // workshopId comes from getLoadedModsInfo (item id; "" for a local mod or no match), matched on
    // the mod folder or name without case and without "@". Members without the mod open its
    // Workshop page from it (fn_missingModsOpen). Not measured in the engine yet.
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
    private _ids = createHashMap;
    private _k = "";
    private _id = "";
    {
        if ((_x isEqualType []) && {(count _x) >= 8}) then {
            _id = _x select 7;
            if (_id isEqualType 0) then { _id = str _id; };
            if ([_id] call EEM_fnc_workshopIdOk) then {
                {
                    _k = "";
                    if (_x isEqualType "") then { _k = toLower _x; };
                    if ((_k select [0, 1]) == "@") then { _k = _k select [1]; };
                    if (_k != "") then { _ids set [_k, _id]; };
                } forEach [(_x select 0), (_x select 1)];
            };
        };
    } forEach getLoadedModsInfo;
    private _names = keys _by;
    _names sort true;
    private _out = [];
    {
        if ((count _out) < 64) then {
            private _set = _by get _x;
            _k = toLower _x;
            if ((_k select [0, 1]) == "@") then { _k = _k select [1]; };
            _out pushBack (createHashMapFromArray [["mod", _x], ["classes", count _set], ["workshopId", _ids getOrDefault [_k, ""]]]);
        };
    } forEach _names;
    _out
