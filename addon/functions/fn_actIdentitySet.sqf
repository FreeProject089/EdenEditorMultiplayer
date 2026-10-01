    // K5 identity.set {name, color}
    //   [args] call EEM_fnc_actIdentitySet  ->  {ok, data:{name, color}} | {ok:false, error, message}
    //
    // Both fields are optional but at least one must be present.
    //   name   printable characters only, at most 32; an empty result is refused
    //   color  '#rrggbb' or '#rrggbbaa' (K6), stored as that string in EEM_myColor
    //          and in the profile, so it survives a restart
    //
    // Works offline (it only changes what this client will announce). When
    // connected, the next presence frame (within 0.25 s) carries the new values;
    // the server validates them again, the page is not a trust boundary.
    params [["_a", createHashMap, [createHashMap]]];
    private _hasName = ("name" in _a);
    private _hasColor = ("color" in _a);
    if (!_hasName && {!_hasColor}) exitWith {
        ["bad-request", (["act.identityEmpty"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _name = "";
    if (_hasName) then {
        private _raw = _a getOrDefault ["name", ""];
        if !(_raw isEqualType "") then { _raw = ""; };
        private _clean = "";
        {
            if ((_x >= 32) && {_x != 127}) then { _clean = _clean + (toString [_x]); };
        } forEach (toArray _raw);
        _name = trim _clean;
        if ((count _name) > 32) then { _name = trim (_name select [0, 32]); };
    };
    if (_hasName && {_name == ""}) exitWith {
        ["bad-name", (["act.identityBadName"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    private _hex = "";
    if (_hasColor) then {
        private _rawc = _a getOrDefault ["color", ""];
        if !(_rawc isEqualType "") then { _rawc = ""; };
        _rawc = trim _rawc;
        if ([_rawc] call EEM_fnc_colorIsHex) then { _hex = [_rawc] call EEM_fnc_colorToHex; };
    };
    if (_hasColor && {_hex == ""}) exitWith {
        ["bad-color", (["act.identityBadColor"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if (_hasName) then {
        missionNamespace setVariable ["EEM_displayName", _name];
        profileNamespace setVariable ["EEM_displayName", _name];
    };
    if (_hasColor) then {
        missionNamespace setVariable ["EEM_myColor", _hex];
        profileNamespace setVariable ["EEM_myColor", _hex];
    };
    saveProfileNamespace;
    // Force the next presence tick to send, even if nothing else changed.
    missionNamespace setVariable ["EEM_presLast", []];
    missionNamespace setVariable ["EEM_presSentAt", -10];
    private _curName = call EEM_fnc_myName;
    private _curColor = [missionNamespace getVariable ["EEM_myColor", []]] call EEM_fnc_colorToHex;
    diag_log text format ["[EEM] actIdentitySet: name=%1 color=%2", _curName, _curColor];
    [createHashMapFromArray [["name", _curName], ["color", _curColor]]] call EEM_fnc_actOk
