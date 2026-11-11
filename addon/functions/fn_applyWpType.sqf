    // Apply a waypoint type change received from the network (Move, SAD, Hold, Guard, ...).
    //
    //   [uuid, type] call EEM_fnc_applyWpType  ->  bool (true = the waypoint reads back that type)
    //
    // A waypoint is an array [group, index]: edenAny reaches it, edenOfUuid does not. The type is
    // the waypoint class (hashAny reads it with get3DENAttribute "itemClass"), written with
    // set3DENAttribute, the call the Attributes dialog makes (same attribute as the object type
    // swap, fn_applyType). UNVERIFIED without an Arma run: whether Eden keeps the waypoint handle
    // across the swap. The class is read back and the result is logged either way; the baseline is
    // refreshed by applyDispatch (baselineSet), so the change is not echoed.
    params ["_uuid", "_type"];
    private _ok = false;
    private _wp = [_uuid] call EEM_fnc_edenAny;
    if (!([_wp] call EEM_fnc_entAlive)) then {
        diag_log text format ["[EEM] applyWpType SKIP uuid=%1 (waypoint unresolved)", _uuid];
    } else {
        if ((!(_type isEqualType "")) || {(_type == "")}) then {
            diag_log text format ["[EEM] applyWpType REFUSED uuid=%1 (type is not a non-empty string)", _uuid];
        } else {
            _wp set3DENAttribute ["itemClass", _type];
            private _now = [_wp, "itemClass", ""] call EEM_fnc_attrOr;
            _ok = (_now isEqualTo _type);
            diag_log text format ["[EEM] applyWpType uuid=%1 want=%2 now=%3 ok=%4", _uuid, _type, _now, _ok];
        };
    };
    _ok
