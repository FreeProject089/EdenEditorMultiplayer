    // One baseline record body for ANY synced entity: [hashString, dump].
    //
    //   [entity, catIndex] call EEM_fnc_hashAny
    //
    // dump = [pos, rot, class, name, description, init, ext]; the first six are
    // exactly what hashEntity returns for an object, ext is the list of extension
    // attributes (fn_extRead). catIndex selects the kind through EEM_kindsList.
    //   Object / Logic / Trigger  -> hashEntity (+ ext for a trigger)
    //   Group     -> pos/rot zero, class = the side as text, ext = group attributes
    //   Waypoint  -> position + itemClass from get3DENAttribute, ext = the rest
    //   Marker    -> position + itemClass, rotation scalar widened to [0,0,dir]
    // name/description/init stay [] (absent) for everything but objects: the digest
    // line of those kinds is therefore kind|class|pos|rot, which every peer holds.
    params ["_ent", "_ci"];
    private _kind = [_ci] call EEM_fnc_kindAt;
    private _id = get3DENEntityID _ent;
    if (_ent isEqualType objNull) exitWith {
        private _base = [_ent] call EEM_fnc_hashEntity;
        private _dump = +(_base select 1);
        private _ext = [_ent, _kind] call EEM_fnc_extRead;
        _dump pushBack _ext;
        [(format ["%1|%2", (_base select 0), _ext]), _dump]
    };
    if (_ent isEqualType grpNull) exitWith {
        private _cls = str (side _ent);
        private _ext = [_ent, "Group"] call EEM_fnc_extRead;
        [(format ["%1|G|%2|%3", _id, _cls, _ext]), [[0, 0, 0], [0, 0, 0], _cls, [], [], [], _ext]]
    };
    private _pos = [_ent, "position", []] call EEM_fnc_attrOr;
    if (!(_pos isEqualType [])) then { _pos = [0, 0, 0]; };
    if ((count _pos) == 2) then { _pos = [(_pos select 0), (_pos select 1), 0]; };
    if ((count _pos) != 3) then { _pos = [0, 0, 0]; };
    private _cls2 = [_ent, "itemClass", ""] call EEM_fnc_attrOr;
    if (!(_cls2 isEqualType "")) then { _cls2 = ""; };
    private _rot = [0, 0, 0];
    if (_ent isEqualType "") then {
        private _rv = [_ent, "rotation", []] call EEM_fnc_attrOr;
        if (_rv isEqualType 0) then { _rot = [0, 0, _rv]; };
    };
    private _ext2 = [_ent, _kind] call EEM_fnc_extRead;
    [(format ["%1|%2|%3|%4|%5|%6", _id, _kind, _pos, _rot, _cls2, _ext2]), [_pos, _rot, _cls2, [], [], [], _ext2]]
