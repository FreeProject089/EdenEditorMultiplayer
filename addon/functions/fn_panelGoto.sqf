    // camera.goto {clientId}: move the Eden camera to where a collaborator's camera last was.
    //   [argsHashMap] call EEM_fnc_panelGoto  -> {ok:true, data:{clientId,name}} | {ok:false, error, message}
    // Reads the last presence.state (EEM_presenceCache); nothing is asked of the server.
    // Both camera shapes on the wire are accepted:
    //   [[x,y,z],[dx,dy,dz]]   position (ASL) and a direction vector
    //   [[x,y,z], heading]     position and a compass heading in degrees (older clients)
    // The values come from a peer, so they are checked here.
    // Unverified in Arma: that the get3DENCamera object honours setPosASL / setVectorDirAndUp.
    params [["_a", createHashMap, [createHashMap]]];
    private _cid = _a getOrDefault ["clientId", ""];
    if !(_cid isEqualType "") then { _cid = ""; };
    if (_cid == "") exitWith {
        createHashMapFromArray [["ok", false], ["error", "bad-request"], ["message", (["panel.msg.needArg", "clientId"] call EEM_fnc_tr)]]
    };
    if (!is3DEN) exitWith {
        createHashMapFromArray [["ok", false], ["error", "not-in-eden"], ["message", (["panel.msg.notInEden"] call EEM_fnc_tr)]]
    };
    private _peers = missionNamespace getVariable ["EEM_presenceCache", []];
    if !(_peers isEqualType []) then { _peers = []; };
    private _cam = [];
    private _nm = _cid;
    {
        if (_x isEqualType createHashMap) then {
            if ((_x getOrDefault ["clientId", ""]) isEqualTo _cid) then {
                _cam = _x getOrDefault ["camera", []];
                _nm = _x getOrDefault ["name", _cid];
            };
        };
    } forEach _peers;
    if !(_cam isEqualType []) then { _cam = []; };
    private _pos = [];
    if ((count _cam) > 0) then { _pos = _cam select 0; };
    if !(_pos isEqualType []) then { _pos = []; };
    private _posOk = ((count _pos) == 3) && {_pos isEqualTypeAll 0};
    // NaN or absurd coordinates would throw the camera off the map: reject, do not clamp.
    if (_posOk) then { _posOk = ((abs (_pos select 0)) < 100000) && {(abs (_pos select 1)) < 100000} && {(abs (_pos select 2)) < 100000}; };
    if (!_posOk) exitWith {
        diag_log text format ["[EEM] panelGoto: no usable camera for %1", _cid];
        createHashMapFromArray [["ok", false], ["error", "no-camera"], ["message", (["panel.msg.noCamera"] call EEM_fnc_tr)]]
    };
    private _dir = [0, 1, 0];
    if ((count _cam) > 1) then {
        private _d = _cam select 1;
        if ((_d isEqualType []) && {(count _d) == 3} && {_d isEqualTypeAll 0}) then { _dir = _d; };
        if (_d isEqualType 0) then { _dir = [sin _d, cos _d, 0]; };
    };
    // A degenerate direction (near-zero length, or NaN, which fails the compare) falls back to north.
    private _len = sqrt (((_dir select 0) ^ 2) + ((_dir select 1) ^ 2) + ((_dir select 2) ^ 2));
    if (!(_len > 0.001) || {_len > 1000}) then { _dir = [0, 1, 0]; } else { _dir = _dir vectorMultiply (1 / _len); };
    private _up = [0, 0, 1];
    if ((abs (_dir select 2)) > 0.99) then { _up = [0, 1, 0]; };
    private _camObj = get3DENCamera;
    _camObj setPosASL _pos;
    _camObj setVectorDirAndUp [_dir, _up];
    diag_log text format ["[EEM] panelGoto: camera moved to %1 (%2)", _cid, _pos];
    [(["panel.msg.cameraMoved", _nm] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    createHashMapFromArray [["ok", true], ["data", createHashMapFromArray [["clientId", _cid], ["name", _nm]]]]
