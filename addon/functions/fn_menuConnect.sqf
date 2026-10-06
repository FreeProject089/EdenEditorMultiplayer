    if (missionNamespace getVariable ["EEM_connected", false]) exitWith {
        [(["msg.alreadyConnected"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    };
    // Listen mode unless a real session id is known: the old default "default" is not a
    // session. clientId is this process's (netConnect also guards an empty one).
    private _url = missionNamespace getVariable ["EEM_menuUrl", ""];
    if (!(_url isEqualType "")) then { _url = ""; };
    if (_url == "") then { _url = [] call EEM_fnc_serverUrl; };
    private _sid = missionNamespace getVariable ["EEM_menuSession", ""];
    if (!(_sid isEqualType "")) then { _sid = ""; };
    private _cid = call EEM_fnc_clientId;
    missionNamespace setVariable ["EEM_clientId", _cid];
    [_url, _sid, _cid, (call EEM_fnc_myName)] call EEM_fnc_netConnect;
    [(["msg.connecting"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
