    // The mod that brings the session's terrain, from its requiredMods.
    //   [requiredMods] call EEM_fnc_terrainProvider  ->  {mod, workshopId} | {} when none is listed
    // The host lists the terrain's mod first with classes 0 (fn_requiredMods, docs/PROJECTS.md
    // section 11); content mods always count at least one class. A list in the manifest form ({name,
    // version}, no classes) reads as all zeros: more than one zero entry is not a terrain marker.
    params [["_mods", [], [[]]]];
    private _out = createHashMap;
    if ((count _mods) == 0) exitWith { _out };
    private _first = _mods select 0;
    if !(_first isEqualType createHashMap) exitWith { diag_log "[EEM] terrainProvider: the first required mod is not a map"; _out };
    private _cls = _first getOrDefault ["classes", -1];
    if (!(_cls isEqualType 0) || {_cls != 0}) exitWith { _out };
    private _zeros = { (_x isEqualType createHashMap) && {(_x getOrDefault ["classes", -1]) isEqualTo 0} } count _mods;
    if (_zeros > 1) exitWith { diag_log text format ["[EEM] terrainProvider: %1 entries without classes, no terrain marker", _zeros]; _out };
    private _mn = _first getOrDefault ["mod", ""];
    if (!(_mn isEqualType "") || {_mn == ""}) then { _mn = _first getOrDefault ["name", ""]; };
    if (!(_mn isEqualType "") || {_mn == ""}) exitWith { diag_log "[EEM] terrainProvider: terrain entry without a name"; _out };
    private _id = _first getOrDefault ["workshopId", ""];
    if (_id isEqualType 0) then { _id = str _id; };
    if !(_id isEqualType "") then { _id = ""; };
    _out set ["mod", _mn];
    _out set ["workshopId", _id];
    _out
