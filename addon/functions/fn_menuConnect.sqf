    // Connect to the configured server from the menu, or to the address given.
    //   [] call EEM_fnc_menuConnect   |   [url] call EEM_fnc_menuConnect
    // The address is a parameter since 0.7.1: fn_dockReach used to set EEM_menuUrl and call this,
    // which put the configured address back, so every "other" candidate dialled 8090 again.
    if (missionNamespace getVariable ["EEM_connected", false]) exitWith {
        [(["msg.alreadyConnected"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };
    // An empty session id means listen mode; "default" is not a real session.
    // The address order of fn_serverUrl, never a cached EEM_menuUrl first: a URL cached from a
    // launch order that failed kept winning over the address the person then chose (2026-12-14).
    private _url = "";
    if ((_this isEqualType []) && {(count _this) > 0} && {(_this select 0) isEqualType ""}) then { _url = _this select 0; };
    if (_url == "") then { _url = [] call EEM_fnc_serverUrl; };
    missionNamespace setVariable ["EEM_menuUrl", _url];
    private _sid = missionNamespace getVariable ["EEM_menuSession", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    private _cid = call EEM_fnc_clientId;
    missionNamespace setVariable ["EEM_clientId", _cid];
    [_url, _sid, _cid, (call EEM_fnc_myName)] call EEM_fnc_netConnect;
    [(["msg.connecting"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
