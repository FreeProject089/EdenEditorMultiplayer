    // Whitelist filter for one text field of the launch intent.
    //   [value, maxLength, allowedChars] call EEM_fnc_intentClean  ->  value, or "" when rejected
    // The intent file is written outside the game (AGENTS.md 4.25), so a field is refused
    // whole rather than repaired.
    params [["_v", "", [""]], ["_max", 64, [0]], ["_allowed", "", [""]]];
    if (_v == "") exitWith { "" };
    if ((count _v) > _max) exitWith { "" };
    private _ok = true;
    private _al = toArray _allowed;
    {
        if !(_x in _al) then { _ok = false; };
    } forEach (toArray _v);
    if (!_ok) exitWith { "" };
    _v
