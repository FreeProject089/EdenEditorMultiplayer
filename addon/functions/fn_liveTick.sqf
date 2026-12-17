    // Stream the transform of the objects the local user is dragging.
    //   call EEM_fnc_liveTick  ->  true when a frame went out   (every frame from the pump; throttles itself)
    // A drag is: left button down (EEM_mouseDown, set in init3DEN) and a selected object
    // moved since the press. Eden has no reliable "is dragging" flag. getPosATL / getDir
    // follow the gizmo before Eden commits history.
    // At most 10 Hz and 32 objects. An unchanged frame is resent every 0.5 s so receivers
    // (1.5 s stale timeout) keep the ghost. Nothing is read while a remote op is applied.
    if (!(missionNamespace getVariable ["EEM_joined", false])) exitWith { false };
    if (call EEM_fnc_applyBusy) exitWith { false };
    private _down = missionNamespace getVariable ["EEM_mouseDown", false];
    if (!_down) exitWith {
        if (missionNamespace getVariable ["EEM_liveActive", false]) then { call EEM_fnc_liveEnd; };
        false
    };
    private _now = diag_tickTime;
    // Once per press: remember the selected objects and where they are.
    if (!(missionNamespace getVariable ["EEM_liveArmed", false])) exitWith {
        private _l0 = [];
        {
            if ((_x isEqualType objNull) && {!isNull _x} && {(count _l0) < 32}) then {
                private _u = [get3DENEntityID _x] call EEM_fnc_uuidOfEden;
                if (_u != "") then { _l0 pushBack [_u, _x, (getPosATL _x), (getDir _x)]; };
            };
        } forEach (call EEM_fnc_selectedAll);
        missionNamespace setVariable ["EEM_liveList", _l0];
        missionNamespace setVariable ["EEM_liveArmed", true];
        false
    };
    if ((_now - (missionNamespace getVariable ["EEM_liveSentAt", -10])) < 0.1) exitWith { false };
    private _list = missionNamespace getVariable ["EEM_liveList", []];
    private _items = [];
    private _moved = false;
    {
        private _ent = _x select 1;
        if (!isNull _ent) then {
            private _p = getPosATL _ent;
            private _yaw = getDir _ent;
            if (((_p distance (_x select 2)) > 0.02) || {((abs (_yaw - (_x select 3))) > 0.5)}) then { _moved = true; };
            private _pb = _ent call BIS_fnc_getPitchBank;
            _items pushBack [(_x select 0), _p, [(_pb select 0), (_pb select 1), _yaw]];
        };
    } forEach _list;
    if (!_moved) exitWith { false };
    private _last = missionNamespace getVariable ["EEM_liveLast", []];
    private _cmp = _items apply { [(_x select 0), ((_x select 1) apply { (round (_x * 100)) / 100 }), ((_x select 2) apply { (round (_x * 100)) / 100 })] };
    private _same = (_cmp isEqualTo _last);
    if (_same && {((_now - (missionNamespace getVariable ["EEM_liveSentAt", -10])) < 0.5)}) exitWith { false };
    missionNamespace setVariable ["EEM_liveSentAt", _now];
    missionNamespace setVariable ["EEM_liveLast", _cmp];
    if (!(missionNamespace getVariable ["EEM_liveActive", false])) then {
        missionNamespace setVariable ["EEM_liveActive", true];
        diag_log text format ["[EEM] liveTick: drag started, op=%1 items=%2", current3DENOperation, count _items];
    };
    [_cmp, "drag"] call EEM_fnc_liveSend;
    true
