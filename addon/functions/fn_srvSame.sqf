    // Pure: whether two addresses are the same server, for a credential one of them gave out.
    //   [urlA, urlB] call EEM_fnc_srvSame  ->  bool, false when either is empty
    // Compared as the game dials them (fn_urlNormal). Every address of this PC counts as one: its
    // server takes another port when 8090 is busy, and its sessions and tokens follow it there.
    params [["_a", "", [""]], ["_b", "", [""]]];
    _a = toLower ([_a] call EEM_fnc_urlNormal);
    _b = toLower ([_b] call EEM_fnc_urlNormal);
    if ((_a == "") || {_b == ""}) exitWith { false };
    if (_a isEqualTo _b) exitWith { true };
    // The whole host, up to its port: ws://127.0.0.1.example.org is somebody else's.
    private _here = { (_this find "ws://127.0.0.1:") == 0 };
    (_a call _here) && {_b call _here}
