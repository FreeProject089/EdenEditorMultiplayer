    // The name EEM gives its own saves and backups: EEM_<session>_<branch>.
    //
    //   [] call EEM_fnc_saveName  ->  String (letters, digits, _ and - only, at most 60 characters)
    //
    // A dedicated EEM_ prefix is the whole point: a save never lands on a file the
    // user named themselves. Outside a session the session part is "local".
    private _sid = "";
    private _br = "main";
    private _raw = "";
    private _out = "";
    _sid = call EEM_fnc_actSid;
    if (_sid == "") then { _sid = "local"; };
    _br = missionNamespace getVariable ["EEM_branch", "main"];
    if !(_br isEqualType "") then { _br = "main"; };
    _raw = format ["EEM_%1_%2", _sid, _br];
    {
        if (((_x >= 48) && {_x <= 57}) || {((_x >= 65) && {_x <= 90})} || {((_x >= 97) && {_x <= 122})} || {_x == 95} || {_x == 45}) then {
            _out = _out + (toString [_x]);
        } else {
            _out = _out + "_";
        };
    } forEach (toArray _raw);
    if ((count _out) > 60) then { _out = _out select [0, 60]; };
    _out
