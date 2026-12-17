    // Ask the server to place this client in a session, by id or by code.
    //   [sessionId, code, password] call EEM_fnc_panelJoin  ->  HashMap {ok, error?, msg?}
    // ok=true only means the request left; the answer comes back as session.state or join.refused.
    // The server checks password, player limit, version and mods. The password is never logged.
    // EEM_sessionId is not set here: a refused join would leave the client believing it is
    // in the session. fn_panelTap records it when session.state arrives.
    params [["_sid", "", [""]], ["_code", "", [""]], ["_pass", "", [""]]];
    private _on = missionNamespace getVariable ["EEM_connected", false];
    if !(_on isEqualType false) then { _on = false; };
    if (!_on) exitWith {
        [(["panel.msg.needConnection"] call EEM_fnc_tr), 1] call EEM_fnc_menuSay;
        createHashMapFromArray [["ok", false], ["error", "offline"], ["msg", (["panel.msg.needConnection"] call EEM_fnc_tr)]]
    };
    if ((_sid == "") && {_code == ""}) exitWith {
        diag_log "[EEM] panelJoin: neither a session id nor a code was given";
        createHashMapFromArray [["ok", false], ["error", "bad-request"]]
    };
    // Same session as the one already applied: resume from the last revision.
    // A different one starts from nothing, or the server would send only the tail.
    private _since = 0;
    private _cur = missionNamespace getVariable ["EEM_sessionId", ""];
    if ((_sid != "") && {_sid == _cur}) then { _since = missionNamespace getVariable ["EEM_lastApplied", 0]; };
    private _m = [_sid, _code, _pass, _since] call EEM_fnc_joinMsg;
    // Rejoining a session this client holds a slot in presents the resume token
    // (a host/admin slot cannot be re-entered without it). A join by code carries none.
    [_m, _sid] call EEM_fnc_identityAttach;
    ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    // The code used, kept for this session (fn_panelTap binds it on session.state): a member's
    // Copy invite must carry it, a private session cannot be joined by its id alone.
    missionNamespace setVariable ["EEM_joinedCodePend", _code];
    diag_log text format ["[EEM] panelJoin: join requested (id=%1, by code=%2, password=%3)", _sid, _code != "", _pass != ""];
    [(["panel.msg.joining"] call EEM_fnc_tr), 0] call EEM_fnc_menuSay;
    createHashMapFromArray [["ok", true]]
