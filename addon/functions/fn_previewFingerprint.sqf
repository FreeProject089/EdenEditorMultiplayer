    // Identify an Eden entity across a preview round trip.
    //   [entity, kind] call EEM_fnc_previewFingerprint  ->  [class, position]
    // A group has neither, so it gives [side, [0,0,0]].
    // Same fields, read the same way, as the baseline dump (index 2 and 0), so the two compare.
    // Only a few attribute reads: this runs for every known entity at once.
    params ["_ent", ["_k", "", [""]]];
    private _cls = "";
    private _pos = [0, 0, 0];
    if (_k == "Group") exitWith { [str (side _ent), [0, 0, 0]] };
    _pos = [_ent, "position", []] call EEM_fnc_attrOr;
    if (_k == "Object") then {
        _cls = [_ent, "itemClass", []] call EEM_fnc_attrOr;
        if (_cls isEqualTo []) then { _cls = typeOf _ent; };
    } else {
        _cls = [_ent, "itemClass", ""] call EEM_fnc_attrOr;
    };
    [_cls, _pos]
