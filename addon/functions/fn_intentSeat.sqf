    // The host seat an app's launch order reserved for this game (fn_intentParse `seat`,
    // `creatorToken`; app-native intent.rs writes them when it imported the session).
    //   ["take", intent] call EEM_fnc_intentSeat  ->  true when the seat's client id became this
    //                                                 game's (fn_intentRead, fn_intentPoll,
    //                                                 fn_mainButton, right after the order is read)
    //   ["join", intent] call EEM_fnc_intentSeat  ->  true when the seat's resume token is armed for
    //                                                 the join (fn_intentRequest, just before it)
    // "take" runs before the first connect of Eden (init3DEN reads the intent, then asks
    // fn_clientId), so the socket, the join, a rejoin and a preview resume all use the seat's id:
    // it is written where fn_clientId keeps the id of this game process (uiNamespace, which the
    // main menu and Eden share). "join" writes the resume variables in Eden's missionNamespace,
    // where fn_identityAttach reads them; the main menu's missionNamespace does not reach Eden.
    // The creator token needs nothing here: fn_creatorToken "for" reads it from the order.
    // Token values are never logged.
    params [["_mode", "", [""]], ["_i", createHashMap, [createHashMap]]];
    private _seat = _i getOrDefault ["seat", createHashMap];
    private _sid = _i getOrDefault ["sessionId", ""];
    private _cid = "";
    private _tok = "";
    if (!(_seat isEqualType createHashMap)) then { _seat = createHashMap; };
    if (!(_sid isEqualType "")) then { _sid = ""; };
    _cid = _seat getOrDefault ["clientId", ""];
    _tok = _seat getOrDefault ["resumeToken", ""];
    if (!(_cid isEqualType "")) then { _cid = ""; };
    if (!(_tok isEqualType "")) then { _tok = ""; };
    if ((count _seat) == 0) exitWith { diag_log text format ["[EEM] intentSeat (%1): the order reserves no seat, the game keeps its own id", _mode]; false };
    if ((_cid == "") || {_tok == ""} || {_sid == ""}) exitWith {
        diag_log text format ["[EEM] intentSeat (%1): the order's seat is incomplete, the game joins with its own id", _mode];
        false
    };
    if (_mode == "take") exitWith {
        uiNamespace setVariable ["EEM_instanceId", _cid];
        diag_log text format ["[EEM] intentSeat: the app reserved a host seat on %1; this game joins as %2 (resume token not logged)", _sid, _cid];
        true
    };
    if (_mode == "join") exitWith {
        // Set again here in case something read fn_clientId before "take" (it should not happen).
        uiNamespace setVariable ["EEM_instanceId", _cid];
        missionNamespace setVariable ["EEM_clientId", _cid];
        missionNamespace setVariable ["EEM_resumeToken", _tok];
        missionNamespace setVariable ["EEM_resumeSid", _sid];
        missionNamespace setVariable ["EEM_resumeCid", _cid];
        // The seat is on the server the order names (tokenUrl: fn_intentApply empties serverUrl).
        private _from = _i getOrDefault ["tokenUrl", ""];
        if ((_from isEqualType "") && {_from != ""}) then { ["set", _tok, _from] call EEM_fnc_resumeAt; };
        // The extension rejoins by itself after a dropped socket, with this token spliced in.
        ["EEM", "resume", [_tok]] call EEM_fnc_extCall;
        diag_log text format ["[EEM] intentSeat: joining %1 on the reserved seat %2 with its resume token (not logged)", _sid, _cid];
        true
    };
    diag_log text format ["[EEM] intentSeat: unknown mode %1, nothing done", _mode];
    false
