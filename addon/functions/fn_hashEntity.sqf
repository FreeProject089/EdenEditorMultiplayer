    // Hash string and dump [pos, rot, class, name, description, init] of an Eden object.
    //   [entity] call EEM_fnc_hashEntity  ->  [hashString, dump]
    params ["_entity"];
    private _edenId = get3DENEntityID _entity;
    private _pos = [_entity, "position", []] call EEM_fnc_attrOr;
    private _rot = [_entity, "rotation", []] call EEM_fnc_attrOr;
    private _class = [_entity, "itemClass", []] call EEM_fnc_attrOr;
    if (_class isEqualTo []) then { _class = typeOf _entity; };
    private _name = [_entity, "name", []] call EEM_fnc_attrOr;
    private _desc = [_entity, "description", []] call EEM_fnc_attrOr;
    private _init = [_entity, "init", []] call EEM_fnc_attrOr;
    private _s = format ["%1|%2|%3|%4|%5|%6|%7", _edenId, _pos, _rot, _class, _name, _desc, _init];
    [_s, [_pos, _rot, _class, _name, _desc, _init]]
