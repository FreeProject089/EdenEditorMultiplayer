    params ["_url", "_sessionId", "_clientId", "_name"];
    missionNamespace setVariable ["EEM_sessionId", _sessionId];
    missionNamespace setVariable ["EEM_clientId", _clientId];
    private _res = "EEM" callExtension ["connect", [_url, _sessionId, _clientId, _name]];
    // Array form returns [result, returnCode, errorCode]. A non-empty result
    // with rc != 0 is still a FAILURE (ENGINE-VERIFIED: "bad url" + true bug).
    private _rc = -99;
    if ((_res isEqualType []) && {(count _res) > 1}) then { _rc = _res select 1; };
    if (!(_rc isEqualType 0)) then { _rc = -99; };
    missionNamespace setVariable ["EEM_connected", (_rc == 0)];
    diag_log text format ["[EEM] transport connect rc=%1 res=%2", _rc, _res];
    // Join (request full state)
    ["EEM", "send", [([createHashMapFromArray [["v", 1], ["kind", "session.join"], ["sessionId", _sessionId], ["clientId", _clientId], ["name", _name], ["since", missionNamespace getVariable ["EEM_lastApplied", 0]]]] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
