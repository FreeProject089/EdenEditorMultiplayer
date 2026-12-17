    // Hash string and dump [pos, rot, class, name, description, init] of an Eden object.
    //   [entity] call EEM_fnc_hashEntity  ->  [hashString, dump]
    params ["_entity"];
    private _edenId = get3DENEntityID _entity;
    private _pos = [_entity, "position", []] call EEM_fnc_attrOr;
    private _rot = [_entity, "rotation", []] call EEM_fnc_attrOr;
    // A trigger's rotation is a scalar in Eden (Cfg3DEN Trigger >> Rotation is an EditZ, like a
    // marker's). The wire and the server want a 3-vector: a scalar there made the server refuse
    // the whole entity.create (op-bad-rotation), so a new trigger never reached anyone. Widened to
    // [0, 0, dir]; a read that returned nothing or another shape becomes [0, 0, 0].
    if (_rot isEqualType 0) then { _rot = [0, 0, _rot]; };
    if (!((_rot isEqualType []) && {(count _rot) == 3} && {({_x isEqualType 0} count _rot) == 3})) then {
        if (!((missionNamespace getVariable ["EEM_rotBadLogged", ""]) isEqualTo (typeOf _entity))) then {
            missionNamespace setVariable ["EEM_rotBadLogged", typeOf _entity];
            diag_log text format ["[EEM] hashEntity: rotation of %1 (%2) read as %3, sent as [0,0,0]", _entity, typeOf _entity, _rot];
        };
        _rot = [0, 0, 0];
    };
    if (!((_pos isEqualType []) && {(count _pos) == 3})) then {
        if ((_pos isEqualType []) && {(count _pos) == 2}) then { _pos = [(_pos select 0), (_pos select 1), 0]; } else {
            diag_log text format ["[EEM] hashEntity: position of %1 (%2) read as %3, sent as [0,0,0]", _entity, typeOf _entity, _pos];
            _pos = [0, 0, 0];
        };
    };
    private _class = [_entity, "itemClass", []] call EEM_fnc_attrOr;
    if (_class isEqualTo []) then { _class = typeOf _entity; };
    private _name = [_entity, "name", []] call EEM_fnc_attrOr;
    private _desc = [_entity, "description", []] call EEM_fnc_attrOr;
    private _init = [_entity, "init", []] call EEM_fnc_attrOr;
    private _s = format ["%1|%2|%3|%4|%5|%6|%7", _edenId, _pos, _rot, _class, _name, _desc, _init];
    [_s, [_pos, _rot, _class, _name, _desc, _init]]
