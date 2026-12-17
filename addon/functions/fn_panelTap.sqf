    // Feed one decoded server message to the dock and record the session it names.
    //   [msg] call EEM_fnc_panelTap  ->  true when the message had a kind, false otherwise
    // Called by fn_dispatchMsg for every message, so it is on the hot path (presence at 2 Hz
    // per peer, every op) and must stay cheap. The name is older than the dock (it fed the
    // web panel of 0.6).
    // The session updates run even with the dock closed: the session id is set here,
    // on the server's word, so a refused join never leaves the client thinking it is in.
    params [["_m", createHashMap, [createHashMap]]];
    private _kind = _m getOrDefault ["kind", ""];
    if (_kind == "") exitWith { false };

    // The native dock listens to the same frames and does its own filtering.
    if (!isNil "EEM_fnc_dockTap") then { [_m] call EEM_fnc_dockTap; };

    if ((_kind == "session.state") || {_kind == "snapshot.state"} || {_kind == "session.created"}) then {
        private _sid = _m getOrDefault ["sessionId", ""];
        if (_sid isEqualType "") then {
            if (_sid != "") then {
                missionNamespace setVariable ["EEM_sessionId", _sid];
                missionNamespace setVariable ["EEM_menuSession", _sid];
                missionNamespace setVariable ["EEM_listening", false];
                // Join code of a session this client created, bound to that session id.
                if (_kind == "session.created") then {
                    missionNamespace setVariable ["EEM_joinCode", _m getOrDefault ["code", ""]];
                    missionNamespace setVariable ["EEM_joinCodeSid", _sid];
                    // The creator token: the host's own private session in the list (fn_dockQuery).
                    private _ct = _m getOrDefault ["creatorToken", ""];
                    if ((_ct isEqualType "") && {_ct != ""}) then { ["set", _sid, _ct] call EEM_fnc_creatorToken; };
                };
                // The code a member joined with, bound to the session it opened (fn_panelJoin).
                if ((_kind == "session.state") && {(missionNamespace getVariable ["EEM_joinedCodePend", ""]) isNotEqualTo ""}) then {
                    missionNamespace setVariable ["EEM_joinedCode", [_sid, missionNamespace getVariable ["EEM_joinedCodePend", ""]]];
                    missionNamespace setVariable ["EEM_joinedCodePend", ""];
                };
            };
        };
    };
    true
