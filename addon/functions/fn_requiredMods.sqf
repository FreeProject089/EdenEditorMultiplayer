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
    // Content mods used only through attributes (fn_compatContent): the attribute counts as a class.
    private _sheetIds = createHashMap;
    {
        _x params ["_cm", "_ck", "_cw"];
        private _cset = _by getOrDefault [_cm, createHashMap];
        _cset set [("attribute " + _ck), true];
        _by set [_cm, _cset];
        if (_cw != "") then { _sheetIds set [(toLower _cm), _cw]; };
    } forEach (call EEM_fnc_compatContent);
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
            _out pushBack (createHashMapFromArray [["mod", _x], ["classes", count _set], ["workshopId", _ids getOrDefault [_k, (_sheetIds getOrDefault [(toLower _x), ""])]]]);
        };
    } forEach _names;
    // The terrain's mod goes first with classes 0, so a member without the map is told which mod
    // brings it (fn_terrainProvider). A mod that also placed objects loses its class count here.
    private _ter = [worldName] call EEM_fnc_terrainInfo;
    private _tmod = _ter getOrDefault ["mod", ""];
    if (_tmod != "") then {
        private _at = _out findIf { ((_x getOrDefault ["mod", ""]) isEqualTo _tmod) };
        if (_at >= 0) then { _out deleteAt _at; };
        if ((count _out) >= 64) then { _out deleteAt 63; };
        _out = [(createHashMapFromArray [["mod", _tmod], ["classes", 0], ["workshopId", (_ter getOrDefault ["workshopId", ""])]])] + _out;
    };
    _out
