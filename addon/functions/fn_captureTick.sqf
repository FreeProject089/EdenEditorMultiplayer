    private _t = missionNamespace getVariable ["EEM_captureTimer", -1];
    if (_t < 0) exitWith {};
    private _deb = missionNamespace getVariable ["EEM_debounceSec", 0.25];
    if (diag_tickTime - _t < _deb) exitWith {};
    missionNamespace setVariable ["EEM_captureTimer", -1];
    call EEM_fnc_captureDiff;
