    // Applies a remote waypoint type change (Move, SAD, Hold, Guard, ...).
    //   [uuid, type] call EEM_fnc_applyWpType  ->  bool (true = the waypoint reads back that type)
    // A waypoint is [group, index], so it is resolved with edenAny, not edenOfUuid. The
    // type is the "itemClass" attribute. Unverified in game: whether Eden keeps the
    // waypoint handle across the change, hence the logged read-back.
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
