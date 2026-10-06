    // The correlation id of the request an act is about to send.
    //
    //   call EEM_fnc_actReqId  ->  String, 1..32 chars of [A-Za-z0-9_-]
    //
    // The page generates one per call and fn_panelAct parks it in
    // EEM_actReqId; it is consumed here (read once, then cleared) so it can never
    // leak into the next request. Absent, wrongly typed or over 32 characters:
    // one is generated. The server echoes it as `reqId` on every direct reply and
    // error, which is how the page ends only the action that was refused.
    private _r = missionNamespace getVariable ["EEM_actReqId", ""];
    private _n = 0;
    missionNamespace setVariable ["EEM_actReqId", ""];
    if !(_r isEqualType "") then { _r = ""; };
    if ((count _r) > 32) then { _r = ""; };
    if (_r == "") then {
        _n = floor (random 1000000000);
        _r = format ["s%1", _n];
    };
    _r
