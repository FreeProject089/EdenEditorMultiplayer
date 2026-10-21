    // Move the Eden camera to where a person is looking.   [clientId] call EEM_fnc_dockGoto  ->  bool
    //
    // The position comes from their last presence frame (EEM_presenceCache, camera =
    // [positionASL, direction]). Nothing is written or sent; only MY camera moves.
    params [["_cid", "", [""]]];
    if (!is3DEN) exitWith { false };
    if (_cid == "") exitWith {
        ["Select a person in the list first", 1] call EEM_fnc_dockNote;
        false
    };
    private _cache = missionNamespace getVariable ["EEM_presenceCache", []];
    private _cam = [];
    {
        if (_x isEqualType createHashMap) then {
            if ((_x getOrDefault ["clientId", ""]) isEqualTo _cid) then { _cam = _x getOrDefault ["camera", []]; };
        };
    } forEach _cache;
    if (!(_cam isEqualType []) || {(count _cam) < 2}) exitWith {
        ["This person has no camera position yet", 1] call EEM_fnc_dockNote;
        false
    };
    private _pos = _cam select 0;
    private _dir = _cam select 1;
    private _eden = get3DENCamera;
    private _up = [0, 0, 1];
    _eden setPosASL _pos;
    _eden setVectorDirAndUp [_dir, _up];
    diag_log text format ["[EEM] dockGoto: camera moved to %1", _cid];
    true
