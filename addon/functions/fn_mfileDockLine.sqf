    // Mission files: the dock line of the session page ("" outside a session).
    //   [] call EEM_fnc_mfileDockLine  ->  string
    // mfile.status returns a cached string (no disk access), cheap enough for the dock refresh.
    private _r = [];
    private _s = "";
    if ((call EEM_fnc_actSid) == "") exitWith { "" };
    _r = "EEM" callExtension ["mfile.status", []];
    if (_r isEqualType []) then { if ((count _r) > 0) then { _s = _r select 0; }; };
    if (!(_s isEqualType "")) then { _s = ""; };
    missionNamespace setVariable ["EEM_mfStatus", _s];
    // The copy on this PC (fn_localCopyRun) is part of the same line.
    private _lc = [] call EEM_fnc_localCopyText;
    if (_s == "") exitWith { _lc };
    // The session's reference copy (mission.sqm of a complete member), when there is one.
    private _rt = "";
    private _ri = "EEM" callExtension ["mfile.refinfo", []];
    private _rs = "-";
    if ((_ri isEqualType []) && {(count _ri) > 0}) then { _rs = _ri select 0; };
    if (!(_rs isEqualType "")) then { _rs = "-"; };
    private _rp = _rs splitString "|";
    // The age comes from the extension in seconds, already bounded (mfile.refinfo); an age that
    // still cannot be told leaves the reference part out instead of showing a huge count.
    private _ram = -1;
    if ((count _rp) >= 2) then { _ram = [parseNumber (_rp select ((count _rp) - 1))] call EEM_fnc_ageMin; };
    if (_ram >= 0) then { _rt = " - " + (["mfile.ref", (_rp select 0), _ram] call EEM_fnc_tr); };
    private _tn = (call EEM_fnc_localCopyTarget) select 0;
    ([_s, _tn] call EEM_fnc_mfileStatusText) + " - " + _lc + _rt
