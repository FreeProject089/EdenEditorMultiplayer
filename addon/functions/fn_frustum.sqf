    // The five points of a peer's view cone, precomputed once per presence frame.
    //
    //   [posASL, dir] call EEM_fnc_frustum  ->  [apexAGL, c1, c2, c3, c4]  (AGL)
    //
    // dir is a direction vector [dx,dy,dz] (K3) or, from an older client, a
    // heading in degrees. The far plane is 12 m out and about 70 x 44 degrees, a
    // readable stand-in for "what that person is looking at", not a claim about
    // their actual field of view. Returns [] for anything that is not a usable
    // position/direction, so the caller draws nothing rather than garbage.
    params [["_p", [], [[]]], ["_d", [], [[], 0]]];
    if ((count _p) != 3) exitWith { [] };
    if ((_p findIf { !(_x isEqualType 0) }) >= 0) exitWith { [] };
    private _dir = [0, 1, 0];
    if (_d isEqualType 0) then { _dir = [sin _d, cos _d, 0]; };
    if (_d isEqualType []) then {
        if ((count _d) == 3) then {
            if ((_d findIf { !(_x isEqualType 0) }) < 0) then { _dir = _d; };
        };
    };
    _dir = vectorNormalized _dir;
    if ((vectorMagnitude _dir) < 0.5) then { _dir = [0, 1, 0]; };
    private _right = vectorNormalized (_dir vectorCrossProduct [0, 0, 1]);
    // Looking straight up or down: the cross product vanishes; any horizontal axis will do.
    if ((vectorMagnitude _right) < 0.5) then { _right = [1, 0, 0]; };
    private _up = _right vectorCrossProduct _dir;
    private _len = 12;
    private _hw = _len * 0.7;
    private _hh = _len * 0.4;
    private _ctr = _p vectorAdd (_dir vectorMultiply _len);
    private _r = _right vectorMultiply _hw;
    private _u = _up vectorMultiply _hh;
    private _c1 = _ctr vectorAdd _r vectorAdd _u;
    private _c2 = _ctr vectorDiff _r vectorAdd _u;
    private _c3 = _ctr vectorDiff _r vectorDiff _u;
    private _c4 = _ctr vectorAdd _r vectorDiff _u;
    [ASLToAGL _p, ASLToAGL _c1, ASLToAGL _c2, ASLToAGL _c3, ASLToAGL _c4]
