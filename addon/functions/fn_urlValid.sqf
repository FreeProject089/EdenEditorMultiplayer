    // Is this an EEM server address?  [url] call EEM_fnc_urlValid -> bool
    //
    // ws:// or wss://, host (letters, digits, dot, dash, brackets for IPv6),
    // optional :port and /path. Nothing else is ever handed to the extension.
    params [["_u", "", [""]]];
    if ((count _u) < 8) exitWith { false };
    if ((count _u) > 200) exitWith { false };
    private _okScheme = ((_u select [0, 5]) == "ws://") || {(_u select [0, 6]) == "wss://"};
    if (!_okScheme) exitWith { false };
    private _al = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-:[]/_%";
    private _c = [_u, 200, _al] call EEM_fnc_intentClean;
    (_c == _u)
