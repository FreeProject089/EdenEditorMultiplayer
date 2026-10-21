    // K5 lobby.join {sessionId | code, password}
    //
    //   [args] call EEM_fnc_actLobbyJoin  ->  {ok, data:{requested}} | {ok:false, error, message}
    //
    // One of sessionId / code is required. The server checks password, capacity,
    // version and mods; the TERRAIN is checked here when the server's answer
    // (session.state) arrives (fn_worldCheck): a mismatch leaves the session again
    // and names the terrain to open. The join frame also carries `world`, so a
    // current server refuses the mismatch before admitting the client at all. EEM_sessionId is NOT set here: a refused join
    // must not leave the client believing it is in a room.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [false] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _sid = [_a, "sessionId", ""] call EEM_fnc_actArg;
    private _code = [_a, "code", ""] call EEM_fnc_actArg;
    // The password is read RAW (no trim, no cut): altering it silently would turn a
    // correct password into "wrong password". Over the server limit -> explicit error.
    private _pass = [_a, "password", "", true] call EEM_fnc_actArg;
    if ((count _pass) > 128) exitWith {
        ["bad-password", (["act.passwordTooLong"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if ((_sid == "") && {_code == ""}) exitWith {
        ["bad-request", (["act.needSessionOrCode"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    // Same session as the one already applied: resume from the last revision. A
    // different one starts from nothing, or the server would send only the tail.
    private _since = 0;
    private _cur = call EEM_fnc_actSid;
    if ((_sid != "") && {_sid == _cur}) then { _since = missionNamespace getVariable ["EEM_lastApplied", 0]; };
    if ((_sid != "") && {_sid != _cur}) then { ["session"] call EEM_fnc_resetSessionState; };
    private _m = [_sid, _code, _pass, _since] call EEM_fnc_joinMsg;
    _m set ["reqId", (call EEM_fnc_actReqId)];
    [_m, _sid] call EEM_fnc_identityAttach;
    missionNamespace setVariable ["EEM_joined", false];
    // D1: kept (memory only) so a terrain refusal can be answered with "Stay here" or "Switch".
    missionNamespace setVariable ["EEM_lastJoin", createHashMapFromArray [["sid", _sid], ["code", _code], ["password", _pass]]];
    missionNamespace setVariable ["EEM_worldRefusal", createHashMap];
    missionNamespace setVariable ["EEM_detached", false];
    uiNamespace setVariable ["EEM_panelJoinedSid", ""];
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    diag_log text format ["[EEM] actLobbyJoin: requested (id=%1, by code=%2, password=%3)", _sid, _code != "", _pass != ""];
    [createHashMapFromArray [["requested", true]]] call EEM_fnc_actOk
