    // Panel action `lobby.join` {sessionId | code, password}.
    //   [args] call EEM_fnc_actLobbyJoin  ->  {ok, data:{requested}} | {ok:false, error, message}
    // The server checks password, capacity, version, mods and terrain (the frame
    // carries `world`); fn_worldCheck checks the terrain again on session.state.
    // EEM_sessionId is not set here: a refused join must not look like a join.
    params [["_a", createHashMap, [createHashMap]]];
    private _g = [false] call EEM_fnc_actGuard;
    if (_g isEqualType createHashMap) exitWith { _g };
    private _sid = [_a, "sessionId", ""] call EEM_fnc_actArg;
    private _code = [_a, "code", ""] call EEM_fnc_actArg;
    // Raw password: trimming or cutting it would turn a correct password into a wrong one.
    private _pass = [_a, "password", "", true] call EEM_fnc_actArg;
    if ((count _pass) > 128) exitWith {
        ["bad-password", (["act.passwordTooLong"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    if ((_sid == "") && {_code == ""}) exitWith {
        ["bad-request", (["act.needSessionOrCode"] call EEM_fnc_tr)] call EEM_fnc_actErr
    };
    // Same session as before: resume from the last revision. Another session starts
    // from zero, or the server would send only the tail.
    private _since = 0;
    private _cur = call EEM_fnc_actSid;
    if ((_sid != "") && {_sid == _cur}) then { _since = missionNamespace getVariable ["EEM_lastApplied", 0]; };
    if ((_sid != "") && {_sid != _cur}) then { ["session"] call EEM_fnc_resetSessionState; };
    private _m = [_sid, _code, _pass, _since] call EEM_fnc_joinMsg;
    _m set ["reqId", (call EEM_fnc_actReqId)];
    [_m, _sid] call EEM_fnc_identityAttach;
    missionNamespace setVariable ["EEM_joined", false];
    // A join is pending: an `unknown-session` or `banned` in the next 30 s is its answer (fn_sessionRefused).
    missionNamespace setVariable ["EEM_joinAsk", [_sid, diag_tickTime]];
    // Kept in memory so a terrain refusal can offer "Stay here" or "Switch".
    missionNamespace setVariable ["EEM_lastJoin", createHashMapFromArray [["sid", _sid], ["code", _code], ["password", _pass]]];
    missionNamespace setVariable ["EEM_worldRefusal", createHashMap];
    missionNamespace setVariable ["EEM_detached", false];
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    // The code used, bound to the session on session.state (fn_panelTap): the member's invite.
    missionNamespace setVariable ["EEM_joinedCodePend", _code];
    diag_log text format ["[EEM] actLobbyJoin: requested (id=%1, by code=%2, password=%3)", _sid, _code != "", _pass != ""];
    [createHashMapFromArray [["requested", true]]] call EEM_fnc_actOk
