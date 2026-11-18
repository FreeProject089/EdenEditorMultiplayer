    // What identifies an Eden entity across a preview round trip: [class, position].
    //
    //   [entity, kind] call EEM_fnc_previewFingerprint  ->  [class, position]
    //
    // The same fields the baseline dump holds at index 2 and 0 (fn_hashEntity for objects,
    // fn_hashAny for groups, waypoints and markers), read the same way, so a restored identity
    // can be compared with the baseline the Eden of before the preview kept. Six attribute
    // reads at most, never the full attribute sweep: this runs for every known entity at once.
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
