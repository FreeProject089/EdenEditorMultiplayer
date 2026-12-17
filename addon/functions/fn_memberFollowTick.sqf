    // One frame of fn_memberFollow, from the pump: eases the camera towards the member's last camera.
    //   [] call EEM_fnc_memberFollowTick  ->  true while following
    // EEM_followLast is where this tick left the camera. If it is now more than 0.5 m away,
    // someone else moved it, so the user has taken the camera back and following stops.
    private _cid = uiNamespace getVariable ["EEM_followCid", ""];
    if (!(_cid isEqualType "") || {_cid == ""}) exitWith { false };
    private _cam = get3DENCamera;
    if (isNull _cam) exitWith { false };
    private _last = uiNamespace getVariable ["EEM_followLast", []];
    private _p = getPosASL _cam;
    if (((count _last) == 3) && {(_p distance _last) > 0.5}) exitWith {
        uiNamespace setVariable ["EEM_followCid", ""];
        diag_log "[EEM] memberFollow: stopped, the camera was moved by hand";
        [(["dock.follow.off"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        false
    };
    private _tgt = [];
    {
        if ((_x isEqualType createHashMap) && {(_x getOrDefault ["clientId", ""]) isEqualTo _cid}) then { _tgt = _x getOrDefault ["camera", []]; };
    } forEach (missionNamespace getVariable ["EEM_presenceCache", []]);
    if (!(_tgt isEqualType []) || {(count _tgt) < 2}) exitWith {
        uiNamespace setVariable ["EEM_followCid", ""];
        diag_log text format ["[EEM] memberFollow: stopped, no camera for %1", _cid];
        [(["dock.follow.lost"] call EEM_fnc_tr), 1] call EEM_fnc_dockNote;
        false
    };
    // A fifth of the remaining distance per frame: smooth, and it never overshoots.
    private _goal = _tgt select 0;
    private _np = _p vectorAdd ((_goal vectorDiff _p) vectorMultiply 0.2);
    _cam setPosASL _np;
    _cam setVectorDirAndUp [(_tgt select 1), [0, 0, 1]];
    uiNamespace setVariable ["EEM_followLast", getPosASL _cam];
    true
