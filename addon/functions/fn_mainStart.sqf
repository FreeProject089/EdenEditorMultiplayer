    // Outside Eden (main-menu screen or command prompt): connect in listen mode and poll while the
    // display is open, so sessions can be listed. Nothing is applied here: that needs a 3DEN world.
    //   [display] call EEM_fnc_mainStart
    params [["_d", displayNull, [displayNull]]];
    if (is3DEN) exitWith { false };
    private _st = [] call EEM_fnc_extProbe;
    uiNamespace setVariable ["EEM_mmExt", _st];
    diag_log text format ["[EEM] mainStart: extension state %1", _st];
    private _url = [] call EEM_fnc_serverUrl;
    missionNamespace setVariable ["EEM_menuUrl", _url];
    missionNamespace setVariable ["EEM_menuSession", ""];
    private _cid = call EEM_fnc_clientId;
    missionNamespace setVariable ["EEM_clientId", _cid];
    if ((_st == "ok") && {!(missionNamespace getVariable ["EEM_connected", false])}) then {
        [_url, "", _cid, (call EEM_fnc_myName)] call EEM_fnc_netConnect;
    };
    // One poller per display; uiSleep because sim-time sleep can stall (AGENTS.md §4.27).
    if ((!isNull _d) && {!((_d getVariable ["EEM_polling", false]) isEqualTo true)}) then {
        _d setVariable ["EEM_polling", true];
        [_d] spawn {
            params ["_disp"];
            while { !isNull _disp } do {
                if (missionNamespace getVariable ["EEM_connected", false]) then {
                    isNil { call EEM_fnc_netPollTick; };
                };
                uiSleep 0.2;
            };
        };
    };
    true
