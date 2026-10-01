    // Leave a session this Eden must not be in, and say why (K1).
    //
    //   [session.state message, worldCheck result] call EEM_fnc_worldRefuse
    //
    // Called from dispatchMsg BEFORE anything else sees the frame, so no op, no
    // baseline and no session id from it reaches the rest of the addon. The client
    // goes back to listening, tells the server it left (so it does not hold a
    // slot it will never use) and puts the reason where the user looks: the Eden
    // toast, the RPT and, when a panel is open, its error channel.
    params [["_m", createHashMap, [createHashMap]], ["_wc", createHashMap, [createHashMap]]];
    private _sid = _m getOrDefault ["sessionId", ""];
    if !(_sid isEqualType "") then { _sid = ""; };
    private _text = _wc getOrDefault ["message", "terrain mismatch"];
    diag_log text format ["[EEM] worldRefuse: session %1 is on %2, this Eden has %3: NOT joining", _sid, _wc getOrDefault ["world", "?"], _wc getOrDefault ["have", "?"]];
    if (_sid != "") then {
        private _cid = missionNamespace getVariable ["EEM_clientId", ""];
        private _lm = createHashMapFromArray [["v", 1], ["kind", "session.leave"], ["sessionId", _sid], ["clientId", _cid]];
        ["EEM", "send", [([_lm] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    };
    missionNamespace setVariable ["EEM_refusedSid", _sid];
    missionNamespace setVariable ["EEM_worldRefusal", _wc];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_sessionId", ""];
    missionNamespace setVariable ["EEM_menuSession", ""];
    missionNamespace setVariable ["EEM_listening", true];
    if (is3DEN) then { [_text, 2] call BIS_fnc_3DENNotification; };
    private _err = createHashMapFromArray [["code", "world-mismatch"], ["detail", _text]];
    if (!isNil "EEM_fnc_panelPush") then { ["server.error", _err] call EEM_fnc_panelPush; };
    true
