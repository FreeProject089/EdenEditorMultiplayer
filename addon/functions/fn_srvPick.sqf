    // The person picks a server: the one place where an address typed in the panel lands, whichever
    // box it was typed in (Server address, Another server, the main menu, the command line).
    //   ["go", typed] call EEM_fnc_srvPick          cleans it, keeps it, connects to it -> bool
    //   ["plan", typed, mode] call EEM_fnc_srvPick  PURE -> [ok, url, mode]
    //   ["mode", typed] call EEM_fnc_srvPick        keeps the hosting mode in step, no connection
    // Until 0.7.0 "Another server" kept an address of its own that only Start hosting read: the
    // panel showed it while every join still dialled 127.0.0.1:8090 (2026-12-18). Now a server
    // elsewhere is also the hosting mode "shared", and this PC's is not.
    params [["_do", "", [""]], ["_typed", "", [""]], ["_mode", "", [""]]];
    if (_do == "plan") exitWith {
        private _u = [_typed] call EEM_fnc_urlNormal;
        private _ok = (_u == "") || {[_u] call EEM_fnc_urlValid};
        private _here = (_u == "") || {(_u find "://127.0.0.1") >= 0};
        if (!(_mode in ["lan", "tunnel", "shared"])) then { _mode = "lan"; };
        if (_ok && {!_here}) then { _mode = "shared"; };
        if (_ok && _here && {_mode == "shared"}) then { _mode = "lan"; };
        [_ok, _u, _mode]
    };
    private _was = profileNamespace getVariable ["EEM_hostingMode", "lan"];
    if (!(_was isEqualType "")) then { _was = "lan"; };
    private _p = ["plan", _typed, _was] call EEM_fnc_srvPick;
    private _url = _p select 1;
    if (!(_p select 0)) exitWith {
        diag_log "[EEM] srvPick: refused, not a server address";
        [(["dock.addr.bad", _typed] call EEM_fnc_tr), 2] call EEM_fnc_dockNote;
        false
    };
    if (_do == "go") then {
        // No reconnect from there: the flow below dials it and says how it went.
        private _r = [createHashMapFromArray [["url", _url], ["reconnect", false]]] call EEM_fnc_actServerSet;
        if (!((_r getOrDefault ["ok", false]) isEqualTo true)) then {
            _do = "";
            [(_r getOrDefault ["message", "refused"]), 2] call EEM_fnc_dockNote;
            diag_log text format ["[EEM] srvPick: not kept (%1)", _r getOrDefault ["error", "?"]];
        };
    };
    if (!(_do in ["go", "mode"])) exitWith { false };
    private _new = _p select 2;
    private _sh = profileNamespace getVariable ["EEM_hostingServerUrl", ""];
    if (_new == "shared") then { _sh = _url; };
    if ((!(_new isEqualTo _was)) || {!(_sh isEqualTo (profileNamespace getVariable ["EEM_hostingServerUrl", ""]))}) then {
        profileNamespace setVariable ["EEM_hostingMode", _new];
        profileNamespace setVariable ["EEM_hostingServerUrl", _sh];
        saveProfileNamespace;
        // The app reads the same file.
        private _h = ["hosting.mode", [_new, _sh]] call EEM_fnc_hostingCall;
        diag_log text format ["[EEM] srvPick: hosting mode %1 -> %2 (%3)", _was, _new, _h select 2];
    };
    if (_do == "mode") exitWith { true };
    if ((_url == "") && {!((uiNamespace getVariable ["EEM_hosting", createHashMap]) getOrDefault ["srv", ""] isEqualTo "running")}) exitWith {
        // Back to this PC with no server on it: nothing to dial, Start hosting starts one.
        if ((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true) then { [] call EEM_fnc_menuDisconnect; };
        [(["act.serverHere"] call EEM_fnc_tr)] call EEM_fnc_dockNote;
        diag_log "[EEM] srvPick: this PC, no server running yet";
        true
    };
    [] call EEM_fnc_dockConnect
