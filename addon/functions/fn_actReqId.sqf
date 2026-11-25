    // Correlation id of the request an action is about to send.
    //   call EEM_fnc_actReqId  ->  String, 1..32 chars of [A-Za-z0-9_-]
    // The page's id (parked in EEM_actReqId by fn_panelAct) is read once and cleared
    // so it cannot leak into the next request; a missing or invalid one is generated.
    // The server echoes it as `reqId` on its direct replies and errors.
    private _r = missionNamespace getVariable ["EEM_actReqId", ""];
    private _n = 0;
    missionNamespace setVariable ["EEM_actReqId", ""];
    if !(_r isEqualType "") then { _r = ""; };
    if ((count _r) > 32) then { _r = ""; };
    if (_r == "") then {
        // format renders numbers above 999999 in scientific notation ("3.37012e+08")
        // and the server drops a reqId with '.' or '+', so use two small parts.
        _n = floor (random 100000);
        _r = format ["s%1x%2", _n, floor (random 100000)];
    };
    _r
