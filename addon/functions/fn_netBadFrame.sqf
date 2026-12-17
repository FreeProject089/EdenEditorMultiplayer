    // A frame from the server that did not decode: counted, and said to the person, never silent.
    //   [where, length] call EEM_fnc_netBadFrame  ->  the count so far this game
    // where: "poll" (a whole poll payload), "frag" or "frag2" (a reassembled message). The count is
    // EEM_netBadFrames, and the problem report's counter net.badFrame.<where> (fn_diagCount); the
    // dock and the chat get one
    // line at most every 30 s, so a storm of bad frames does not become a storm of messages.
    // A lost frame can hold an op: fn_requestSync then sees the same gap again and again and,
    // after a few rounds, skips it (fn_gapSkip) instead of freezing the session.
    params [["_where", "?", [""]], ["_len", 0, [0]]];
    private _n = (missionNamespace getVariable ["EEM_netBadFrames", 0]) + 1;
    missionNamespace setVariable ["EEM_netBadFrames", _n];
    ["net.badFrame", _where] call EEM_fnc_diagCount;
    missionNamespace setVariable ["EEM_netBadLast", [_where, _len, diag_tickTime]];
    if ((diag_tickTime - (missionNamespace getVariable ["EEM_netBadSaidAt", -100])) > 30) then {
        missionNamespace setVariable ["EEM_netBadSaidAt", diag_tickTime];
        private _t = ["net.badFrame", _n, _len] call EEM_fnc_tr;
        diag_log text format ["[EEM] net: undecodable frame #%1 (%2, %3 chars), told the user", _n, _where, _len];
        if (hasInterface) then { [_t, 2] call EEM_fnc_menuSay; };
    };
    _n
