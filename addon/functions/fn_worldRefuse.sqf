    // Leave a session on another terrain, and say why.
    //   [session.state message, worldCheck result] call EEM_fnc_worldRefuse
    // Called by dispatchMsg before anything else sees the frame, so nothing from it reaches
    // the rest of the addon. Sends session.leave so no slot is held, and reports the reason
    // in the Eden notification, the RPT and the panel.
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
    // Keep what the dock's "Stay here" (fn_worldStay) and "Switch" need, like the server-side
    // refusal in fn_dispatchMsg: the worldCheck result alone has no session or credentials.
    private _wr = +_wc;
    private _lj = missionNamespace getVariable ["EEM_lastJoin", createHashMap];
    if (!(_lj isEqualType createHashMap)) then { _lj = createHashMap; };
    _wr set ["sid", _sid];
    if (_sid == "") then { _wr set ["sid", _lj getOrDefault ["sid", ""]]; };
    _wr set ["code", _lj getOrDefault ["code", ""]];
    _wr set ["password", _lj getOrDefault ["password", ""]];
    missionNamespace setVariable ["EEM_refusedSid", _sid];
    missionNamespace setVariable ["EEM_worldRefusal", _wr];
    missionNamespace setVariable ["EEM_joined", false];
    missionNamespace setVariable ["EEM_sessionId", ""];
    missionNamespace setVariable ["EEM_menuSession", ""];
    missionNamespace setVariable ["EEM_listening", true];
    if (is3DEN) then { [_text, 2] call BIS_fnc_3DENNotification; };
    private _err = createHashMapFromArray [["code", "world-mismatch"], ["detail", _text]];
    if (!isNil "EEM_fnc_panelPush") then { ["server.error", _err] call EEM_fnc_panelPush; };
    true
