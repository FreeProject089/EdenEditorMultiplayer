    // Send a session.join built by fn_joinMsg: the only way one leaves.
    //   [join, sessionId] call EEM_fnc_joinSend  ->  true when it left, false when it waits
    // Adds who this is (fn_identityAttach). When the seat's token came from another address, the server
    // is asked first and the join leaves on its answer, or 3 s later without the token (fn_seatProof).
    // A join that was still waiting is replaced: only the last one asked for is ever sent.
    // The new invite of a tunnel that changed names a code and no session: when it is the code of a
    // session this game was in, it is that session's seat the server is asked about.
    params [["_m", createHashMap, [createHashMap]], ["_sid", "", [""]]];
    ["drop", "another join"] call EEM_fnc_seatProof;
    private _code = toUpper (_m getOrDefault ["code", ""]);
    if ((_sid == "") && {_code != ""}) then {
        {
            if ((_x isEqualType []) && {(count _x) == 2} && {_x isEqualTypeAll ""} && {(toUpper (_x select 1)) isEqualTo _code}) then { _sid = _x select 0; };
        } forEach [missionNamespace getVariable ["EEM_joinedCode", []], [missionNamespace getVariable ["EEM_joinCodeSid", ""], missionNamespace getVariable ["EEM_joinCode", ""]]];
    };
    private _seated = [_m, _sid] call EEM_fnc_identityAttach;
    private _wait = (!_seated) && {["will", _sid] call EEM_fnc_seatProof};
    if (_wait) then { _wait = ["hold", [_m, _sid]] call EEM_fnc_seatProof; };
    if (!_wait) then { ["EEM", "send", [([_m] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall; };
    !_wait
