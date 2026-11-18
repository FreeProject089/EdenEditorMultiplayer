    // Mission files (0.4.8): the dock line of the session page ("" outside a session).
    //
    //   [] call EEM_fnc_mfileDockLine  ->  string
    //
    // mfile.status only copies a string the extension's mfile thread keeps up to date (no disk
    // access, no wait), so this is cheap enough for the twice-a-second dock refresh.
    private _r = [];
    private _s = "";
    if ((call EEM_fnc_actSid) == "") exitWith { "" };
    _r = "EEM" callExtension ["mfile.status", []];
    if (_r isEqualType []) then { if ((count _r) > 0) then { _s = _r select 0; }; };
    if (!(_s isEqualType "")) then { _s = ""; };
    missionNamespace setVariable ["EEM_mfStatus", _s];
    if (_s == "") exitWith { "" };
    [_s] call EEM_fnc_mfileStatusText
