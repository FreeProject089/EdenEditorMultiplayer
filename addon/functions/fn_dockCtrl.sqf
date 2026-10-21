    // A control of the EEM dock, by idc.   [idc] call EEM_fnc_dockCtrl  ->  control (controlNull when absent)
    //
    // The dock lives in Eden's main display (313). displayCtrl finds a control inside a
    // controls group as well, so the idc alone is enough. controlNull is the answer for
    // "not there yet" (Eden still loading) and every caller tests isNull.
    params [["_idc", 0, [0]]];
    private _d = findDisplay 313;
    private _c = controlNull;
    if (!isNull _d) then { _c = _d displayCtrl _idc; };
    _c
