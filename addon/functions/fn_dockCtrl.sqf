    // Returns a dock control by idc from Eden's display 313, or controlNull while Eden is loading.
    //   [idc] call EEM_fnc_dockCtrl  ->  control
    // displayCtrl also finds controls nested in a controls group, so the idc is enough.
    params [["_idc", 0, [0]]];
    private _d = findDisplay 313;
    private _c = controlNull;
    if (!isNull _d) then { _c = _d displayCtrl _idc; };
    _c
