    // Makes the Eden camera follow a member's camera (presence frames), or stops it.
    //   [clientId] call EEM_fnc_memberFollow  ->  true when following ("" stops)
    // fn_memberFollowTick moves the camera each frame and stops when the camera is moved by hand.
    if ((count _this) < 1) exitWith { diag_log "[EEM] memberFollow: needs [clientId]"; false };
    private _cid = _this select 0;
    if (!(_cid isEqualType "")) exitWith { diag_log "[EEM] memberFollow: clientId is not a string"; false };
    uiNamespace setVariable ["EEM_followLast", []];
    uiNamespace setVariable ["EEM_followCid", _cid];
    if (_cid == "") exitWith { diag_log "[EEM] memberFollow: stopped"; false };
    diag_log text format ["[EEM] memberFollow: following %1", _cid];
    true
