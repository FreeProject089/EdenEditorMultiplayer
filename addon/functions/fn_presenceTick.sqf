    // Called at ~2 Hz from the poll loop. Selection + REAL camera + editing.
    // get3DENCamera returns the camera OBJECT (not an array) — read pos/dir.
    if ((missionNamespace getVariable ["EEM_applyDepth", 0]) > 0) exitWith {};
    private _sel = call EEM_fnc_selectedAll;
    private _uuids = [];
    { private _u = [get3DENEntityID _x] call EEM_fnc_uuidOfEden; if (_u != "") then { _uuids pushBack _u; }; } forEach _sel;
    private _camObj = get3DENCamera;
    private _cp = getPosASL _camObj;
    private _dir = 0;
    private _vd = vectorDir _camObj;
    if ((_vd isEqualType []) && {(count _vd) >= 2}) then {
        _dir = ((_vd select 0) atan2 (_vd select 1));
        if (_dir < 0) then { _dir = _dir + 360; };
    };
    [_uuids, [_cp, _dir]] call EEM_fnc_sendPresence;
