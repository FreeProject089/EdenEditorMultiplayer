    // Every link the server can expect this PC to know of, for the digest and the link heal.
    //   [] call EEM_fnc_connHeld  ->  HashMap key -> [type, fromUuid, toUuid]
    // The live links (fn_connKeys), plus those the server holds and Eden cannot show here: a
    // vehicle's Group link while nobody sits in it (EEM_connKnown, fn_applyConnAdd) and a link
    // parked because one end is a class this PC lacks or a group with no unit yet. Without them the
    // digest could never match, and every verify started a repair that repaired nothing.
    // Only while both ends are held: the server does not count a link to a deleted entity either.
    private _res = call EEM_fnc_connKeys;
    private _more = [];
    { _more pushBack _y; } forEach (missionNamespace getVariable ["EEM_connKnown", createHashMap]);
    {
        if (_x isEqualType createHashMap) then { _more pushBack [_x getOrDefault ["connection", ""], _x getOrDefault ["from", ""], _x getOrDefault ["to", ""]]; };
    } forEach (missionNamespace getVariable ["EEM_parkedConns", []]);
    if ((count _more) == 0) exitWith { _res };
    private _miss = missionNamespace getVariable ["EEM_missing", createHashMap];
    private _wants = missionNamespace getVariable ["EEM_groupWants", createHashMap];
    private _held = { (_this in _miss) || {_this in _wants} || {[[_this] call EEM_fnc_edenAny] call EEM_fnc_entAlive} };
    {
        if (((_x select 1) call _held) && {(_x select 2) call _held}) then {
            private _kv = _x call EEM_fnc_connKey;
            _res set [_kv select 0, [_kv select 1, _kv select 2, _kv select 3]];
        };
    } forEach _more;
    _res
