    // A member back through another address (a new tunnel, the LAN instead of the internet). The resume
    // token only goes to the server that gave it (fn_resumeAt), and any server can list any session id,
    // so the one at the new address first shows that it knows this seat and that the address dialled is
    // its own (seat.prove / seat.proof, docs/dev/protocol.md; the extension checks the proof). The join,
    // with everything in it, waits here meanwhile and leaves as it always did when no proof comes.
    //   ["will", sessionId]        ->  true when a join of that session is worth the question
    //   ["hold", [join, sessionId]] ->  true when the question left and the join waits, false: send it now
    //   ["answer", seat.proof]     ->  true when it answered the question asked (the join has left)
    //   ["refused", error]         ->  true when it refused the question (an older server, a rate limit)
    //   ["tick"]                   ->  true when the wait ended (fn_pump)
    //   ["drop", why]              ->  true when a waiting join was forgotten: nothing of it is sent
    // One question at a time (EEM_seatAsk), and each has its own nonce: a late answer, or one to another
    // question, matches nothing. The identity secret is not moved to the new address (fn_idSecret).
    // The token is never logged.
    params [["_mode", "", [""]], ["_a", ""]];
    private _p = missionNamespace getVariable ["EEM_seatAsk", createHashMap];
    if (!(_p isEqualType createHashMap)) then { _p = createHashMap; };
    if ((_mode == "tick") && {(count _p) == 0}) exitWith { false };
    // The extension, or in the autotest's dry-send window (fn_extCall) the answers of the case.
    private _ext = {
        params ["_fn", ["_args", []]];
        private _dryAt = missionNamespace getVariable ["EEM_atDrySendAt", -1];
        private _stub = missionNamespace getVariable ["EEM_atSeatExt", createHashMap];
        if ((_dryAt isEqualType 0) && {_dryAt >= 0} && {(diag_tickTime - _dryAt) < 600} && {_fn in _stub}) exitWith { _stub get _fn };
        private _r = "EEM" callExtension [_fn, _args];
        private _s = "";
        if ((_r isEqualType []) && {(count _r) > 0}) then { _s = _r select 0; };
        if (!(_s isEqualType "")) then { _s = ""; };
        _s
    };
    private _conn = uiNamespace getVariable ["EEM_connUrl", ""];
    private _cid = missionNamespace getVariable ["EEM_clientId", ""];
    private _tok = missionNamespace getVariable ["EEM_resumeToken", ""];
    // The waiting join leaves, with the token (true) or without. Not when this game has moved on.
    private _release = {
        params ["_proven", "_why"];
        missionNamespace setVariable ["EEM_seatAsk", createHashMap];
        private _sid = _p get "sid";
        if (!((_p get "conn") isEqualTo _conn) || {!((_p get "cid") isEqualTo _cid)} || {!((missionNamespace getVariable ["EEM_connected", false]) isEqualTo true)}) exitWith {
            diag_log text format ["[EEM] seatProof: the join of %1 is dropped, this game is not on that connection any more", _sid];
        };
        private _j = _p get "msg";
        if (_proven) then {
            ["set", _p get "token", _conn] call EEM_fnc_resumeAt;
            ["EEM", "resume", [_p get "token"]] call EEM_fnc_extCall;
            _j set ["resumeToken", _p get "token"];
            diag_log text format ["[EEM] seatProof: the server at this address knows the seat in %1, joining with the resume token (not logged)", _sid];
        } else {
            diag_log text format ["[EEM] seatProof: %1, joining %2 without the resume token", _why, _sid];
        };
        // The 30 s in which a refusal answers this join start when it leaves (fn_joinMsg).
        missionNamespace setVariable ["EEM_joinAsk", [_j getOrDefault ["sessionId", ""], diag_tickTime]];
        ["EEM", "send", [([_j] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
    };
    if (_mode == "will") exitWith {
        private _old = ((missionNamespace getVariable ["EEM_serverFeaturesUrl", ""]) isEqualTo _conn) && {!(["seatProof"] call EEM_fnc_srvFeature)};
        // Outside Eden nothing would end the wait (fn_pump).
        is3DEN && {!_old} && {_a isEqualType ""} && {_a != ""} && {_tok isEqualType ""} && {_tok != ""} && {_cid != ""}
            && {(missionNamespace getVariable ["EEM_resumeSid", ""]) isEqualTo _a} && {(missionNamespace getVariable ["EEM_resumeCid", ""]) isEqualTo _cid}
            && {!(["ok", _tok] call EEM_fnc_resumeAt)}
    };
    if (_mode == "hold") exitWith {
        _a params ["_join", "_sidH"];
        private _q = (["seat.ask"] call _ext) splitString "|";
        if (((count _q) != 2) || {(count (_q select 0)) != 64}) exitWith {
            diag_log text format ["[EEM] seatProof: no question could be made for %1, joining without the resume token", _sidH];
            false
        };
        private _req = call EEM_fnc_actReqId;
        missionNamespace setVariable ["EEM_seatAsk", createHashMapFromArray [
            ["msg", _join], ["sid", _sidH], ["cid", _cid], ["token", _tok], ["conn", _conn],
            ["nonce", _q select 0], ["url", _q select 1], ["req", _req], ["at", diag_tickTime], ["up", -1]
        ]];
        private _f = createHashMapFromArray [["v", 1], ["kind", "seat.prove"], ["reqId", _req], ["sessionId", _sidH], ["clientId", _cid], ["url", _q select 1], ["nonce", _q select 0]];
        ["EEM", "send", [([_f] call EEM_fnc_msgToJson)]] call EEM_fnc_extCall;
        diag_log text format ["[EEM] seatProof: another address for %1, the server is asked to show it knows this seat before the join", _sidH];
        true
    };
    if (_mode == "drop") exitWith {
        if ((count _p) == 0) exitWith { false };
        missionNamespace setVariable ["EEM_seatAsk", createHashMap];
        diag_log text format ["[EEM] seatProof: the waiting join of %1 is forgotten (%2)", _p get "sid", _a];
        true
    };
    if (_mode == "answer") exitWith {
        private _mine = ((count _p) > 0) && {_a isEqualType createHashMap} && {(_a getOrDefault ["nonce", ""]) isEqualTo (_p get "nonce")}
            && {(_a getOrDefault ["sessionId", ""]) isEqualTo (_p get "sid")} && {(_a getOrDefault ["clientId", ""]) isEqualTo (_p get "cid")};
        if (!_mine) exitWith { diag_log "[EEM] seatProof: an answer to no question asked now, ignored"; false };
        private _sn = _a getOrDefault ["serverNonce", ""];
        private _pr = _a getOrDefault ["proof", ""];
        if (!(_sn isEqualType "")) then { _sn = ""; };
        if (!(_pr isEqualType "")) then { _pr = ""; };
        // The address is the one the socket is on at this moment, and the token still the current one.
        private _ok = (_tok isEqualTo (_p get "token")) && {(["seat.url"] call _ext) isEqualTo (_p get "url")}
            && {(["seat.check", [_p get "token", _p get "url", _p get "sid", _p get "cid", _p get "nonce", _sn, _pr]] call _ext) isEqualTo "ok"};
        [_ok, "the server did not prove it knows this seat"] call _release;
        true
    };
    if (_mode == "refused") exitWith {
        if (((count _p) == 0) || {!(_a isEqualType createHashMap)} || {!((_a getOrDefault ["reqId", ""]) isEqualTo (_p get "req"))}) exitWith { false };
        [false, format ["the server does not answer the question (%1)", _a getOrDefault ["code", "?"]]] call _release;
        true
    };
    if (_mode == "tick") exitWith {
        private _now = diag_tickTime;
        // The 3 s count from the moment the socket is known to be up, not while it is still dialled. A
        // socket that does not come up in 10 s gets the join as before: the extension queues it.
        if (((_p get "up") < 0) && {(missionNamespace getVariable ["EEM_wsConfirmed", false]) isEqualTo true}) then { _p set ["up", _now]; };
        private _late = (((_p get "up") >= 0) && {(_now - (_p get "up")) > 3}) || {(_now - (_p get "at")) > 10};
        if (_late) then { [false, "no answer in time"] call _release; };
        _late
    };
    diag_log text format ["[EEM] seatProof: unknown mode %1, nothing done", _mode];
    false
