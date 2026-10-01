    // Called from fn_menuOnLoad when the window opens OUTSIDE Eden. init3DEN never
    // ran, so the transport has to be started here, in LISTEN mode (connected,
    // not in a session): the panel can then list sessions and show the server.
    //
    // The extension is probed first. If it is not loaded there is nothing to
    // connect and the panel says why (EEM_extState), instead of a bare OFFLINE.
    // A frame pump runs only while the window is open; it polls and never
    // drains, because applying a remote op needs a 3DEN world.
    params [["_d", displayNull, [displayNull]]];
    if (is3DEN) exitWith {};
    private _st = [] call EEM_fnc_extProbe;
    diag_log text format ["[EEM] mainStart: extension state %1", _st];
    private _url = missionNamespace getVariable ["EEM_menuUrl", ""];
    if (!(_url isEqualType "") || {_url == ""}) then { _url = "ws://127.0.0.1:8090"; };
    missionNamespace setVariable ["EEM_menuUrl", _url];
    missionNamespace setVariable ["EEM_menuSession", ""];
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    if (_cid == "") then {
        _cid = call EEM_fnc_newUuid;
        missionNamespace setVariable ["EEM_clientId", _cid];
    };
    if ((_st == "ok") && {!(missionNamespace getVariable ["EEM_connected", false])}) then {
        [_url, "", _cid, (call EEM_fnc_myName)] call EEM_fnc_netConnect;
    };
    [_d] spawn {
        params ["_disp"];
        while { !isNull _disp } do {
            if (missionNamespace getVariable ["EEM_connected", false]) then {
                isNil { call EEM_fnc_netPollTick; };
            };
            sleep 0.2;
        };
    };
    true
